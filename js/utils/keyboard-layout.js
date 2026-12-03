import { clampMidi } from "./helpers.js";
import { isBlackKey } from "./notes.js";

/** Horizontal inset of each black key relative to the previous white key. */
const BLACK_INSET = {
    1: 0.67,
    3: 0.79,
    6: 0.64,
    8: 0.71,
    10: 0.81,
};

/**
 * Layout any MIDI range as a piano. White keys define the grid;
 * black keys overlay neighbors. Works for ranges that do not start on C,
 * including leading/trailing black keys (e.g. F#2–D6).
 */
export function buildKeyboardLayout(minNote, maxNote) {
    let min = clampMidi(minNote);
    let max = clampMidi(maxNote);
    if (max < min) {
        const tmp = min;
        min = max;
        max = tmp;
    }

    const whites = [];
    const blacks = [];
    for (let n = min; n <= max; n += 1) {
        if (isBlackKey(n)) blacks.push(n);
        else whites.push(n);
    }

    const leftPad = isBlackKey(min) ? 0.42 : 0;
    const rightPad = isBlackKey(max) ? 0.42 : 0;
    const whiteCount = Math.max(whites.length, 1);
    const units = whites.length ? whites.length + leftPad + rightPad : 1;
    const whiteIndex = new Map(whites.map((n, i) => [n, i]));
    const keys = [];

    if (whites.length === 0) {
        blacks.forEach((note, i) => {
            keys.push({
                note,
                isBlack: true,
                left: (i / blacks.length) * 100,
                width: (1 / blacks.length) * 100,
            });
        });
        return { minNote: min, maxNote: max, whiteCount: 0, keyCount: max - min + 1, keys };
    }

    whites.forEach((note, i) => {
        keys.push({
            note,
            isBlack: false,
            left: ((leftPad + i) / units) * 100,
            width: (1 / units) * 100,
        });
    });

    const blackWidth = 0.58;
    for (const note of blacks) {
        const prev = note - 1;
        const inset = BLACK_INSET[note % 12] ?? 0.7;
        const origin = whiteIndex.has(prev) ? leftPad + whiteIndex.get(prev) : 0;
        const left = origin + inset - blackWidth / 2;
        keys.push({
            note,
            isBlack: true,
            left: (left / units) * 100,
            width: (blackWidth / units) * 100,
        });
    }

    return {
        minNote: min,
        maxNote: max,
        whiteCount,
        keyCount: max - min + 1,
        keys,
    };
}

export function computeDisplayRange(physical, mode, custom) {
    const min = clampMidi(physical.minNote);
    const max = clampMidi(physical.maxNote);
    switch (mode) {
        case "extended":
            return { minNote: clampMidi(min - 12), maxNote: clampMidi(max + 12) };
        case "full":
            return { minNote: 21, maxNote: 108 };
        case "custom": {
            const cMin = clampMidi(custom?.minNote ?? min);
            const cMax = clampMidi(custom?.maxNote ?? max);
            return cMin <= cMax
                ? { minNote: cMin, maxNote: cMax }
                : { minNote: cMax, maxNote: cMin };
        }
        default:
            return { minNote: min, maxNote: max };
    }
}
