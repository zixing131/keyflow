import { SOURCE_POINTER } from "../config.js";
import { clamp, clampVelocity } from "../utils/helpers.js";
import { encodeNoteOff, encodeNoteOn } from "../midi/midi-utils.js";
import { parseMidiMessage } from "../midi/midi-parser.js";

const PAN_THRESHOLD = 8;

export class PointerInput {
    constructor({ router, appState, root, piano }) {
        this.router = router;
        this.appState = appState;
        this.root = root;
        this.piano = piano;
        this.pointers = new Map();
        this.panning = false;
        this.panLast = 0;
        this.onDown = this.onDown.bind(this);
        this.onMove = this.onMove.bind(this);
        this.onUp = this.onUp.bind(this);
    }

    start() {
        this.root.addEventListener("pointerdown", this.onDown);
        this.root.addEventListener("lostpointercapture", this.onUp);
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
        this.panning = false;
    }

    onDown(event) {
        const key = event.target.closest(".key");
        if (!key || (event.pointerType === "mouse" && event.button !== 0)) return;
        event.preventDefault();
        try {
            key.setPointerCapture(event.pointerId);
        } catch {
            /* capture optional */
        }
        this.pointers.set(event.pointerId, {
            note: null,
            velocity: 0,
            type: event.pointerType,
            x: event.clientX,
            y: event.clientY,
        });
        if (this.panning) {
            this.#updatePan(true);
            return;
        }
        this.#resetPanOrigin();
        const note = Number(key.dataset.note);
        this.#press(event.pointerId, note, this.#velocity(event, key));
    }

    onMove(event) {
        const rec = this.pointers.get(event.pointerId);
        if (!rec) return;
        rec.x = event.clientX;
        rec.y = event.clientY;
        if (!this.panning && this.#wantsPan()) this.#beginPan();
        if (this.panning) {
            this.#updatePan();
            return;
        }
        const el = document.elementFromPoint(event.clientX, event.clientY);
        const rawKey = el?.closest?.(".key");
        const key = rawKey && this.root.contains(rawKey) ? rawKey : null;
        const note = key ? Number(key.dataset.note) : null;
        if (note === rec.note) return;
        this.#releaseNote(event.pointerId);
        if (note != null && key) {
            this.#press(event.pointerId, note, this.#velocity(event, key));
        }
    }

    onUp(event) {
        if (!this.pointers.has(event.pointerId)) return;
        this.#release(event.pointerId);
        if (this.pointers.size === 0) this.panning = false;
        else if (this.panning) this.#updatePan(true);
        else this.#resetPanOrigin();
    }

    #resetPanOrigin() {
        for (const pointer of this.pointers.values()) {
            pointer.startX = pointer.x;
            pointer.startY = pointer.y;
        }
        this.panLast = this.#centroidX();
    }

    #wantsPan() {
        if (this.pointers.size !== 2 || !this.piano?.canPan()) return false;
        const [first, second] = this.pointers.values();
        if (first.type !== "touch" || second.type !== "touch") return false;

        // Independent touches play chords. Two fingers moving together scroll.
        const firstX = first.x - first.startX;
        const secondX = second.x - second.startX;
        return firstX * secondX > 0
            && Math.abs(firstX) >= Math.max(PAN_THRESHOLD, Math.abs(first.y - first.startY))
            && Math.abs(secondX) >= Math.max(PAN_THRESHOLD, Math.abs(second.y - second.startY));
    }

    #beginPan() {
        for (const id of this.pointers.keys()) this.#releaseNote(id);
        this.panning = true;
    }

    #updatePan(resetOnly = false) {
        const now = this.#centroidX();
        if (!resetOnly) this.piano?.panBy(now - this.panLast);
        this.panLast = now;
    }

    #centroidX() {
        let sum = 0;
        for (const { x } of this.pointers.values()) sum += x;
        return this.pointers.size ? sum / this.pointers.size : 0;
    }

    #press(pointerId, note, velocity) {
        const rec = this.pointers.get(pointerId) || { x: 0, y: 0 };
        rec.note = note;
        rec.velocity = velocity;
        this.pointers.set(pointerId, rec);
        const raw = encodeNoteOn(0, note, velocity);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_POINTER,
        }).forEach((ev) => {
            ev.sourceLabel = "pointer";
            ev.inputId = pointerId;
            this.router.ingest(ev);
        });
    }

    #release(pointerId) {
        this.#releaseNote(pointerId);
        this.pointers.delete(pointerId);
    }

    #releaseNote(pointerId) {
        const prev = this.pointers.get(pointerId);
        if (!prev || prev.note == null) return;
        const note = prev.note;
        prev.note = null;
        const raw = encodeNoteOff(0, note, 64);
        parseMidiMessage(raw, {
            timestamp: performance.now(),
            sourceId: SOURCE_POINTER,
        }).forEach((ev) => {
            ev.sourceLabel = "pointer";
            ev.inputId = pointerId;
            this.router.ingest(ev);
        });
    }

    #velocity(event, keyEl) {
        const fallback = clamp(this.appState.settings.ui.computerVelocity, 1, 127);
        if (event.pointerType === "mouse") return fallback;
        const rect = keyEl.getBoundingClientRect();
        const t = clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
        return clampVelocity(fallback * (0.72 + t * 0.28)) || fallback;
    }
}
