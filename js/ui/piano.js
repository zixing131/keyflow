import { WHITE_KEY_WIDTH_PX } from "../config.js";
import { eventBus } from "../utils/events.js";
import { $, clamp } from "../utils/helpers.js";
import { midiNoteToName } from "../utils/notes.js";
import { buildKeyboardLayout, computeDisplayRange } from "../utils/keyboard-layout.js";
import { i18n } from "../i18n/i18n.js";
import { EVENT_TYPES } from "../midi/midi-utils.js";

export class PianoView {
    constructor({ appState, root, scroll, meta }) {
        this.appState = appState;
        this.root = root;
        this.scroll = scroll;
        this.meta = meta;
        this.keys = new Map();
        this.sources = new Map();
        this.layout = null;
        eventBus.on("midi:performance", (ev) => this.#onEvent(ev));
        eventBus.on("app:panic", () => this.clearActive());
        eventBus.on("settings:change", ({ path }) => {
            if (
                path.startsWith("ui.minNote") ||
                path.startsWith("ui.maxNote") ||
                path.startsWith("ui.displayMode") ||
                path.startsWith("ui.customDisplay") ||
                path.startsWith("ui.zoom") ||
                path === "ui.presetId"
            ) {
                this.render();
            }
        });
        window.addEventListener("resize", () => this.applyZoom());
    }

    displayRange() {
        const ui = this.appState.settings.ui;
        return computeDisplayRange(
            { minNote: ui.minNote, maxNote: ui.maxNote },
            ui.displayMode,
            { minNote: ui.customDisplayMin, maxNote: ui.customDisplayMax },
        );
    }

    render() {
        const range = this.displayRange();
        this.layout = buildKeyboardLayout(range.minNote, range.maxNote);
        this.root.innerHTML = "";
        this.keys.clear();
        const whites = document.createElement("div");
        whites.className = "piano-whites";
        const blacks = document.createElement("div");
        blacks.className = "piano-blacks";

        for (const key of this.layout.keys) {
            const el = document.createElement("button");
            el.type = "button";
            el.className = `key ${key.isBlack ? "key-black" : "key-white"}`;
            el.dataset.note = String(key.note);
            el.style.left = `${key.left}%`;
            el.style.width = `${key.width}%`;
            el.setAttribute("aria-label", midiNoteToName(key.note));
            const label = document.createElement("span");
            label.className = "key-label";
            const name = midiNoteToName(key.note);
            if (name.startsWith("C") && !name.startsWith("C#")) label.textContent = name;
            el.appendChild(label);
            this.keys.set(key.note, el);
            (key.isBlack ? blacks : whites).appendChild(el);
        }
        this.root.append(whites, blacks);
        this.applyZoom();
        this.updateMeta();
        this.#restoreActive();
    }

    applyZoom() {
        if (!this.layout) return;
        const zoom = this.appState.settings.ui.zoom;
        const whiteCount = Math.max(1, this.layout.whiteCount);
        if (zoom === "fit") {
            this.root.style.width = "100%";
        } else {
            const factor = Number(zoom) / 100 || 1;
            this.root.style.width = `${whiteCount * WHITE_KEY_WIDTH_PX * factor}px`;
        }
    }

    updateMeta() {
        if (!this.meta) return;
        const range = this.displayRange();
        const count = range.maxNote - range.minNote + 1;
        this.meta.textContent = `${i18n.t("piano.keys", { count })} · ${i18n.t("piano.range", {
            low: midiNoteToName(range.minNote),
            high: midiNoteToName(range.maxNote),
        })}`;
    }

    clearActive() {
        this.sources.clear();
        this.keys.forEach((el) => el.classList.remove("is-active"));
    }

    #onEvent(event) {
        if (event.type === EVENT_TYPES.NOTE_ON) {
            const note = this.#visualNote(event);
            if (note == null) return;
            this.#addSource(note, token(event));
            if (this.appState.settings.ui.autoFollow) this.#follow(note);
        } else if (event.type === EVENT_TYPES.NOTE_OFF) {
            const note = this.#visualNote(event);
            if (note == null) return;
            this.#removeSource(note, token(event));
        }
    }

    #visualNote(event) {
        if (event.originalNote != null && this.keys.has(event.originalNote)) return event.originalNote;
        if (this.keys.has(event.note)) return event.note;
        return null;
    }

    #addSource(note, src) {
        if (!this.sources.has(note)) this.sources.set(note, new Set());
        this.sources.get(note).add(src);
        this.keys.get(note)?.classList.add("is-active");
    }

    #removeSource(note, src) {
        const set = this.sources.get(note);
        if (!set) return;
        set.delete(src);
        if (!set.size) {
            this.sources.delete(note);
            this.keys.get(note)?.classList.remove("is-active");
        }
    }

    #restoreActive() {
        for (const note of this.sources.keys()) {
            this.keys.get(note)?.classList.add("is-active");
        }
    }

    #follow(note) {
        const el = this.keys.get(note);
        if (!el || !this.scroll) return;
        const parent = this.scroll.getBoundingClientRect();
        const key = el.getBoundingClientRect();
        if (key.left < parent.left + 8 || key.right > parent.right - 8) {
            const delta = key.left - parent.left - parent.width / 2 + key.width / 2;
            this.scroll.scrollLeft = clamp(this.scroll.scrollLeft + delta, 0, this.scroll.scrollWidth);
        }
    }
}

function token(event) {
    return `${event.sourceId || "src"}:${event.channel ?? 0}`;
}

void $;
