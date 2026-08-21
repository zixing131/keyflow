import {
    SOURCE_KEYBOARD,
    MIDI_NOTE_MAX,
    MIDI_NOTE_MIN,
} from "../config.js";
import { clamp, clampMidi, clampVelocity, isEditableTarget, $ } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { encodeCc, encodeNoteOff, encodeNoteOn, EVENT_TYPES } from "../midi/midi-utils.js";
import { parseMidiMessage } from "../midi/midi-parser.js";
import { CC } from "../midi/midi-utils.js";

export class KeyboardInput {
    constructor({ router, appState }) {
        this.router = router;
        this.appState = appState;
        this.pressedKeys = new Set();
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
        for (const [code, note] of this.heldNotes) {
            this.#emitNoteOff(note);
            this.heldNotes.delete(code);
        }
        if (this.pressedKeys.has("Space")) this.#emitSustain(false);
        this.pressedKeys.clear();
    }

    onKeyDown(event) {
        if (this.waitingBind) {
            eventBus.emit("mapping:capture", { code: event.code, event });
            event.preventDefault();
            return;
        }
        if (isEditableTarget(event.target)) return;
        const settingsOpen = !$("#modal-settings")?.hidden;
        const detectOpen = !$("#modal-detect")?.hidden;
        const mobilePromptOpen = !$("#modal-mobile-play")?.hidden;
        if ((settingsOpen || detectOpen || mobilePromptOpen) && event.code === "Escape") {
            event.preventDefault();
            eventBus.emit("ui:close-modals");
            return;
        }
        if (settingsOpen || mobilePromptOpen) return;
        if (event.repeat) return;
        if (this.pressedKeys.has(event.code)) return;

        const action = this.appState.settings.keyboardMapping[event.code];
        if (!action) return;

        this.pressedKeys.add(event.code);
        if (action.type === "noteOffset" || action.type === "sustain") event.preventDefault();
        this.#dispatch(action, "down", event.code);
    }

    onKeyUp(event) {
        if (isEditableTarget(event.target) && !this.pressedKeys.has(event.code)) return;
        if (!this.pressedKeys.has(event.code)) return;
        this.pressedKeys.delete(event.code);
        const action = this.appState.settings.keyboardMapping[event.code];
        if (!action) return;
        this.#dispatch(action, "up", event.code);
    }

    #dispatch(action, phase, code) {
        switch (action.type) {
            case "noteOffset":
                this.#handleNote(action.offset || 0, phase, code);
                break;
            case "sustain":
                if (phase === "down") this.#emitSustain(true);
                if (phase === "up") this.#emitSustain(false);
                break;
            case "octaveUp":
                if (phase === "down") this.#shiftBase(12);
                break;
            case "octaveDown":
                if (phase === "down") this.#shiftBase(-12);
                break;
            case "semitoneUp":
                if (phase === "down") this.#shiftTranspose(1);
                break;
            case "semitoneDown":
                if (phase === "down") this.#shiftTranspose(-1);
                break;
            case "velocityUp":
                if (phase === "down") this.#shiftVelocity(5);
                break;
            case "velocityDown":
                if (phase === "down") this.#shiftVelocity(-5);
                break;
            case "panic":
                if (phase === "down") eventBus.emit("action:panic");
                break;
            default:
                if (phase === "down") eventBus.emit(`action:${action.type}`);
                break;
        }
    }

    #handleNote(offset, phase, code) {
        const base = this.appState.settings.ui.baseNote;
        const note = clampMidi(base + offset);
        if (phase === "down") {
            this.heldNotes.set(code, note);
            this.#emitNoteOn(note);
        } else {
            const held = this.heldNotes.get(code);
            this.heldNotes.delete(code);
            this.#emitNoteOff(held ?? note);
        }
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

    #emitNoteOn(note) {
        const velocity = clamp(this.appState.settings.ui.computerVelocity, 1, 127);
        const raw = encodeNoteOn(0, note, velocity);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = "keyboard";
            this.router.ingest(ev);
        });
    }

    #emitNoteOff(note) {
        const raw = encodeNoteOff(0, note, 64);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = "keyboard";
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
