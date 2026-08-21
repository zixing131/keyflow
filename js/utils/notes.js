import { MIDI_NOTE_MAX, MIDI_NOTE_MIN } from "../config.js";
import { clampMidi } from "./helpers.js";

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const BLACK_PC = new Set([1, 3, 6, 8, 10]);

const PC_FROM_LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function isBlackKey(note) {
    const n = ((Number(note) % 12) + 12) % 12;
    return BLACK_PC.has(n);
}

export function isWhiteKey(note) {
    return !isBlackKey(note);
}

/** MIDI 60 = C4 */
export function midiNoteToName(note, { flats = false } = {}) {
    const midi = Math.round(Number(note));
    if (!Number.isFinite(midi)) return "";
    const pc = ((midi % 12) + 12) % 12;
    const octave = Math.floor(midi / 12) - 1;
    const names = flats ? FLAT_NAMES : SHARP_NAMES;
    return `${names[pc]}${octave}`;
}

export function noteNameToMidi(name) {
    const raw = String(name || "").trim().replace("♯", "#").replace("♭", "b");
    const match = raw.match(/^([A-Ga-g])([#b]?)(-?\d+)$/);
    if (!match) return null;
    const letter = match[1].toUpperCase();
    const accidental = match[2];
    const octave = Number(match[3]);
    let pc = PC_FROM_LETTER[letter];
    if (pc == null) return null;
    if (accidental === "#") pc += 1;
    if (accidental === "b") pc -= 1;
    const midi = (octave + 1) * 12 + pc;
    if (midi < MIDI_NOTE_MIN || midi > MIDI_NOTE_MAX) return null;
    return midi;
}

export function getNoteInfo(note) {
    const midi = clampMidi(note);
    const name = midiNoteToName(midi);
    const pitchClass = name.replace(/-?\d+$/, "");
    return {
        midi,
        name,
        pitchClass,
        octave: Math.floor(midi / 12) - 1,
        isBlack: isBlackKey(midi),
    };
}

export function midiToFreq(note) {
    return 440 * 2 ** ((note - 69) / 12);
}

export function formatNoteWithMidi(note) {
    const midi = clampMidi(note);
    return `${midiNoteToName(midi)} · MIDI ${midi}`;
}
