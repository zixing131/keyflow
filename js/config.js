/** Central defaults and MIDI/keyboard constants for KeyFlow. */

export const APP_NAME = "KeyFlow";
export const CONFIG_VERSION = 1;

export const STORAGE_KEYS = {
    language: "keyflow.language",
    theme: "keyflow.theme",
    keyboardMapping: "keyflow.keyboardMapping",
    midiMapping: "keyflow.midiMapping",
    audio: "keyflow.audio",
    midi: "keyflow.midi",
    ui: "keyflow.ui",
};

export const IDB_NAME = "keyflow";
export const IDB_VERSION = 1;
export const IDB_STORES = {
    deviceProfiles: "deviceProfiles",
    recordings: "recordings",
    midiFiles: "midiFiles",
};

export const MIDI_NOTE_MIN = 0;
export const MIDI_NOTE_MAX = 127;
export const MIDI_CHANNEL_COUNT = 16;

export const PITCH_BEND_CENTER = 8192;
export const PITCH_BEND_MAX = 16383;
export const PITCH_BEND_RANGES = [1, 2, 12, 24];

export const POLYPHONY_OPTIONS = [32, 64, 128, 256];

export const ZOOM_OPTIONS = ["fit", "100", "125", "150", "200"];

export const VELOCITY_CURVES = ["linear", "soft", "hard", "fixed"];

export const DISPLAY_MODES = ["device", "extended", "full", "custom"];

/** A0–C8 display helper. Display-only — core MIDI still uses 0–127. */
export const FULL_PIANO_MIN = 21;
export const FULL_PIANO_MAX = 108;

export const LOCAL_PROFILE_ID = "local:display";
export const SOURCE_KEYBOARD = "keyboard";
export const SOURCE_POINTER = "pointer";
export const SOURCE_SIMULATOR = "simulator";
export const SOURCE_SCORE = "score";

/**
 * Named keyboard presets. Core logic never switches on 25/49/61/88;
 * these are only starting minNote/maxNote pairs. Same key count may
 * use a different range via Custom.
 */
export const KEYBOARD_PRESETS = [
    { id: "25-standard", keyCount: 25, minNote: 48, maxNote: 72 },
    { id: "32-standard", keyCount: 32, minNote: 36, maxNote: 67 },
    { id: "37-standard", keyCount: 37, minNote: 36, maxNote: 72 },
    { id: "49-standard", keyCount: 49, minNote: 36, maxNote: 84 },
    { id: "61-standard", keyCount: 61, minNote: 36, maxNote: 96 },
    { id: "73-standard", keyCount: 73, minNote: 28, maxNote: 100 },
    { id: "76-standard", keyCount: 76, minNote: 28, maxNote: 103 },
    { id: "88-standard", keyCount: 88, minNote: 21, maxNote: 108 },
    { id: "custom", keyCount: null, minNote: 36, maxNote: 96 },
];

export const DEFAULT_PRESET_ID = "61-standard";

export const TIMBRE_OPTIONS = ["piano", "epiano", "organ", "synth"];

export const KEY_LABEL_MODES = ["keys", "c", "all", "none"];

export const DEFAULT_AUDIO = {
    masterVolume: 0.9,
    timbre: "piano",
    attack: 0.004,
    decay: 1.15,
    sustain: 0.16,
    release: 0.36,
    reverb: 0.22,
    polyphony: 128,
};

/** Previous organ-like defaults — migrate untouched installs to the piano voice. */
export const LEGACY_AUDIO_DEFAULTS = {
    masterVolume: 0.72,
    attack: 0.006,
    decay: 0.16,
    sustain: 0.62,
    release: 0.32,
};

export const DEFAULT_MIDI = {
    inputId: "all",
    outputId: "",
    thru: false,
    sysex: false,
    channel: "omni",
    velocityCurve: "linear",
    fixedVelocity: 100,
    pitchBendRange: 2,
};

export const DEFAULT_UI = {
    presetId: DEFAULT_PRESET_ID,
    minNote: 36,
    maxNote: 96,
    transpose: 0,
    displayMode: "device",
    customDisplayMin: 36,
    customDisplayMax: 96,
    zoom: "fit",
    keyLabels: "keys",
    autoFollow: true,
    startPanel: "monitor",
    panel: "monitor",
    debugLogging: false,
    baseNote: 60,
    computerVelocity: 100,
};

export const DEFAULT_KEYBOARD_MAPPING = {
    KeyA: { type: "noteOffset", offset: 0 },
    KeyW: { type: "noteOffset", offset: 1 },
    KeyS: { type: "noteOffset", offset: 2 },
    KeyE: { type: "noteOffset", offset: 3 },
    KeyD: { type: "noteOffset", offset: 4 },
    KeyF: { type: "noteOffset", offset: 5 },
    KeyT: { type: "noteOffset", offset: 6 },
    KeyG: { type: "noteOffset", offset: 7 },
    KeyY: { type: "noteOffset", offset: 8 },
    KeyH: { type: "noteOffset", offset: 9 },
    KeyU: { type: "noteOffset", offset: 10 },
    KeyJ: { type: "noteOffset", offset: 11 },
    KeyK: { type: "noteOffset", offset: 12 },
    KeyO: { type: "noteOffset", offset: 13 },
    KeyL: { type: "noteOffset", offset: 14 },
    KeyP: { type: "noteOffset", offset: 15 },
    Semicolon: { type: "noteOffset", offset: 16 },
    Quote: { type: "noteOffset", offset: 17 },
    KeyZ: { type: "octaveDown" },
    KeyX: { type: "octaveUp" },
    Minus: { type: "semitoneDown" },
    Equal: { type: "semitoneUp" },
    BracketLeft: { type: "velocityDown" },
    BracketRight: { type: "velocityUp" },
    Space: { type: "sustain" },
    Escape: { type: "panic" },
};

export const MAPPING_ACTIONS = [
    "noteOffset",
    "sustain",
    "octaveUp",
    "octaveDown",
    "semitoneUp",
    "semitoneDown",
    "velocityUp",
    "velocityDown",
    "play",
    "pause",
    "stop",
    "loop",
    "previous",
    "next",
    "panic",
];

export const WHITE_KEY_WIDTH_PX = 28;

export const MONITOR_MAX_ROWS = 400;
export const UI_FLUSH_HZ = 60;

export function getPresetById(id) {
    return KEYBOARD_PRESETS.find((p) => p.id === id) || KEYBOARD_PRESETS[4];
}

export function keyCount(minNote, maxNote) {
    return maxNote - minNote + 1;
}
