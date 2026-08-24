import { parseMidiMessage } from "../js/midi/midi-parser.js";
import { midiNoteToName, noteNameToMidi, getNoteInfo, isBlackKey } from "../js/utils/notes.js";
import { buildKeyboardLayout, computeDisplayRange } from "../js/utils/keyboard-layout.js";
import { keyCount } from "../js/config.js";
import { EVENT_TYPES } from "../js/midi/midi-utils.js";
import { pointerLocalX } from "../js/utils/helpers.js";
import { pianoVelocityGain } from "../js/audio/voice-manager.js";
import { compileScore, TWINKLE, FUR_ELISE } from "../js/score/scores.js";

export function runKeyFlowTests(assert) {
    const parsed = parseMidiMessage([0x90, 0x3c, 0x64]);
    assert.equal(parsed.length, 1, "Note On parses one event");
    assert.equal(parsed[0].type, EVENT_TYPES.NOTE_ON, "90 3C 64 is Note On");
    assert.equal(parsed[0].channel, 0, "Channel 1 internally 0");
    assert.equal(parsed[0].note, 60, "Note is 60");
    assert.equal(parsed[0].velocity, 100, "Velocity 100");
    assert.equal(midiNoteToName(parsed[0].note), "C4", "MIDI 60 is C4");

    const zero = parseMidiMessage([0x90, 0x3c, 0x00])[0];
    assert.equal(zero.type, EVENT_TYPES.NOTE_OFF, "Note On velocity 0 is Note Off");
    assert.ok(zero.implicit, "Velocity 0 flagged implicit");

    const susOn = parseMidiMessage([0xb0, 0x40, 0x7f])[0];
    assert.equal(susOn.type, EVENT_TYPES.CONTROL_CHANGE, "Sustain is CC");
    assert.equal(susOn.controller, 64, "CC64");
    assert.equal(susOn.sustainOn, true, "64-127 is sustain ON");

    const susOff = parseMidiMessage([0xb0, 0x40, 0x00])[0];
    assert.equal(susOff.sustainOn, false, "0-63 is sustain OFF");

    const unknownCc = parseMidiMessage([0xb0, 0x14, 0x40])[0];
    assert.equal(unknownCc.type, EVENT_TYPES.CONTROL_CHANGE, "Unknown CC is kept");
    assert.equal(unknownCc.controller, 20, "CC20 preserved");

    const center = parseMidiMessage([0xe0, 0x00, 0x40])[0];
    assert.equal(center.type, EVENT_TYPES.PITCH_BEND, "E0 is pitch bend");
    assert.equal(center.rawValue, 8192, "E0 00 40 is center 8192");
    assert.equal(center.normalizedValue, 0, "Center normalized is 0");

    assert.equal(parseMidiMessage([0x90, 0x3c, 0x40])[0].channel, 0, "0x90 channel 1");
    assert.equal(parseMidiMessage([0x91, 0x3c, 0x40])[0].channel, 1, "0x91 channel 2");
    assert.equal(parseMidiMessage([0x9f, 0x3c, 0x40])[0].channel, 15, "0x9F channel 16");

    assert.equal(noteNameToMidi("C4"), 60, "C4 -> 60");
    assert.equal(noteNameToMidi("A0"), 21, "A0 -> 21");
    assert.equal(noteNameToMidi("C8"), 108, "C8 -> 108");
    assert.equal(getNoteInfo(61).name, "C#4", "61 is C#4");
    assert.equal(getNoteInfo(61).isBlack, true, "C# is black");
    assert.equal(isBlackKey(60), false, "C is white");

    const ranges = [
        [48, 72, 25],
        [41, 83, 43],
        [36, 96, 61],
        [24, 106, 83],
        [21, 108, 88],
        [48, 74, 27],
        [36, 102, 67],
    ];
    ranges.forEach(([min, max, count]) => {
        assert.equal(keyCount(min, max), count, `${min}-${max} has ${count} keys`);
        const layout = buildKeyboardLayout(min, max);
        assert.equal(layout.keyCount, count, `layout ${min}-${max} keyCount`);
        assert.equal(layout.keys.length, count, `layout creates ${count} key objects`);
    });

    const sharpStart = buildKeyboardLayout(42, 72);
    assert.ok(sharpStart.keys[0], "F#2 start has keys");
    assert.equal(sharpStart.minNote, 42, "minNote preserved");
    const firstBlack = sharpStart.keys.find((k) => k.note === 42);
    assert.ok(firstBlack && firstBlack.isBlack, "F#2 is a black key in layout");

    const display = computeDisplayRange({ minNote: 48, maxNote: 72 }, "extended");
    assert.equal(display.minNote, 36, "extended lowers by 12");
    assert.equal(display.maxNote, 84, "extended raises by 12");
    const full = computeDisplayRange({ minNote: 48, maxNote: 72 }, "full");
    assert.equal(full.minNote, 21, "full piano A0");
    assert.equal(full.maxNote, 108, "full piano C8");

    const wide = {
        clientWidth: 200,
        getBoundingClientRect: () => ({ left: 10, top: 0, width: 200, height: 40 }),
    };
    assert.equal(pointerLocalX(wide, 110, 20), 100, "pointerLocalX uses clientX when wide");
    const tall = {
        clientWidth: 800,
        getBoundingClientRect: () => ({ left: 0, top: 20, width: 40, height: 800 }),
    };
    assert.equal(pointerLocalX(tall, 10, 420), 400, "pointerLocalX uses clientY when rotated");

    const keyGain = pianoVelocityGain(100);
    const midiSoft = pianoVelocityGain(64);
    const midiHard = pianoVelocityGain(127);
    assert.ok(keyGain > 0.8 && keyGain < 1.01, "computer-key velocity 100 stays loud");
    assert.ok(midiSoft / keyGain > 0.85, "typical MIDI velocity is close to on-screen keys");
    assert.ok(midiHard / keyGain < 1.2, "full MIDI velocity is not much louder than keys");

    const twinkle = compileScore(TWINKLE);
    assert.equal(twinkle.events.find((e) => e.hand === "rh").note, 60, "Twinkle melody starts on C4");
    assert.ok(twinkle.events.every((e) => e.note >= 28 && e.note <= 96), "Twinkle stays in piano range");

    const elise = compileScore(FUR_ELISE);
    const eliseRh = elise.events.filter((e) => e.hand === "rh");
    assert.equal(eliseRh[0].note, 76, "Für Elise starts on E5");
    assert.equal(eliseRh[1].note, 75, "Für Elise second note is D#5");
}
