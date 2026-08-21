import { SOURCE_POINTER } from "../config.js";
import { clamp, clampVelocity } from "../utils/helpers.js";
import { encodeNoteOff, encodeNoteOn } from "../midi/midi-utils.js";
import { parseMidiMessage } from "../midi/midi-parser.js";

export class PointerInput {
    constructor({ router, appState, root }) {
        this.router = router;
        this.appState = appState;
        this.root = root;
        this.pointers = new Map();
        this.onDown = this.onDown.bind(this);
        this.onMove = this.onMove.bind(this);
        this.onUp = this.onUp.bind(this);
    }

    start() {
        this.root.addEventListener("pointerdown", this.onDown);
        window.addEventListener("pointermove", this.onMove);
        window.addEventListener("pointerup", this.onUp);
        window.addEventListener("pointercancel", this.onUp);
        this.root.addEventListener("contextmenu", (e) => {
            if (e.target.closest(".key")) e.preventDefault();
        });
    }

    clear() {
        for (const pointerId of [...this.pointers.keys()]) {
            this.#release(pointerId);
        }
    }

    onDown(event) {
        const key = event.target.closest(".key");
        if (!key) return;
        event.preventDefault();
        try {
            key.setPointerCapture(event.pointerId);
        } catch {
            /* capture optional */
        }
        const note = Number(key.dataset.note);
        this.#press(event.pointerId, note, this.#velocity(event, key));
    }

    onMove(event) {
        if (!this.pointers.has(event.pointerId)) return;
        const el = document.elementFromPoint(event.clientX, event.clientY);
        const key = el?.closest?.(".key");
        const note = key ? Number(key.dataset.note) : null;
        const prev = this.pointers.get(event.pointerId);
        if (note === prev.note) return;
        this.#release(event.pointerId);
        if (note != null && key) {
            this.#press(event.pointerId, note, this.#velocity(event, key));
        }
    }

    onUp(event) {
        if (!this.pointers.has(event.pointerId)) return;
        this.#release(event.pointerId);
    }

    #press(pointerId, note, velocity) {
        this.pointers.set(pointerId, { note, velocity });
        const raw = encodeNoteOn(0, note, velocity);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_POINTER,
        }).forEach((ev) => {
            ev.sourceLabel = "pointer";
            this.router.ingest(ev);
        });
    }

    #release(pointerId) {
        const prev = this.pointers.get(pointerId);
        this.pointers.delete(pointerId);
        if (!prev) return;
        const raw = encodeNoteOff(0, prev.note, 64);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_POINTER,
        }).forEach((ev) => {
            ev.sourceLabel = "pointer";
            this.router.ingest(ev);
        });
    }

    #velocity(event, keyEl) {
        const fallback = clamp(this.appState.settings.ui.computerVelocity, 1, 127);
        if (event.pointerType === "mouse") return fallback;
        const rect = keyEl.getBoundingClientRect();
        const t = clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
        return clampVelocity(1 + t * 126) || 1;
    }
}
