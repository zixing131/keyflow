import { SOURCE_KEYBOARD, SOURCE_POINTER, SOURCE_SCORE, SOURCE_SIMULATOR } from "../config.js";
import { applyVelocityCurve, clampMidi } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { logger } from "../utils/logger.js";
import { parseMidiMessage } from "./midi-parser.js";
import { CC, encodeNoteOff, EVENT_TYPES } from "./midi-utils.js";

function sourceKind(sourceId = "") {
    if (sourceId === SOURCE_KEYBOARD) return "keyboard";
    if (sourceId === SOURCE_POINTER) return "pointer";
    if (sourceId === SOURCE_SIMULATOR) return "simulator";
    if (sourceId.startsWith("midi:")) return "midi";
    return "unknown";
}

export class MidiRouter {
    constructor({ audio, midiOutput, appState, getDeviceProfile }) {
        this.audio = audio;
        this.midiOutput = midiOutput;
        this.appState = appState;
        this.getDeviceProfile = getDeviceProfile || (() => null);
        this.detect = null;
        this.activeNotes = new Map();
        this.thruPedals = new Map();
        this.nextNoteId = 0;
        this._lastLoopWarn = 0;
    }

    startDetect() {
        this.detect = { step: "low", minNote: null, maxNote: null };
        eventBus.emit("detect:prompt", { step: "low" });
    }

    cancelDetect() {
        this.detect = null;
        eventBus.emit("detect:cancel");
    }

    ingest(event) {
        if (!event) return;
        const kind = sourceKind(event.sourceId);
        const settings = this.appState.settings;
        const filtered = kind === "midi" || kind === "simulator";
        const played = !filtered || this.#matchesChannel(event, settings.midi.channel);
        const routed = this.#applyProfile(event, kind);
        const key = JSON.stringify([event.sourceId, event.channel, event.note, event.inputId]);

        if (routed.type === EVENT_TYPES.NOTE_ON) {
            const previous = this.activeNotes.get(key);
            if (previous) this.#endNote(key, previous, this.#noteOff(previous));
            if (this.detect && routed.sourceId !== SOURCE_SCORE) this.#handleDetect(event);

            routed.noteId = ++this.nextNoteId;
            const outputId = this.#maybeThru(routed, settings);
            this.activeNotes.set(key, { event: routed, played, outputId });
            if (played) this.#perform(routed);
        } else if (routed.type === EVENT_TYPES.NOTE_OFF) {
            const previous = this.activeNotes.get(key);
            if (previous) {
                this.#endNote(key, previous, { ...event, noteId: previous.event.noteId,
                    originalNote: event.note, note: previous.event.note });
                return;
            }
        } else if (routed.type === EVENT_TYPES.CONTROL_CHANGE) {
            this.#routeControl(routed, played, settings);
        } else {
            if (played) this.#perform(routed);
            this.#maybeThru(routed, settings);
        }

        logger.debug("midi", routed.type, routed);
        eventBus.emit("midi:event", routed);
    }

    ingestBytes(bytes, meta) {
        parseMidiMessage(bytes, meta).forEach((event) => this.ingest(event));
    }

    releaseSource(sourceId) {
        for (const [key, record] of this.activeNotes) {
            if (record.event.sourceId === sourceId) this.#endNote(key, record, this.#noteOff(record));
        }
        for (const [key, record] of this.thruPedals) {
            if (record.event.sourceId !== sourceId) continue;
            this.thruPedals.delete(key);
            if (record.outputId === this.midiOutput?.outputId) {
                this.midiOutput.sendEvent({ ...record.event, value: 0, raw: undefined });
            }
        }
        this.audio.releaseSource?.(sourceId);
    }

    panic() {
        this.activeNotes.clear();
        this.thruPedals.clear();
        this.audio.panic();
        this.midiOutput?.panic();
        eventBus.emit("app:panic");
    }

    #perform(event) {
        this.audio.handle(event);
        eventBus.emit("midi:performance", event);
    }

    #noteOff({ event }) {
        const raw = event.raw?.length && encodeNoteOff(event.channel, event.originalNote, 0);
        return { ...event, type: EVENT_TYPES.NOTE_OFF, velocity: 0, time: undefined, raw };
    }

    #endNote(key, record, event) {
        this.activeNotes.delete(key);
        if (record.outputId != null && record.outputId === this.midiOutput?.outputId) {
            this.midiOutput.sendEvent(event);
        }
        if (record.played) this.#perform(event);
        eventBus.emit("midi:event", event);
    }

    #routeControl(event, played, settings) {
        const { sourceId, channel, controller, value } = event;
        const allOff = controller === CC.ALL_SOUND_OFF || controller === CC.ALL_NOTES_OFF;
        const pedal = controller === CC.SUSTAIN || controller === CC.SOSTENUTO || controller === CC.SOFT;
        if (allOff) {
            for (const [key, record] of this.activeNotes) {
                if (record.event.sourceId !== sourceId || record.event.channel !== channel) continue;
                this.activeNotes.delete(key);
                if (record.played) eventBus.emit("midi:performance", this.#noteOff(record));
            }
        }

        if (played || allOff || (pedal && value < 64) || controller === CC.RESET_ALL_CONTROLLERS) {
            this.#perform(event);
        }

        const key = JSON.stringify([sourceId, channel, controller]);
        const previous = this.thruPedals.get(key);
        if (pedal && value < 64 && previous) {
            this.thruPedals.delete(key);
            if (previous.outputId === this.midiOutput?.outputId) {
                this.midiOutput.sendEvent(event);
                return;
            }
        }
        const outputId = this.#maybeThru(event, settings);
        if (pedal && value >= 64 && outputId != null) this.thruPedals.set(key, { event, outputId });
    }

    #applyProfile(event, kind) {
        if (event.sourceId === SOURCE_SCORE) return { ...event };
        const next = { ...event };
        const midiProfile = kind === "midi" ? this.getDeviceProfile(event.sourceId, event.deviceFingerprint) : null;
        const ui = this.appState.settings.ui;
        const midi = this.appState.settings.midi;

        const transpose = kind === "midi"
            ? (midiProfile?.transpose ?? (ui.transpose || 0))
            : (ui.transpose || 0);

        if (typeof next.note === "number") {
            next.originalNote = next.note;
            next.note = clampMidi(next.note + transpose);
        }

        if (next.type === EVENT_TYPES.NOTE_ON) {
            const curve = midiProfile?.velocityCurve || midi.velocityCurve;
            const fixed = midiProfile?.fixedVelocity ?? midi.fixedVelocity;
            next.velocity = applyVelocityCurve(next.velocity, curve, fixed);
        }

        next.pitchBendRange = midiProfile?.pitchBendRange ?? midi.pitchBendRange;
        return next;
    }

    #matchesChannel(event, channelSetting) {
        if (channelSetting === "omni" || channelSetting === "" || channelSetting == null) return true;
        if (typeof event.channel !== "number") return true;
        return event.channel === Number(channelSetting);
    }

    #handleDetect(event) {
        const note = event.note;
        if (this.detect.step === "low") {
            this.detect.minNote = note;
            this.detect.source = {
                sourceId: event.sourceId,
                deviceId: event.deviceId || null,
                name: event.sourceLabel || "",
                manufacturer: event.deviceManufacturer || "",
                fingerprint: event.deviceFingerprint || "",
            };
            this.detect.step = "high";
            eventBus.emit("detect:prompt", { step: "high", minNote: note });
            return;
        }
        if (this.detect.step === "high") {
            let minNote = this.detect.minNote;
            let maxNote = note;
            if (maxNote < minNote) {
                const tmp = minNote;
                minNote = maxNote;
                maxNote = tmp;
            }
            const source = this.detect.source || null;
            this.detect = null;
            eventBus.emit("detect:complete", {
                minNote,
                maxNote,
                keyCount: maxNote - minNote + 1,
                source,
            });
        }
    }

    #maybeThru(event, settings) {
        if (event.sourceId === SOURCE_SCORE || !settings.midi.thru || !this.midiOutput?.isReady()) return null;
        const sourceId = event.sourceId || "";
        if (sourceId.startsWith("midi:") && this.midiOutput.wouldLoop(sourceId.slice(5), {
            name: event.sourceLabel,
            manufacturer: event.deviceManufacturer,
        })) {
            logger.debug("thru loop blocked", sourceId);
            const now = Date.now();
            if (now - this._lastLoopWarn > 4000) {
                this._lastLoopWarn = now;
                eventBus.emit("notify", { type: "warn", key: "notify.thruLoopBlocked" });
            }
            return null;
        }
        return this.midiOutput.sendEvent(event) ? this.midiOutput.outputId : null;
    }
}
