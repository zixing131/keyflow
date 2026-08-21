import {
    DEFAULT_AUDIO,
    DEFAULT_KEYBOARD_MAPPING,
    DEFAULT_MIDI,
    DEFAULT_UI,
} from "./config.js";
import { clone, debounce, getByPath, setByPath } from "./utils/helpers.js";
import { eventBus } from "./utils/events.js";
import { storage } from "./storage/storage.js";

function persist(settings) {
    storage.saveAudio(settings.audio);
    storage.saveMidi(settings.midi);
    storage.saveUi(settings.ui);
    storage.saveTheme(settings.theme);
    storage.saveKeyboardMapping(settings.keyboardMapping);
    storage.saveMidiMapping(settings.midiMapping);
}

const persistSoon = debounce((settings) => persist(settings), 180);

export class AppState {
    constructor() {
        this.settings = {
            audio: clone(DEFAULT_AUDIO),
            midi: clone(DEFAULT_MIDI),
            ui: clone(DEFAULT_UI),
            keyboardMapping: clone(DEFAULT_KEYBOARD_MAPPING),
            midiMapping: [],
            theme: "system",
            language: "en-US",
        };
    }

    hydrate(saved) {
        this.settings.audio = saved.audio;
        this.settings.midi = saved.midi;
        this.settings.ui = saved.ui;
        this.settings.keyboardMapping = saved.keyboardMapping;
        this.settings.midiMapping = saved.midiMapping;
        this.settings.theme = saved.theme;
        this.settings.language = saved.language;
    }

    get(path) {
        return getByPath(this.settings, path);
    }

    set(path, value, { persistData = true, emit = true } = {}) {
        setByPath(this.settings, path, value);
        if (emit) eventBus.emit("settings:change", { path, value, settings: this.settings });
        if (persistData) persistSoon(this.settings);
    }

    patch(partial, prefix) {
        Object.entries(partial).forEach(([key, value]) => {
            this.set(prefix ? `${prefix}.${key}` : key, value, { persistData: false, emit: false });
        });
        persistSoon(this.settings);
        eventBus.emit("settings:change", { path: prefix || "*", value: partial, settings: this.settings });
    }
}

export const appState = new AppState();
