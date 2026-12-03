import { SOURCE_SCORE, WHITE_KEY_WIDTH_PX } from "../config.js";
import { eventBus } from "../utils/events.js";
import { clamp, clampMidi, pointerLocalX } from "../utils/helpers.js";
import { midiNoteToName } from "../utils/notes.js";
import { buildKeyboardLayout, computeDisplayRange } from "../utils/keyboard-layout.js";
import { i18n } from "../i18n/i18n.js";
import { EVENT_TYPES } from "../midi/midi-utils.js";

const PLAY_VISIBLE_WHITES = 14;
const MOBILE_PLAY_MIN_WHITE_PX = 36;

const KEY_CODE_SYMBOLS = {
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Minus: "-",
    Equal: "=",
    Backquote: "`",
    Space: "␣",
};

function formatKeyCode(code) {
    if (!code) return "";
    if (KEY_CODE_SYMBOLS[code]) return KEY_CODE_SYMBOLS[code];
    if (code.startsWith("Key")) return code.slice(3);
    if (code.startsWith("Digit")) return code.slice(5);
    if (code.startsWith("Numpad")) return code.slice(6);
    return code.length <= 3 ? code : "";
}

export class PianoView {
    #navPointer = null;
    #gripPointer = null;
    #navLast = 0;
    #gripLast = 0;
    #wrongTimers = new Map();

    constructor({ appState, root, scroll, meta, band, grip, nav, navKeys, navWindow }) {
        this.appState = appState;
        this.root = root;
        this.scroll = scroll;
        this.meta = meta;
        this.band = band || root;
        this.grip = grip;
        this.nav = nav;
        this.navKeys = navKeys;
        this.navWindow = navWindow;
        this.keys = new Map();
        this.sources = new Map();
        this.guides = new Set();
        this.scoreRange = null;
        this.layout = null;
        this.centerOnNextZoom = false;

        eventBus.on("midi:performance", (ev) => this.#onEvent(ev));
        eventBus.on("score:guide", (ev) => this.#onGuide(ev));
        eventBus.on("score:wrong", (ev) => this.#onWrong(ev));
        eventBus.on("app:panic", () => this.clearActive());
        eventBus.on("ui:landscape-play", (on) => {
            this.centerOnNextZoom = Boolean(on);
            this.applyZoom();
        });
        eventBus.on("settings:change", ({ path, value }) => {
            if (path === "ui") {
                const keys = value && typeof value === "object" ? Object.keys(value) : [];
                if (keys.some((k) => ["minNote", "maxNote", "displayMode", "customDisplayMin", "customDisplayMax", "presetId"].includes(k))) {
                    this.render();
                } else {
                    if (keys.includes("zoom")) this.applyZoom();
                    if (keys.some((k) => ["keyLabels", "baseNote", "transpose"].includes(k))) this.updateKeyLabels();
                }
                return;
            }
            if (
                path.startsWith("ui.minNote") ||
                path.startsWith("ui.maxNote") ||
                path.startsWith("ui.displayMode") ||
                path.startsWith("ui.customDisplay") ||
                path === "ui.presetId"
            ) {
                this.render();
            } else if (path === "ui.zoom") {
                this.applyZoom();
            } else if (
                path === "ui.keyLabels" ||
                path === "ui.baseNote" ||
                path === "ui.transpose" ||
                path === "keyboardMapping"
            ) {
                this.updateKeyLabels();
            }
        });
        eventBus.on("i18n:change", () => this.#labelPan());
        window.addEventListener("resize", () => this.applyZoom());
        this.scroll.addEventListener("scroll", () => this.#syncNav(), { passive: true });
        this.#bindPan();
    }

    displayRange() {
        const ui = this.appState.settings.ui;
        const range = computeDisplayRange(
            { minNote: ui.minNote, maxNote: ui.maxNote },
            ui.displayMode,
            { minNote: ui.customDisplayMin, maxNote: ui.customDisplayMax },
        );

        if (!this.scoreRange) return range;
        return {
            minNote: Math.min(range.minNote, this.scoreRange.minNote),
            maxNote: Math.max(range.maxNote, this.scoreRange.maxNote),
        };
    }

    setScoreRange(range) {
        const before = this.displayRange();
        this.scoreRange = range;
        const after = this.displayRange();
        if (before.minNote !== after.minNote || before.maxNote !== after.maxNote) this.render();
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

            const shortcut = document.createElement("span");
            shortcut.className = "key-shortcut";
            const label = document.createElement("span");
            label.className = "key-label";

            el.append(shortcut, label);
            this.keys.set(key.note, el);
            (key.isBlack ? blacks : whites).appendChild(el);
        }
        this.root.append(whites, blacks);
        this.updateKeyLabels();
        this.#renderNavKeys();
        this.applyZoom();
        this.updateMeta();
        this.#restoreActive();
    }

    updateKeyLabels() {
        if (!this.layout) return;
        const ui = this.appState.settings.ui;
        const mode = ui.keyLabels || "keys";
        const keyMap = mode === "keys" ? this.#buildShortcutMap() : null;
        this.root.dataset.labelMode = mode;

        for (const key of this.layout.keys) {
            const el = this.keys.get(key.note);
            if (!el) continue;
            const labelEl = el.querySelector(".key-label");
            const shortcutEl = el.querySelector(".key-shortcut");
            const name = midiNoteToName(key.note);
            const isC = name.startsWith("C") && !name.startsWith("C#");

            if (labelEl) {
                if (mode === "none") labelEl.textContent = "";
                else if (mode === "all") labelEl.textContent = key.isBlack ? name.replace(/-?\d+$/, "") : name;
                else labelEl.textContent = isC ? name : "";
            }
            if (shortcutEl) {
                const cap = keyMap?.get(key.note) || "";
                shortcutEl.textContent = cap;
                shortcutEl.hidden = !cap;
            }
        }
    }

    #buildShortcutMap() {
        const mapping = this.appState.settings.keyboardMapping || {};
        const base = this.appState.settings.ui.baseNote ?? 60;
        const transpose = this.appState.settings.ui.transpose || 0;
        const byNote = new Map();
        for (const [code, action] of Object.entries(mapping)) {
            if (action?.type !== "noteOffset") continue;
            const note = clampMidi(clampMidi(base + (action.offset || 0)) + transpose);
            const cap = formatKeyCode(code);
            if (cap && !byNote.has(note)) byNote.set(note, cap);
        }
        return byNote;
    }

    applyZoom() {
        if (!this.layout) return;
        const zoom = this.appState.settings.ui.zoom;
        const whiteCount = Math.max(1, this.layout.whiteCount);
        const mobile = document.documentElement.classList.contains("is-mobile")
            || matchMedia("(max-width: 760px), (pointer: coarse)").matches;
        if (mobile && zoom === "fit") {
            const port = Math.max(1, this.scroll.clientWidth);
            const keyWidth = Math.max(MOBILE_PLAY_MIN_WHITE_PX, port / PLAY_VISIBLE_WHITES);
            this.band.style.width = `${Math.max(port, whiteCount * keyWidth)}px`;
        } else if (zoom === "fit") {
            this.band.style.width = "100%";
        } else {
            const factor = Number(zoom) / 100 || 1;
            this.band.style.width = `${whiteCount * WHITE_KEY_WIDTH_PX * factor}px`;
        }
        if (this.band !== this.root) this.root.style.width = "100%";
        requestAnimationFrame(() => {
            if (this.centerOnNextZoom) {
                this.centerOnNextZoom = false;
                this.scrollToNote(this.appState.settings.ui.baseNote || 60);
            }
            this.#syncNav();
        });
    }

    updateMeta() {
        if (!this.meta) return;
        const range = this.displayRange();
        const count = range.maxNote - range.minNote + 1;
        this.meta.textContent = `${i18n.t("piano.keys", { count })} · ${i18n.t("piano.range", {
            low: midiNoteToName(range.minNote),
            high: midiNoteToName(range.maxNote),
        })}`;
        this.#labelPan();
    }

    scrollToNote(note) {
        const port = this.scroll.clientWidth;
        const max = Math.max(0, this.scroll.scrollWidth - port);
        const el = this.keys.get(note);
        if (!el) {
            this.scroll.scrollLeft = max / 2;
            return;
        }
        const center = el.offsetLeft + el.offsetWidth / 2;
        this.scroll.scrollLeft = clamp(center - port / 2, 0, max);
    }

    panBy(deltaLocalX) {
        const max = Math.max(0, this.scroll.scrollWidth - this.scroll.clientWidth);
        this.scroll.scrollLeft = clamp(this.scroll.scrollLeft - deltaLocalX, 0, max);
    }

    canPan() {
        return this.scroll.scrollWidth > this.scroll.clientWidth + 1;
    }

    clearActive() {
        this.sources.clear();
        this.guides.clear();
        this.#wrongTimers.forEach((t) => clearTimeout(t));
        this.#wrongTimers.clear();
        this.keys.forEach((el) => el.classList.remove("is-active", "is-guide", "is-wrong"));
    }

    #onGuide({ note, on }) {
        if (on) this.guides.add(note);
        else this.guides.delete(note);
        this.keys.get(note)?.classList.toggle("is-guide", Boolean(on));
        if (on && this.appState.settings.ui.autoFollow) this.ensureNoteVisible(note);
    }

    #onWrong({ note }) {
        const el = this.keys.get(note);
        if (!el) return;
        el.classList.add("is-wrong");
        clearTimeout(this.#wrongTimers.get(note));
        const timer = setTimeout(() => {
            el.classList.remove("is-wrong");
            this.#wrongTimers.delete(note);
        }, 360);
        this.#wrongTimers.set(note, timer);
    }

    #labelPan() {
        if (this.nav) this.nav.setAttribute("aria-label", i18n.t("piano.pan"));
        if (this.grip) this.grip.setAttribute("aria-label", i18n.t("piano.grip"));
    }

    #renderNavKeys() {
        if (!this.navKeys || !this.layout) return;
        this.navKeys.innerHTML = "";
        for (const key of this.layout.keys) {
            const el = document.createElement("span");
            el.className = `piano-nav-key ${key.isBlack ? "is-black" : "is-white"}`;
            el.style.left = `${key.left}%`;
            el.style.width = `${key.width}%`;
            this.navKeys.appendChild(el);
        }
    }

    #syncNav() {
        if (!this.nav || !this.navWindow) return;
        const port = this.scroll.clientWidth;
        const total = this.scroll.scrollWidth;
        const overflow = total > port + 1;
        this.nav.hidden = !overflow;
        this.scroll.classList.toggle("is-pannable", overflow);
        if (this.grip) this.grip.hidden = !overflow;
        if (!overflow) return;
        const leftPct = (this.scroll.scrollLeft / total) * 100;
        const widthPct = (port / total) * 100;
        this.navWindow.style.left = `${leftPct}%`;
        this.navWindow.style.width = `${widthPct}%`;
        const max = Math.max(1, total - port);
        const now = Math.round((this.scroll.scrollLeft / max) * 100);
        this.nav.setAttribute("aria-valuenow", String(now));
    }

    #bindPan() {
        if (this.nav) {
            this.nav.addEventListener("pointerdown", (e) => this.#onNavDown(e));
        }
        if (this.grip) {
            this.grip.addEventListener("pointerdown", (e) => this.#onGripDown(e));
        }
        window.addEventListener("pointermove", (e) => this.#onPanMove(e));
        window.addEventListener("pointerup", (e) => this.#onPanUp(e));
        window.addEventListener("pointercancel", (e) => this.#onPanUp(e));
    }

    #onNavDown(event) {
        if (event.button != null && event.button !== 0) return;
        event.preventDefault();
        this.#navPointer = event.pointerId;
        try {
            this.nav.setPointerCapture(event.pointerId);
        } catch {
            /* optional */
        }
        const x = pointerLocalX(this.nav, event.clientX);
        const total = Math.max(1, this.scroll.scrollWidth);
        const port = this.scroll.clientWidth;
        const navW = Math.max(1, this.nav.clientWidth);
        const winLeft = (this.scroll.scrollLeft / total) * navW;
        const winRight = winLeft + (port / total) * navW;
        if (x < winLeft || x > winRight) this.#seekNav(x);
        this.#navLast = x;
    }

    #onGripDown(event) {
        if (event.button != null && event.button !== 0) return;
        if (!this.canPan()) return;
        event.preventDefault();
        this.#gripPointer = event.pointerId;
        try {
            this.grip.setPointerCapture(event.pointerId);
        } catch {
            /* optional */
        }
        this.#gripLast = pointerLocalX(this.scroll, event.clientX);
        this.grip.classList.add("is-dragging");
    }

    #onPanMove(event) {
        if (this.#navPointer === event.pointerId) {
            const x = pointerLocalX(this.nav, event.clientX);
            const dx = x - this.#navLast;
            this.#navLast = x;
            const total = this.scroll.scrollWidth;
            const navW = Math.max(1, this.nav.clientWidth);
            this.scroll.scrollLeft += (dx / navW) * total;
        } else if (this.#gripPointer === event.pointerId) {
            const x = pointerLocalX(this.scroll, event.clientX);
            this.panBy(x - this.#gripLast);
            this.#gripLast = x;
        }
    }

    #onPanUp(event) {
        if (this.#navPointer === event.pointerId) this.#navPointer = null;
        if (this.#gripPointer === event.pointerId) {
            this.#gripPointer = null;
            this.grip?.classList.remove("is-dragging");
        }
    }

    #seekNav(localX) {
        const port = this.scroll.clientWidth;
        const total = this.scroll.scrollWidth;
        const navW = Math.max(1, this.nav.clientWidth);
        const center = (localX / navW) * total;
        const max = Math.max(0, total - port);
        this.scroll.scrollLeft = clamp(center - port / 2, 0, max);
    }

    #onEvent(event) {
        const { note } = event;
        if (event.type === EVENT_TYPES.NOTE_ON) {
            this.#addSource(note, token(event));
            const follow = this.appState.settings.ui.autoFollow;
            if (follow && (event.sourceId !== SOURCE_SCORE || event.hand !== "lh")) this.ensureNoteVisible(note);
        } else if (event.type === EVENT_TYPES.NOTE_OFF) {
            this.#removeSource(note, token(event));
        }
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
        for (const note of this.sources.keys()) this.keys.get(note)?.classList.add("is-active");
        for (const note of this.guides) this.keys.get(note)?.classList.add("is-guide");
    }

    ensureNoteVisible(note) {
        const el = this.keys.get(note);
        if (!el || !this.scroll) return;
        const viewLeft = this.scroll.scrollLeft;
        const viewRight = viewLeft + this.scroll.clientWidth;
        const keyLeft = el.offsetLeft;
        const keyRight = keyLeft + el.offsetWidth;
        if (keyLeft < viewLeft + 8 || keyRight > viewRight - 8) {
            this.scrollToNote(note);
        }
    }
}

function token(event) {
    return event.noteId ?? `${event.sourceId || "src"}:${event.channel ?? 0}`;
}
