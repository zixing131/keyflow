import {
    SOURCE_KEYBOARD,
    MIDI_NOTE_MAX,
    MIDI_NOTE_MIN,
} from "../config.js";
import { clamp, clampMidi, clampVelocity, isEditableTarget, $ } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { encodeCc, encodeNoteOff, encodeNoteOn } from "../midi/midi-utils.js";
import { parseMidiMessage } from "../midi/midi-parser.js";
import { CC } from "../midi/midi-utils.js";

export class KeyboardInput {
    constructor({ router, appState }) {
        this.router = router;
        this.appState = appState;
        this.pressedKeys = new Map();
        this.heldNotes = new Map();
        this.waitingBind = false;
        this.onKeyDown = this.onKeyDown.bind(this);
        this.onKeyUp = this.onKeyUp.bind(this);
    }

    start() {
        window.addEventListener("keydown", this.onKeyDown, true);
        window.addEventListener("keyup", this.onKeyUp, true);
    }

    stop() {
        window.removeEventListener("keydown", this.onKeyDown, true);
        window.removeEventListener("keyup", this.onKeyUp, true);
    }

    clear() {
        for (const code of this.pressedKeys.keys()) this.#releaseKey(code);
    }

    onKeyDown(event) {
        if (this.waitingBind) {
            event.preventDefault();
            if (event.code === "Escape") {
                eventBus.emit("mapping:cancel");
            } else {
                eventBus.emit("mapping:capture", { code: event.code, event });
            }
            return;
        }
        if (isEditableTarget(event.target)) return;
        const settingsOpen = !$("#modal-settings")?.hidden;
        const detectOpen = !$("#modal-detect")?.hidden;
        if ((settingsOpen || detectOpen) && event.code === "Escape") {
            event.preventDefault();
            eventBus.emit("ui:close-modals");
            return;
        }
        if (settingsOpen) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;

        const action = this.appState.settings.keyboardMapping[event.code];
        if (!action) return;

        if (action.type === "noteOffset" || action.type === "sustain") event.preventDefault();
        if (event.repeat || this.pressedKeys.has(event.code)) return;

        this.pressedKeys.set(event.code, action.type);
        this.#dispatch(action, event.code);
    }

    onKeyUp(event) {
        const type = this.pressedKeys.get(event.code);
        if (type === "noteOffset" || type === "sustain") event.preventDefault();
        this.#releaseKey(event.code);
    }

    #releaseKey(code) {
        const type = this.pressedKeys.get(code);
        this.pressedKeys.delete(code);
        const note = this.heldNotes.get(code);
        if (note != null) {
            this.heldNotes.delete(code);
            this.#emitNoteOff(note, code);
        }
        if (type === "sustain" && ![...this.pressedKeys.values()].includes("sustain")) {
            this.#emitSustain(false);
        }
    }

    #dispatch(action, code) {
        switch (action.type) {
            case "noteOffset":
                this.#handleNote(action.offset || 0, code);
                break;
            case "sustain":
                this.#emitSustain(true);
                break;
            case "octaveUp":
                this.#shiftBase(12);
                break;
            case "octaveDown":
                this.#shiftBase(-12);
                break;
            case "semitoneUp":
                this.#shiftTranspose(1);
                break;
            case "semitoneDown":
                this.#shiftTranspose(-1);
                break;
            case "velocityUp":
                this.#shiftVelocity(5);
                break;
            case "velocityDown":
                this.#shiftVelocity(-5);
                break;
            case "panic":
                eventBus.emit("action:panic");
                break;
            default:
                eventBus.emit(`action:${action.type}`);
                break;
        }
    }

    #handleNote(offset, code) {
        const note = clampMidi(this.appState.settings.ui.baseNote + offset);
        this.heldNotes.set(code, note);
        this.#emitNoteOn(note, code);
    }

    #shiftBase(delta) {
        const next = clamp(this.appState.settings.ui.baseNote + delta, MIDI_NOTE_MIN, MIDI_NOTE_MAX);
        this.appState.set("ui.baseNote", next);
    }

    #shiftTranspose(delta) {
        const next = clamp(this.appState.settings.ui.transpose + delta, -48, 48);
        this.appState.set("ui.transpose", next);
    }

    #shiftVelocity(delta) {
        const next = clampVelocity(this.appState.settings.ui.computerVelocity + delta) || 1;
        this.appState.set("ui.computerVelocity", clamp(next, 1, 127));
    }

    #emitNoteOn(note, code) {
        const velocity = clamp(this.appState.settings.ui.computerVelocity, 1, 127);
        const raw = encodeNoteOn(0, note, velocity);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = "keyboard";
            ev.inputId = code;
            this.router.ingest(ev);
        });
    }

    #emitNoteOff(note, code) {
        const raw = encodeNoteOff(0, note, 64);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = "keyboard";
            ev.inputId = code;
            this.router.ingest(ev);
        });
    }

    #emitSustain(on) {
        const raw = encodeCc(0, CC.SUSTAIN, on ? 127 : 0);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = "keyboard";
            this.router.ingest(ev);
        });
    }
}
