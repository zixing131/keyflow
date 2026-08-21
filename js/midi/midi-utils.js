import { PITCH_BEND_CENTER, PITCH_BEND_MAX } from "../config.js";

export const STATUS = {
    NOTE_OFF: 0x80,
    NOTE_ON: 0x90,
    POLY_AFTERTOUCH: 0xa0,
    CONTROL_CHANGE: 0xb0,
    PROGRAM_CHANGE: 0xc0,
    CHANNEL_PRESSURE: 0xd0,
    PITCH_BEND: 0xe0,
    SYSEX: 0xf0,
    SYSEX_END: 0xf7,
};

export const CC = {
    MODULATION: 1,
    BREATH: 2,
    VOLUME: 7,
    PAN: 10,
    EXPRESSION: 11,
    SUSTAIN: 64,
    PORTAMENTO: 65,
    SOSTENUTO: 66,
    SOFT: 67,
    RESONANCE: 71,
    RELEASE: 72,
    ATTACK: 73,
    BRIGHTNESS: 74,
    REVERB: 91,
    CHORUS: 93,
    ALL_SOUND_OFF: 120,
    RESET_ALL_CONTROLLERS: 121,
    ALL_NOTES_OFF: 123,
};

export const CC_I18N_KEYS = {
    1: "cc.modulation",
    2: "cc.breath",
    7: "cc.volume",
    10: "cc.pan",
    11: "cc.expression",
    64: "cc.sustain",
    65: "cc.portamento",
    66: "cc.sostenuto",
    67: "cc.soft",
    71: "cc.resonance",
    72: "cc.release",
    73: "cc.attack",
    74: "cc.brightness",
    91: "cc.reverb",
    93: "cc.chorus",
    120: "cc.allSoundOff",
    121: "cc.resetAll",
    123: "cc.allNotesOff",
};

export const EVENT_TYPES = {
    NOTE_ON: "noteOn",
    NOTE_OFF: "noteOff",
    CONTROL_CHANGE: "controlChange",
    PITCH_BEND: "pitchBend",
    PROGRAM_CHANGE: "programChange",
    CHANNEL_PRESSURE: "channelPressure",
    POLY_AFTERTOUCH: "polyAftertouch",
    SYSEX: "sysex",
    SYSTEM: "system",
};

export function statusCommand(status) {
    return status & 0xf0;
}

export function statusChannel(status) {
    return status & 0x0f;
}

export function isStatusByte(byte) {
    return byte >= 0x80;
}

export function isRealtime(byte) {
    return byte >= 0xf8;
}

export function isPedalOn(value) {
    return value >= 64;
}

export function normalizePitchBend(rawValue) {
    const raw = Math.max(0, Math.min(PITCH_BEND_MAX, rawValue | 0));
    if (raw === PITCH_BEND_CENTER) return 0;
    if (raw < PITCH_BEND_CENTER) return (raw - PITCH_BEND_CENTER) / PITCH_BEND_CENTER;
    return (raw - PITCH_BEND_CENTER) / (PITCH_BEND_MAX - PITCH_BEND_CENTER);
}

export function denormalizePitchBend(normalized) {
    const n = Math.max(-1, Math.min(1, Number(normalized) || 0));
    if (n === 0) return PITCH_BEND_CENTER;
    if (n < 0) return Math.round(PITCH_BEND_CENTER + n * PITCH_BEND_CENTER);
    return Math.round(PITCH_BEND_CENTER + n * (PITCH_BEND_MAX - PITCH_BEND_CENTER));
}

export function messageLength(status) {
    if (status >= 0xf8) return 1;
    if (status === 0xf0) return -1;
    if (status === 0xf1 || status === 0xf3) return 2;
    if (status === 0xf2) return 3;
    if (status === 0xf6 || status === 0xf7) return 1;
    const cmd = status & 0xf0;
    if (cmd === 0xc0 || cmd === 0xd0) return 2;
    if (cmd >= 0x80 && cmd <= 0xe0) return 3;
    return 1;
}

export function encodeNoteOn(channel, note, velocity) {
    return [0x90 | (channel & 0x0f), note & 0x7f, velocity & 0x7f];
}

export function encodeNoteOff(channel, note, velocity = 64) {
    return [0x80 | (channel & 0x0f), note & 0x7f, velocity & 0x7f];
}

export function encodeCc(channel, controller, value) {
    return [0xb0 | (channel & 0x0f), controller & 0x7f, value & 0x7f];
}

export function encodePitchBend(channel, rawValue) {
    const raw = Math.max(0, Math.min(PITCH_BEND_MAX, rawValue | 0));
    return [0xe0 | (channel & 0x0f), raw & 0x7f, (raw >> 7) & 0x7f];
}

export function encodeProgramChange(channel, program) {
    return [0xc0 | (channel & 0x0f), program & 0x7f];
}

export function encodeChannelPressure(channel, pressure) {
    return [0xd0 | (channel & 0x0f), pressure & 0x7f];
}

export function encodePolyAftertouch(channel, note, pressure) {
    return [0xa0 | (channel & 0x0f), note & 0x7f, pressure & 0x7f];
}

export function encodeMidiEvent(event) {
    if (event.raw && event.raw.length) return Array.from(event.raw);
    const ch = event.channel || 0;
    switch (event.type) {
        case EVENT_TYPES.NOTE_ON:
            return encodeNoteOn(ch, event.note, event.velocity);
        case EVENT_TYPES.NOTE_OFF:
            return encodeNoteOff(ch, event.note, event.velocity ?? 64);
        case EVENT_TYPES.CONTROL_CHANGE:
            return encodeCc(ch, event.controller, event.value);
        case EVENT_TYPES.PITCH_BEND:
            return encodePitchBend(ch, event.rawValue ?? PITCH_BEND_CENTER);
        case EVENT_TYPES.PROGRAM_CHANGE:
            return encodeProgramChange(ch, event.program);
        case EVENT_TYPES.CHANNEL_PRESSURE:
            return encodeChannelPressure(ch, event.pressure);
        case EVENT_TYPES.POLY_AFTERTOUCH:
            return encodePolyAftertouch(ch, event.note, event.pressure);
        case EVENT_TYPES.SYSEX:
            return Array.from(event.data || event.raw || []);
        default:
            return Array.from(event.raw || []);
    }
}
