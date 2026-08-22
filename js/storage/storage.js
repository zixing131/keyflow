import {
    DEFAULT_AUDIO,
    DEFAULT_KEYBOARD_MAPPING,
    DEFAULT_MIDI,
    DEFAULT_UI,
    LEGACY_AUDIO_DEFAULTS,
    STORAGE_KEYS,
} from "../config.js";
import { clone, deepMerge } from "../utils/helpers.js";
import { logger } from "../utils/logger.js";
import { eventBus } from "../utils/events.js";

function safeGet(key) {
    try {
        return localStorage.getItem(key);
    } catch (err) {
        logger.warn("localStorage get failed", key, err);
        return null;
    }
}

function safeSet(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (err) {
        logger.warn("localStorage set failed", key, err);
        return false;
    }
}

function parseJson(raw, fallback, key) {
    if (raw == null || raw === "") return clone(fallback);
    try {
        const parsed = JSON.parse(raw);
        if (parsed == null || typeof parsed !== "object") {
            throw new Error("not an object");
        }
        return deepMerge(clone(fallback), parsed);
    } catch (err) {
        logger.error(`Invalid JSON for ${key}, restoring defaults`, err);
        eventBus.emit("config:invalid", { key, error: err });
        return clone(fallback);
    }
}

export const storage = {
    loadAudio() {
        const audio = parseJson(safeGet(STORAGE_KEYS.audio), DEFAULT_AUDIO, STORAGE_KEYS.audio);
        const legacy = LEGACY_AUDIO_DEFAULTS;
        const untouched =
            audio.masterVolume === legacy.masterVolume
            && audio.attack === legacy.attack
            && audio.decay === legacy.decay
            && audio.sustain === legacy.sustain
            && audio.release === legacy.release;
        return untouched ? clone(DEFAULT_AUDIO) : audio;
    },

    loadMidi() {
        return parseJson(safeGet(STORAGE_KEYS.midi), DEFAULT_MIDI, STORAGE_KEYS.midi);
    },

    loadUi() {
        return parseJson(safeGet(STORAGE_KEYS.ui), DEFAULT_UI, STORAGE_KEYS.ui);
    },

    loadKeyboardMapping() {
        const raw = safeGet(STORAGE_KEYS.keyboardMapping);
        if (!raw) return clone(DEFAULT_KEYBOARD_MAPPING);
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                throw new Error("mapping must be an object");
            }
            return parsed;
        } catch (err) {
            logger.error("Invalid keyboard mapping, restoring defaults", err);
            return clone(DEFAULT_KEYBOARD_MAPPING);
        }
    },

    loadMidiMapping() {
        const raw = safeGet(STORAGE_KEYS.midiMapping);
        if (!raw) return [];
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (err) {
            logger.error("Invalid MIDI mapping, restoring empty list", err);
            return [];
        }
    },

    loadTheme() {
        const theme = safeGet(STORAGE_KEYS.theme);
        if (theme === "light" || theme === "dark" || theme === "system") return theme;
        return "system";
    },

    saveAudio(value) {
        safeSet(STORAGE_KEYS.audio, JSON.stringify(value));
    },

    saveMidi(value) {
        safeSet(STORAGE_KEYS.midi, JSON.stringify(value));
    },

    saveUi(value) {
        safeSet(STORAGE_KEYS.ui, JSON.stringify(value));
    },

    saveKeyboardMapping(value) {
        safeSet(STORAGE_KEYS.keyboardMapping, JSON.stringify(value));
    },

    saveMidiMapping(value) {
        safeSet(STORAGE_KEYS.midiMapping, JSON.stringify(value));
    },

    saveTheme(value) {
        safeSet(STORAGE_KEYS.theme, value);
    },

    loadAll() {
        return {
            audio: this.loadAudio(),
            midi: this.loadMidi(),
            ui: this.loadUi(),
            keyboardMapping: this.loadKeyboardMapping(),
            midiMapping: this.loadMidiMapping(),
            theme: this.loadTheme(),
        };
    },
};
