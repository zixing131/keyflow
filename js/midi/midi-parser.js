import { logger } from "../utils/logger.js";
import {
    CC,
    CC_I18N_KEYS,
    EVENT_TYPES,
    isRealtime,
    isStatusByte,
    messageLength,
    normalizePitchBend,
    STATUS,
    statusChannel,
    statusCommand,
} from "./midi-utils.js";

function toArray(data) {
    if (!data) return [];
    return Array.from(data);
}

function baseEvent(timestamp, sourceId, raw) {
    return {
        timestamp: timestamp ?? (typeof performance !== "undefined" ? performance.now() : Date.now()),
        sourceId: sourceId || "unknown",
        raw,
    };
}

function parseChannelVoice(status, data, meta) {
    const command = statusCommand(status);
    const channel = statusChannel(status);
    const raw = [status, ...data];
    const extra = baseEvent(meta.timestamp, meta.sourceId, raw);

    switch (command) {
        case STATUS.NOTE_OFF:
            return {
                ...extra,
                type: EVENT_TYPES.NOTE_OFF,
                channel,
                note: data[0] & 0x7f,
                velocity: data[1] & 0x7f,
            };
        case STATUS.NOTE_ON: {
            const note = data[0] & 0x7f;
            const velocity = data[1] & 0x7f;
            if (velocity === 0) {
                return {
                    ...extra,
                    type: EVENT_TYPES.NOTE_OFF,
                    channel,
                    note,
                    velocity: 0,
                    implicit: true,
                };
            }
            return {
                ...extra,
                type: EVENT_TYPES.NOTE_ON,
                channel,
                note,
                velocity,
            };
        }
        case STATUS.POLY_AFTERTOUCH:
            return {
                ...extra,
                type: EVENT_TYPES.POLY_AFTERTOUCH,
                channel,
                note: data[0] & 0x7f,
                pressure: data[1] & 0x7f,
            };
        case STATUS.CONTROL_CHANGE: {
            const controller = data[0] & 0x7f;
            const value = data[1] & 0x7f;
            const event = {
                ...extra,
                type: EVENT_TYPES.CONTROL_CHANGE,
                channel,
                controller,
                value,
                ccKey: CC_I18N_KEYS[controller] || null,
            };
            if (controller === CC.SUSTAIN) event.sustainOn = value >= 64;
            if (controller === CC.SOSTENUTO) event.sostenutoOn = value >= 64;
            if (controller === CC.SOFT) event.softOn = value >= 64;
            return event;
        }
        case STATUS.PROGRAM_CHANGE:
            return {
                ...extra,
                type: EVENT_TYPES.PROGRAM_CHANGE,
                channel,
                program: data[0] & 0x7f,
            };
        case STATUS.CHANNEL_PRESSURE:
            return {
                ...extra,
                type: EVENT_TYPES.CHANNEL_PRESSURE,
                channel,
                pressure: data[0] & 0x7f,
            };
        case STATUS.PITCH_BEND: {
            const rawValue = (data[0] & 0x7f) | ((data[1] & 0x7f) << 7);
            return {
                ...extra,
                type: EVENT_TYPES.PITCH_BEND,
                channel,
                rawValue,
                normalizedValue: normalizePitchBend(rawValue),
            };
        }
        default:
            return null;
    }
}

function parseSystem(status, data, meta) {
    const raw = [status, ...data];
    const extra = baseEvent(meta.timestamp, meta.sourceId, raw);
    if (status === STATUS.SYSEX) {
        return {
            ...extra,
            type: EVENT_TYPES.SYSEX,
            data: raw,
        };
    }
    return {
        ...extra,
        type: EVENT_TYPES.SYSTEM,
        status,
        data: raw,
    };
}

/**
 * Parse a complete MIDI message (typical Web MIDI `MIDIMessageEvent.data`).
 * Running status is supported for robustness (raw hex / SMF later).
 */
export function parseMidiMessage(data, meta = {}) {
    const bytes = toArray(data);
    if (!bytes.length) return [];
    const events = [];
    let i = 0;
    let running = meta.runningStatus || 0;

    while (i < bytes.length) {
        let status = bytes[i];
        if (isRealtime(status)) {
            events.push(parseSystem(status, [], meta));
            i += 1;
            continue;
        }
        if (!isStatusByte(status)) {
            if (!running) {
                logger.warn("Invalid MIDI message (no status)", bytes);
                break;
            }
            status = running;
        } else {
            i += 1;
            if (status < 0xf0) running = status;
            else if (status < 0xf8) running = 0;
        }

        if (status === STATUS.SYSEX) {
            const start = i - 1;
            while (i < bytes.length && bytes[i] !== STATUS.SYSEX_END) i += 1;
            if (i < bytes.length) i += 1;
            events.push(parseSystem(STATUS.SYSEX, bytes.slice(start + 1, i), meta));
            running = 0;
            continue;
        }

        const len = messageLength(status);
        const needed = Math.max(0, len - 1);
        const dataBytes = bytes.slice(i, i + needed);
        if (dataBytes.length < needed) {
            logger.warn("Truncated MIDI message", { status, bytes });
            break;
        }
        i += needed;

        if (status >= 0xf0) {
            events.push(parseSystem(status, dataBytes, meta));
        } else {
            const event = parseChannelVoice(status, dataBytes, meta);
            if (event) events.push(event);
            else logger.warn("Unhandled channel voice status", status);
        }
    }

    return events;
}

export class MidiParser {
    constructor() {
        this.runningStatus = 0;
    }

    parse(data, meta = {}) {
        const events = parseMidiMessage(data, {
            ...meta,
            runningStatus: this.runningStatus,
        });
        const bytes = toArray(data);
        for (let i = bytes.length - 1; i >= 0; i -= 1) {
            if (isStatusByte(bytes[i]) && !isRealtime(bytes[i]) && bytes[i] !== STATUS.SYSEX_END) {
                this.runningStatus = bytes[i] < 0xf0 ? bytes[i] : 0;
                break;
            }
        }
        return events;
    }

    reset() {
        this.runningStatus = 0;
    }
}
