import { SOURCE_KEYBOARD, SOURCE_POINTER, SOURCE_SIMULATOR } from "../config.js";
import { applyVelocityCurve, clampMidi } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { logger } from "../utils/logger.js";
import { CC, encodeMidiEvent, EVENT_TYPES } from "./midi-utils.js";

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
        const routed = this.#applyProfile(event);
        logger.debug("midi", routed.type, routed);

        if (routed.type === EVENT_TYPES.NOTE_ON && this.detect) {
            this.#handleDetect(routed.originalNote ?? routed.note);
        }

        const settings = this.appState.settings;
        const passPerformance = this.#matchesChannel(routed, settings.midi.channel);

        if (passPerformance) {
            this.audio.handle(routed);
            eventBus.emit("midi:performance", routed);
        }

        this.#maybeThru(routed, settings);
        eventBus.emit("midi:event", routed);
    }

    ingestBytes(bytes, meta) {
        const { parseMidiMessage } = this.parserModule || {};
        if (parseMidiMessage) {
            parseMidiMessage(bytes, meta).forEach((ev) => this.ingest(ev));
        }
    }

    panic() {
        this.audio.panic();
        this.midiOutput?.panic();
        eventBus.emit("app:panic");
    }

    #applyProfile(event) {
        const next = { ...event };
        const kind = sourceKind(event.sourceId);
        const midiProfile = kind === "midi" ? this.getDeviceProfile(event.sourceId) : null;
        const ui = this.appState.settings.ui;
        const midi = this.appState.settings.midi;

        const transpose = kind === "midi"
            ? (midiProfile?.transpose ?? 0)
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

    #handleDetect(note) {
        if (this.detect.step === "low") {
            this.detect.minNote = note;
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
            this.detect = null;
            eventBus.emit("detect:complete", {
                minNote,
                maxNote,
                keyCount: maxNote - minNote + 1,
            });
        }
    }

    #maybeThru(event, settings) {
        if (!settings.midi.thru) return;
        if (!this.midiOutput?.isReady()) return;
        const sourceId = event.sourceId || "";
        if (sourceId.startsWith("midi:")) {
            const deviceId = sourceId.slice(5);
            if (this.midiOutput.wouldLoop(deviceId)) {
                logger.debug("thru loop blocked", deviceId);
                return;
            }
        }
        if (event.type === EVENT_TYPES.CONTROL_CHANGE &&
            (event.controller === CC.ALL_SOUND_OFF || event.controller === CC.ALL_NOTES_OFF) &&
            sourceId.startsWith("midi:")) {
            // still forward panic-style CC
        }
        this.midiOutput.sendEvent(event);
    }
}
