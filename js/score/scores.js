/**
 * Built-in piano scores.
 * Melodies use a compact DSL: each line is space-separated tokens,
 * "beats:degree1,degree2" or just "degree" with default beats per line.
 * "r" = rest. "*multiplier" or "/divisor" adjust beat count.
 * Degrees are scale degrees (0 = tonic, 1 = 2nd, ...), negative = below.
 * Suffix "#" / "b" for accidentals.
 */

import { MUTOPIA_SCORES } from "./mutopia-scores.js";

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const NATURAL_MINOR = [0, 2, 3, 5, 7, 8, 10];

function degreeToOffset(degree, scale) {
    const oct = Math.floor(degree / 7);
    const idx = ((degree % 7) + 7) % 7;
    return scale[idx] + 12 * oct;
}

function parseDegreeToken(token, scale) {
    let t = String(token).trim();
    let accidental = 0;
    if (t.endsWith("##")) { accidental = 2; t = t.slice(0, -2); }
    else if (t.endsWith("#")) { accidental = 1; t = t.slice(0, -1); }
    else if (t.endsWith("b")) { accidental = -1; t = t.slice(0, -1); }
    return degreeToOffset(Number(t), scale) + accidental;
}

function parseToken(text, defBeats, scale) {
    let beats = defBeats;
    let body = text;
    const star = text.indexOf("*");
    const slash = text.indexOf("/");
    if (slash === 0) { body = "r"; beats = defBeats / (Number(text.slice(1)) || 1); }
    else if (star === 0) { body = "r"; beats = defBeats * (Number(text.slice(1)) || 1); }
    else if (star > 0) { body = text.slice(0, star); beats = Number(text.slice(star + 1)) || defBeats; }
    else if (slash > 0) { body = text.slice(0, slash); beats = defBeats / (Number(text.slice(slash + 1)) || 1); }
    if (body === "r" || body === "R" || body === "-" || body === ".") return { rest: true, beats };
    const degrees = body.split(",").map((part) => parseDegreeToken(part, scale));
    return { degrees, beats };
}

function parseTrack(lines, defBeats, scale) {
    const events = [];
    let cursor = 0;
    for (const line of lines) {
        const tokens = String(line).trim().split(/\s+/);
        for (const raw of tokens) {
            if (!raw || raw === "|") continue;
            const m = raw.match(/^([\d.]+):(.*)$/);
            let beats = defBeats, rest = raw;
            if (m) { beats = Number(m[1]); rest = m[2]; }
            const parsed = parseToken(rest, beats, scale);
            if (parsed.rest) { cursor += parsed.beats; }
            else { events.push({ beat: cursor, duration: parsed.beats, degrees: parsed.degrees }); cursor += parsed.beats; }
        }
    }
    return events;
}

function clampPiano(note, lo, hi) {
    return Math.max(lo, Math.min(hi, Math.round(note)));
}

function metricAccent(beat, timeSig) {
    const p = ((beat % timeSig) + timeSig) % timeSig;
    if (p < 0.03) return 1.12;
    if (timeSig === 4 && Math.abs(p - 2) < 0.03) return 1.05;
    if (timeSig === 3 && Math.abs(p - 1) < 0.03) return 1.04;
    return 1;
}

function phraseShape(beat) {
    return 0.94 + 0.12 * Math.sin(((beat % 8) / 8) * Math.PI);
}

function shapedVelocity(base, beat, duration, timeSig, chordSize) {
    const chord = 1 - Math.min(0.18, (chordSize - 1) * 0.07);
    const hold = duration >= 2 ? 1.05 : duration <= 0.35 ? 0.94 : 1;
    const vel = Math.round(base * metricAccent(beat, timeSig) * phraseShape(beat) * chord * hold);
    return Math.max(36, Math.min(118, vel));
}

function applyLegatoCutoffs(events, rhFactor, lhFactor) {
    const byKey = new Map();
    for (const ev of events) {
        const factor = ev.hand === "lh" ? lhFactor : rhFactor;
        ev.offBeat = ev.beat + ev.duration * factor;
        const key = `${ev.hand}:${ev.note}`;
        const list = byKey.get(key) || [];
        list.push(ev);
        byKey.set(key, list);
    }
    for (const list of byKey.values()) {
        list.sort((a, b) => a.beat - b.beat);
        for (let i = 0; i < list.length - 1; i += 1) {
            // Leave a tiny gap before the next same-note strike.
            const next = list[i + 1].beat - 0.02;
            if (list[i].offBeat > next) list[i].offBeat = Math.max(list[i].beat + 0.06, next);
        }
    }
}

function markPedalChanges(events, timeSig) {
    // Syncopated pedal on harmony windows (half-bar), not every LH note.
    const window = Math.max(1, timeSig / 2);
    const roots = events
        .filter((e) => e.hand === "lh")
        .sort((a, b) => a.beat - b.beat || a.note - b.note);
    const changes = [0];
    let lastRoot = null;
    let lastWin = -1;
    for (const e of roots) {
        const win = Math.floor(e.beat / window + 1e-6);
        if (win === lastWin) continue;
        lastWin = win;
        const root = ((e.note % 12) + 12) % 12;
        const beat = win * window;
        if (lastRoot == null) { lastRoot = root; continue; }
        if (root !== lastRoot) {
            if (beat - changes[changes.length - 1] >= window * 0.9) changes.push(beat);
            lastRoot = root;
        }
    }
    return changes;
}

export function compileScore(def) {
    if (def.sourceUrl) return compileImportedScore(def);
    const scale = def.minor ? NATURAL_MINOR : MAJOR;
    const tonic = 60 + (def.key || 0);
    const rhBase = tonic + (def.rhOctave ?? 0) * 12;
    const lhBase = tonic + (def.lhOctave ?? 0) * 12;
    // Melody leads; accompaniment stays clearly quieter (about 55–60%).
    const rhVel = def.rhVelocity ?? 92;
    const lhVel = def.lhVelocity ?? 50;
    const timeSig = def.timeSig || 4;
    const events = [];

    const pushNotes = (track, base, vel0, hand, lo, hi) => {
        for (const e of track) {
            const chordSize = e.degrees.length;
            for (const deg of e.degrees) {
                const note = clampPiano(base + deg, lo, hi);
                // Chord tones quieter than the top/melody tone.
                const chordMul = hand === "lh"
                    ? (chordSize > 1 ? 0.82 : 1)
                    : (chordSize > 1 ? 0.9 : 1);
                events.push({
                    beat: e.beat,
                    duration: e.duration,
                    note,
                    velocity: shapedVelocity(vel0 * chordMul, e.beat, e.duration, timeSig, chordSize),
                    hand,
                });
            }
        }
    };

    pushNotes(parseTrack(def.rh, 1, scale), rhBase, rhVel, "rh", 48, 96);
    pushNotes(parseTrack(def.lh || [], 1, scale), lhBase, lhVel, "lh", 28, 72);
    // RH slightly overlapping (cantabile); LH shorter so pedal blends harmony.
    applyLegatoCutoffs(events, 1.12, 0.78);
    events.sort((a, b) => a.beat - b.beat || a.note - b.note);
    const beats = events.reduce((m, e) => Math.max(m, e.beat + e.duration), 0);
    const pedalBeats = markPedalChanges(events, timeSig);
    return { ...def, timeSig, events, beats, pedalBeats };
}

/* ----- 天空之城 — 久石让（按用户 C 调双手简谱：1=C 4/4 ♩=120） -----
 * 简谱：1=do→degree0；高音点 1̇→7；低音点 6̣→-2；#4→3#
 */
export const CASTLE_IN_THE_SKY = {
    id: "castle-in-the-sky", title: "天空之城", subtitle: "Carrying You", composer: "久石让",
    difficulty: 2, key: 0, minor: false, bpm: 120, timeSig: 4, pedal: true,
    rhVelocity: 94, lhVelocity: 48,
    rh: [
        // 6 7 | 1'. 7 1' 3' | 7 - - 3 | 6. 5 6 1' |
        ".5:5 .5:6  1.5:7 .5:6 1:7 9  3:6 1:2  1.5:5 .5:4 1:5 7",
        // 5 - - 3 | 4. 3 4 1' | 3 - - 1' | 7. #4 #4 7 | 7 - - 6 7 |
        "3:4 1:2  1.5:3 .5:2 1:3 7  3:2 1:7  1.5:6 .5:3# 1:3# 6  3:6 .5:5 .5:6",
        // 1'. 7 1' 3' | 7 - - 3 | 6. 5 6 1' | 5 - - 3 | 4 1' 7 7 1' |
        "1.5:7 .5:6 1:7 9  3:6 1:2  1.5:5 .5:4 1:5 7  3:4 1:2  1:3 .5:7 .5:6 .5:6 .5:7",
        // 2' 3' 1' 1' - | 1' 7 6 6 7 #5 | 6 - - 1' 2' | 3'. 2' 3' 5' | 2' - - 5 5 |
        "1:8 .5:9 .5:7 2:7  1:7 .5:6 .5:5 .5:5 1:6 1:4#  3:5 .5:7 .5:8  1.5:9 .5:8 1:9 11  3:8 .5:4 .5:4",
        // 1'. 7 1' 3' | 3' - - - | 6 7 1' 7 1' 2' | 1'. 5 5 - | 4 3 2 1' |
        "1.5:7 .5:6 1:7 9  4:9  .5:5 .5:6 .5:7 .5:6 1:7 8  1.5:7 .5:4 2:4  1:3 .5:2 .5:1 1:7",
        // 3' - - - | 6' - 5' - | 3' 2' 1' - 1' 1' | 2' 1' 2' 2' 5' | 3' - - 3' |
        "4:9  2:12 2:11  .5:9 .5:8 2:7 .5:7 .5:7  1:8 .5:7 .5:8 .5:8 .5:11  3:9 1:9",
        // 6' - 5' - | 3' 2' 1' - 1' 1' | 2' 1' 2' 2 7 | 6 - - 6 7 | 1'. 7 1' 3' |
        "2:12 2:11  .5:9 .5:8 2:7 .5:7 .5:7  1:8 .5:7 .5:8 .5:1 .5:6  3:5 .5:5 .5:6  1.5:7 .5:6 1:7 9",
        // 7 - - 3 | 6. 5 6 1' | 5 - - 3 | 4. 3 4 1' | 3 - - 1' |
        "3:6 1:2  1.5:5 .5:4 1:5 7  3:4 1:2  1.5:3 .5:2 1:3 7  3:2 1:7",
        // 7. #4 #4 7 | 7 - - 6 7 | 1'. 7 1' 3' | 7 - - 3 | 6. 5 6 1' |
        "1.5:6 .5:3# 1:3# 6  3:6 .5:5 .5:6  1.5:7 .5:6 1:7 9  3:6 1:2  1.5:5 .5:4 1:5 7",
        // 5 - - 3 | 4 1' 7 7 1' | 2' 3' 1' 1' - | 1' 7 6 6 7 #5 | 6 - - - ||
        "3:4 1:2  1:3 .5:7 .5:6 .5:6 .5:7  1:8 .5:9 .5:7 2:7  1:7 .5:6 .5:5 .5:5 1:6 1:4#  4:5",
    ],
    lh: [
        // 0 | 6̣ - - - | 3̣ - - - | 4̣ - - - |
        "1:r  4:-2  4:-5  4:-4",
        // 1̣ | 2̣ | 1̣ | 7̣̣ | 3̣ |
        "4:-7  4:-6  4:-7  4:-8  4:-5",
        // 6̣ | 3̣ | 4̣ | 1̣ | 2̣ |
        "4:-2  4:-5  4:-4  4:-7  4:-6",
        // 5̣̣ | 3̣ | 6̣ | 1̣ | 7̣̣ |
        "4:-10  4:-5  4:-2  4:-7  4:-8",
        // 6̣ | 3̣ | 4̣ - 5̣ - | 1̣ | 2̣ |
        "4:-2  4:-5  2:-4 2:-3  4:-7  4:-6",
        // 3̣ 7̣ 3 6 7 | 6̣ - 5̣ - | 4̣ | 5̣ | 1̣ - 7̣̣ - |
        "1:-5 .5:-1 .5:2 .5:5 .5:6  2:-2 2:-3  4:-4  4:-3  2:-7 2:-8",
        // 6̣ - 5̣ - | 4̣ | 5̣ | 6̣ | 6̣ |
        "2:-2 2:-3  4:-4  4:-3  4:-2  4:-2",
        // 3̣ | 4̣ | 1̣ | 2̣ | 1̣ |
        "4:-5  4:-4  4:-7  4:-6  4:-7",
        // 7̣̣ | 3̣ | 6̣ | 3̣ | 4̣ |
        "4:-8  4:-5  4:-2  4:-5  4:-4",
        // 1̣ | 2̣ | 6̣ | 2̣ | 6̣ ||
        "4:-7  4:-6  4:-2  4:-6  4:-2",
    ],
};

/* ----- 致爱丽丝 Für Elise — 贝多芬 ----- */
export const FUR_ELISE = {
    id: "fur-elise", title: "致爱丽丝", subtitle: "Für Elise", composer: "贝多芬",
    difficulty: 3, key: -3, minor: true, bpm: 72, timeSig: 3, rhOctave: 1, lhOctave: 0,
    rh: [
        ".5:4 4b 4 4b 4 1 .5:3 1:2 .5:0 2.5:0",
        ".5:-3 1:0 .5:2 2:4 .5:0 1:2 .5:4 2:2",
        ".5:4 4b 4 4b 4 1 .5:3 1:2 .5:0 2.5:0",
        ".5:-3 1:0 .5:2 2:4 .5:2 1:4 .5:6# 2:4",
    ],
    lh: [
        "1.5:0 .5:-3 1:0",
        "1:-7 .5:-3 1:0 .5:-3 1:-7*2",
        "1.5:0 .5:-3 1:0",
        "1:-7 .5:-3 1:0 .5:-3 1:-10*2",
    ],
};

/* ----- 卡农 Canon in D (C简化版) — 帕赫贝尔 ----- */
export const CANON = {
    id: "canon", title: "卡农", subtitle: "Canon in D (C大调简化版)", composer: "帕赫贝尔",
    difficulty: 3, key: 0, minor: false, bpm: 84,
    rh: [
        "1:7,12 9,14 6,11 7,12 4,9 2,7 4,9 0,4",
        "1:11 12 14 11 9 7 9 11",
        "1:7 6 7 4 2 4 2 -1",
        "1:0 4 7 4 2 4 -1 0",
    ],
    lh: [
        "2:-14 -10 -12 -9",
        "2:-14 -10 -12 -9",
        "2:-14 -10 -12 -9",
        "2:-14 -10 -12 -9",
    ],
};

/* ----- 小星星 Twinkle Twinkle Little Star ----- */
export const TWINKLE = {
    id: "twinkle", title: "小星星", subtitle: "Twinkle Twinkle Little Star", composer: "法国民谣",
    difficulty: 1, key: 0, minor: false, bpm: 100,
    rh: [
        "1:0 0 4 4 5 5 4*2",
        "1:3 3 2 2 1 1 0*2",
        "1:4 4 3 3 2 2 1*2",
        "1:4 4 3 3 2 2 1*2",
        "1:0 0 4 4 5 5 4*2",
        "1:3 3 2 2 1 1 0*2",
    ],
    lh: ["1:-14*4 -9*4", "1:-12*4 -14*4", "1:-9*4 -12*4", "1:-9*4 -12*4", "1:-14*4 -9*4", "1:-12*4 -14*4"],
};

/* ----- 欢乐颂 Ode to Joy — 贝多芬 ----- */
export const ODE_TO_JOY = {
    id: "ode-to-joy", title: "欢乐颂", subtitle: "Ode to Joy", composer: "贝多芬",
    difficulty: 1, key: 0, minor: false, bpm: 108,
    rh: [
        "1:2 2 3 4 4 3 2 1 0 0 1 2 1.5:2 .5:1 2:1",
        "1:2 2 3 4 4 3 2 1 0 0 1 2 1.5:1 .5:0 2:0",
        "1:1 1 2 0 1 .5:2 1:3 .5:2 1:1 0 1 2",
        "1.5:1 .5:0 2:1 1:1 2 1 0 1 .5:2 1:3 .5:2 1:1 0 1",
        "1.5:0 .5:-3 2:0",
    ],
    lh: ["1:-14*4 -9*4 -14*4", "1:-14*4 -9*4 -14*4", "1:-9*4 -14*4 -9*2 -12*2", "1:-9*2 -12*2 -14*4", "1:-14*4"],
};

/* ----- 茉莉花 Jasmine Flower — 江苏民歌 ----- */
export const JASMINE = {
    id: "jasmine", title: "茉莉花", subtitle: "Jasmine Flower", composer: "江苏民歌",
    difficulty: 2, key: 0, minor: false, bpm: 84,
    rh: [
        ".5:7 1:9 .5:11 1:12 1.5:11 .5:9 1:11*2",
        "1:9*2 9 .5:11 1:9 2:7 1:4*2",
        "1:4*2 4 .5:7 1:9 2:7 1:4*2",
        ".5:4 1:7 .5:9 1:7 .5:4 1:2 2:0 1:0*2",
    ],
    lh: ["1:-14*2 -7*2", "1:-12*2 -9*2", "1:-10*2 -12*2", "1:-14*4"],
};

/* ----- 生日快乐 Happy Birthday ----- */
export const HAPPY_BIRTHDAY = {
    id: "happy-birthday", title: "生日快乐", subtitle: "Happy Birthday", composer: "传统民谣",
    difficulty: 1, key: 0, minor: false, bpm: 120,
    rh: [
        ".75:0 .25:0 1:1 0 3 2*2",
        ".75:0 .25:0 1:1 0 4 3*2",
        ".75:0 .25:0 1:7 5 3 2 1",
        ".75:6b .25:6b 1:5 3 4 3*2",
    ],
    lh: ["1:-14*3", "1:-9*3", "1:-12*3", "1:-14*3"],
};

export const MINUET = MUTOPIA_SCORES.find((score) => score.id === "minuet");

export const BUILTIN_SCORES = [
    CASTLE_IN_THE_SKY, FUR_ELISE, CANON, TWINKLE,
    ODE_TO_JOY, JASMINE, HAPPY_BIRTHDAY, MINUET,
    ...MUTOPIA_SCORES.filter((score) => score !== MINUET),
];

function compileImportedScore({ rh, lh, ...score }) {
    const events = [];
    for (const [hand, notes] of Object.entries({ rh, lh })) {
        for (const [beat, offBeat, note, velocity] of notes) {
            events.push({ beat, offBeat, duration: offBeat - beat, note, velocity, hand });
        }
    }
    events.sort((a, b) => a.beat - b.beat || a.note - b.note);
    return { ...score, events, pedalEvents: score.pedalEvents ?? [] };
}

const cache = new Map();

export function getBuiltinScores() {
    if (!cache.size) {
        for (const def of BUILTIN_SCORES) cache.set(def.id, compileScore(def));
    }
    return [...cache.values()];
}

export function getScoreById(id) {
    getBuiltinScores();
    return cache.get(id) || null;
}