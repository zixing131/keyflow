import { parseMidiMessage } from "../js/midi/midi-parser.js";
import { midiNoteToName, noteNameToMidi, getNoteInfo, isBlackKey } from "../js/utils/notes.js";
import { buildKeyboardLayout, computeDisplayRange } from "../js/utils/keyboard-layout.js";
import { keyCount } from "../js/config.js";
import { EVENT_TYPES } from "../js/midi/midi-utils.js";
import { applyVelocityCurve, pointerLocalX } from "../js/utils/helpers.js";
import { pianoVelocityGain, VoiceManager } from "../js/audio/voice-manager.js";
import { compileScore, FUR_ELISE, getBuiltinScores, getScoreById, TWINKLE } from "../js/score/scores.js";

import { MidiOutput } from "../js/midi/midi-output.js";
import { MidiRouter } from "../js/midi/midi-router.js";
import { MODE_FOLLOW, MODE_TEACH, ScorePlayer } from "../js/score/score-player.js";
import { eventBus } from "../js/utils/events.js";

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
    assert.equal(pointerLocalX(wide, 110), 100, "pointerLocalX uses clientX when wide");
    const tall = {
        clientWidth: 40,
        getBoundingClientRect: () => ({ left: 5, top: 20, width: 40, height: 800 }),
    };
    assert.equal(pointerLocalX(tall, 25), 20, "Tall portrait keyboard still pans along X");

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

    assert.equal(twinkle.events.filter((e) => e.hand === "rh").slice(0, 7).map((e) => e.note).join(","),
        "60,60,67,67,69,69,67", "Twinkle's first phrase at concert pitch");

    const catalog = getBuiltinScores();
    const imported = catalog.filter((score) => score.sourceUrl);
    assert.ok(imported.length >= 38, "Catalog includes at least 38 sourced editions");
    assert.equal(new Set(catalog.map((score) => score.id)).size, catalog.length, "Every score has a unique id");
    assert.equal(new Set(imported.map((score) => score.sourceUrl)).size, imported.length, "Each edition has a unique source");
    assert.ok(imported.every((score) => score.events.some((e) => e.hand === "rh")
        && score.events.some((e) => e.hand === "lh")), "Imported scores retain both staffs");
    assert.ok(imported.every((score) => score.events.every((e, i) => e.beat >= 0
        && e.offBeat > e.beat && e.offBeat <= score.beats
        && Number.isInteger(e.note) && e.note >= 21 && e.note <= 108
        && Number.isInteger(e.velocity) && e.velocity >= 1 && e.velocity <= 127
        && (i === 0 || e.beat >= score.events[i - 1].beat))), "Imported MIDI note and timing data is playable");
    const minuet = getScoreById("minuet");
    assert.equal(minuet.events.filter((e) => e.hand === "rh").slice(0, 6).map((e) => e.note).join(","),
        "74,67,69,71,72,74", "Petzold's Minuet uses the original G major opening");

    testProofreadScores(assert);
    testNoteRouting(assert);
    testVoiceReuse(assert);
    testScoreTransport(assert);
    testBugfixRegressions(assert);
}

function testProofreadScores(assert) {
    const notes = (score, hand) => score.events.filter((event) => event.hand === hand);
    const pitches = (events) => events.map((event) => event.note).join(",");
    const endsAt = (events) => Math.max(...events.map((event) => event.beat + event.duration));

    const castle = getScoreById("castle-in-the-sky");
    assert.equal(castle.beats, 193, "Castle has a one-beat pickup and 48 full measures");
    assert.equal(endsAt(notes(castle, "rh")), endsAt(notes(castle, "lh")), "Castle's corrected hand timelines end together");

    const elise = getScoreById("fur-elise");
    assert.equal(notes(elise, "rh").length, 517, "Für Elise includes the full right staff");
    assert.equal(notes(elise, "lh").length, 388, "Für Elise includes the full left staff");
    assert.equal(pitches(notes(elise, "rh").slice(0, 9)), "76,75,76,75,76,71,74,72,69",
        "Für Elise has the correct opening motif");
    assert.equal(notes(elise, "rh").slice(0, 5).map((event) => event.duration).join(","),
        "0.25,0.25,0.25,0.25,0.25", "Für Elise starts with equal sixteenth notes");

    const canon = getScoreById("canon");
    assert.equal(pitches(notes(canon, "lh").slice(0, 8)), "48,43,45,40,41,36,41,43",
        "Canon uses the original ground bass transposed to C");
    assert.equal(notes(canon, "rh")[0].beat, 8, "Canon starts with two bass-only measures");
    assert.equal(pitches(notes(canon, "rh").slice(0, 8)), "76,74,72,71,69,67,69,71",
        "Canon's descending melody is transposed to C");

    const ode = getScoreById("ode-to-joy");
    assert.equal(ode.beats, 64, "Ode to Joy completes the 16-measure theme");
    assert.equal(pitches(notes(ode, "rh").slice(0, 15)), "64,64,65,67,67,65,64,62,60,60,62,64,64,62,62",
        "Ode to Joy's first phrase matches the soprano part");
    assert.equal(notes(ode, "rh").slice(12, 15).map((event) => event.duration).join(","),
        "1.5,0.5,2", "Ode to Joy keeps the dotted cadence");

    const jasmine = getScoreById("jasmine");
    assert.equal(jasmine.beats, 56, "Jasmine Flower keeps all 14 measures");
    assert.equal(pitches(notes(jasmine, "rh").slice(0, 11)), "64,64,67,69,72,72,69,67,67,69,67",
        "Jasmine Flower matches the Jiangsu melody");

    const birthday = getScoreById("happy-birthday");
    assert.equal(birthday.beats, 25, "Happy Birthday has a pickup and eight bars of 3/4");
    assert.equal(pitches(notes(birthday, "rh")), "67,67,69,67,72,71,67,67,69,67,74,72,67,67,79,76,72,71,69,77,77,76,72,74,72",
        "Happy Birthday keeps the familiar melody in C major");

    let rejected = false;
    try {
        compileScore({ id: "broken-score", timeSig: 4, rh: ["0 1 2"], lh: ["4:0"] });
    } catch (error) {
        rejected = error instanceof RangeError;
    }
    assert.ok(rejected, "Manual score parser rejects an incomplete measure");
}

function testNoteRouting(assert) {
    const heard = [];
    const disconnected = [];
    const settings = { ui: { transpose: 0 }, midi: { channel: "omni", velocityCurve: "linear" } };
    const audio = { handle: (event) => heard.push(event), releaseSource: (id) => disconnected.push(id) };
    let profile = { transpose: 0 };
    const router = new MidiRouter({ audio, appState: { settings }, getDeviceProfile: () => profile });
    const note = (type, sourceId, channel, inputId) => router.ingest({
        type, sourceId, channel, inputId, note: 60, velocity: 100,
    });
    const { NOTE_ON, NOTE_OFF } = EVENT_TYPES;

    note(NOTE_ON, "keyboard", 0, "KeyA");
    settings.ui.transpose = 12;
    settings.midi.channel = 1;
    note(NOTE_OFF, "keyboard", 0, "KeyA");
    assert.equal(heard.at(-1).note, 60, "Held input routes its Note Off to the original sounding pitch");
    assert.equal(heard.at(-1).noteId, heard[0].noteId, "Note Off retains the identity of its Note On");

    note(NOTE_ON, "score", 0, 0);
    note(NOTE_ON, "pointer", 0, 1);
    note(NOTE_ON, "midi:input", 0);
    assert.equal(heard.at(-2).note, 60, "Score pitch stays written under input transpose and channel filter");
    assert.equal(heard.at(-1).note, 72, "Local pointer stays playable under the external channel filter");
    assert.ok(heard.every((e) => e.sourceId !== "midi:input"), "Channel filter still applies to MIDI input");

    profile = { transpose: 5 };
    note(NOTE_ON, "midi:input", 1);
    assert.equal(heard.at(-1).note, 65, "The next MIDI note uses the current device profile");
    const id = heard.at(-1).noteId;
    profile = { transpose: 2 };
    router.releaseSource("midi:input");
    assert.equal(heard.at(-1).note, 65, "Device disconnect releases the pitch that was actually sounding");
    assert.equal(heard.at(-1).noteId, id, "Device disconnect releases the matching voice identity");
    assert.equal(disconnected.join(","), "midi:input", "Device disconnect resets only its own audio source");
}

function testVoiceReuse(assert) {
    const voices = new VoiceManager({}, null, 8);
    const first = voices.allocate(0, 60);
    Object.assign(first, { channel: 0, note: 60, active: true });
    voices.register(first);
    first.forceStop();

    const second = voices.allocate(0, 62);
    Object.assign(second, { channel: 0, note: 62, active: true });
    voices.register(second);
    assert.equal(second, first, "An idle voice can be reused for a different pitch");
    assert.equal(voices.find(0, 60), null, "A stopped voice is no longer indexed under its old pitch");
    assert.equal(voices.find(0, 62), second, "Reused voice is indexed under its new pitch");
    voices.panic();
}

function testScoreTransport(assert) {
    const originalRequest = globalThis.requestAnimationFrame;
    const originalCancel = globalThis.cancelAnimationFrame;
    let frame;
    globalThis.requestAnimationFrame = (callback) => { frame = callback; return 1; };
    globalThis.cancelAnimationFrame = () => { frame = null; };

    const audio = { ctx: { currentTime: 0 } };
    const events = [];
    const router = { ingest: (event) => events.push(event) };
    const player = new ScorePlayer({ audio, router });
    let progress;
    const unsubscribe = eventBus.on("score:progress", (event) => { progress = event; });
    const score = {
        id: "fixture",
        bpm: 120,
        beats: 4,
        pedal: false,
        events: [
            { beat: 0, duration: 0.5, note: 60, hand: "rh" },
            { beat: 1, duration: 0.5, note: 62, hand: "rh" },
            { beat: 2, duration: 0.5, note: 64, hand: "rh" },
        ],
    };
    const advanceTime = (time) => { audio.ctx.currentTime = time; frame(); };
    const played = () => events.filter((e) => e.type === EVENT_TYPES.NOTE_ON).map((e) => e.note).join(",");

    try {
        player.load(score);
        player.play(MODE_FOLLOW);
        advanceTime(0.02);
        advanceTime(0.60);
        assert.equal(played(), "60,62", "Follow mode schedules the opening notes at score pitch");
        player.pause();
        const position = progress.beat;
        audio.ctx.currentTime = 3;
        player.play(MODE_FOLLOW);
        assert.equal(progress.beat, position, "Resuming preserves the paused beat");
        advanceTime(3.48);
        assert.equal(played(), "60,62,62,64", "Resume sustains the current note and proceeds to the next beat");
        player.load({ ...score, id: "next" });
        assert.equal(progress.progress, 0, "Changing scores resets displayed progress");

        player.play(MODE_TEACH);
        eventBus.emit("midi:performance", { type: EVENT_TYPES.NOTE_ON, sourceId: "keyboard",
            note: 72, originalNote: 60, velocity: 80 });
        assert.equal(progress.progress, 0, "Teaching does not accept the original key if its routed pitch is wrong");
        eventBus.emit("midi:performance", { type: EVENT_TYPES.NOTE_ON, sourceId: "keyboard",
            note: 60, originalNote: 48, velocity: 80 });
        const step = progress.progress;
        assert.ok(step > 0, "Teaching accepts the matching sounding pitch");
        player.pause();
        player.play(MODE_TEACH);
        assert.equal(progress.progress, step, "Teaching resumes at the same step");

        player.load({
            ...score,
            events: [
                { beat: 0, duration: 1, note: 48, hand: "lh" },
                { beat: 1, duration: 2, note: 50, hand: "lh" },
                { beat: 2, duration: 1, note: 60, hand: "rh" },
            ],
        });
        events.length = 0;
        player.play(MODE_TEACH);
        eventBus.emit("midi:performance", { type: EVENT_TYPES.NOTE_ON, sourceId: "keyboard", note: 60, velocity: 80 });
        assert.equal(played(), "50", "Teaching resumes only the notes still sounding after a left-hand introduction");
    } finally {
        player.destroy();
        unsubscribe();
        globalThis.requestAnimationFrame = originalRequest;
        globalThis.cancelAnimationFrame = originalCancel;
    }
}

function testBugfixRegressions(assert) {
    // 1. Soft velocity curve never collapses low Note On velocity to 0.
    assert.ok(applyVelocityCurve(1, "soft") >= 1, "Soft velocity curve keeps velocity 1 >= 1");
    assert.ok(applyVelocityCurve(2, "soft") >= 1, "Soft velocity curve keeps velocity 2 >= 1");

    // 2. Trailing black keys (D#, A#) fit within 100% layout width.
    const trailingBlack = buildKeyboardLayout(60, 70); // C4..A#4
    assert.ok(trailingBlack.keys.every((k) => k.left >= 0 && k.left + k.width <= 100.01),
        "Trailing black key stays inside 100% piano width");

    // 3. Inverted custom display range normalizes ascending.
    const inverted = computeDisplayRange({ minNote: 36, maxNote: 96 }, "custom", { minNote: 84, maxNote: 48 });
    assert.equal(inverted.minNote, 48, "Inverted custom display range normalizes minNote");
    assert.equal(inverted.maxNote, 84, "Inverted custom display range normalizes maxNote");

    // 4. MIDI Thru loop detection catches matching physical device names across distinct port IDs.
    const out = new MidiOutput();
    out.setOutput({ id: "out-port-2", name: "Keystation 61", manufacturer: "M-Audio" });
    assert.ok(out.wouldLoop("in-port-1", { name: "Keystation 61", manufacturer: "M-Audio" }),
        "MidiOutput.wouldLoop detects same device across separate input/output port IDs");
    assert.ok(!out.wouldLoop("in-port-3", { name: "Launchkey Mini", manufacturer: "Novation" }),
        "MidiOutput.wouldLoop allows forwarding to a different device");

    // 5. MIDI input falls back to toolbar transpose when profile has no explicit transpose override.
    const heard = [];
    const settings = { ui: { transpose: 3 }, midi: { channel: "omni", velocityCurve: "linear" } };
    const router = new MidiRouter({
        audio: { handle: (e) => heard.push(e) },
        appState: { settings },
        getDeviceProfile: () => ({ transpose: null }),
    });
    router.ingest({ type: EVENT_TYPES.NOTE_ON, sourceId: "midi:dev1", channel: 0, note: 60, velocity: 90 });
    assert.equal(heard.at(-1).note, 63, "MIDI input without explicit profile transpose follows toolbar transpose");

    // 6. ScorePlayer follow guides, speed, seek, hand mute, and teach wrong-key feedback.
    const originalRequest = globalThis.requestAnimationFrame;
    const originalCancel = globalThis.cancelAnimationFrame;
    let frame;
    globalThis.requestAnimationFrame = (cb) => { frame = cb; return 1; };
    globalThis.cancelAnimationFrame = () => { frame = null; };
    const audio = { ctx: { currentTime: 0 } };
    const events = [];
    const guides = [];
    const wrongs = [];
    const unsubGuide = eventBus.on("score:guide", (g) => guides.push(g));
    const unsubWrong = eventBus.on("score:wrong", (w) => wrongs.push(w));
    const player = new ScorePlayer({ audio, router: { ingest: (e) => events.push(e) } });
    const score = {
        id: "fx",
        bpm: 120,
        beats: 4,
        pedal: false,
        events: [
            { beat: 0, duration: 0.5, note: 60, hand: "rh" },
            { beat: 0, duration: 0.5, note: 48, hand: "lh" },
            { beat: 2, duration: 0.5, note: 64, hand: "rh" },
        ],
    };
    try {
        player.load(score);
        player.play(MODE_FOLLOW);
        audio.ctx.currentTime = 0.02;
        frame();
        assert.ok(guides.some((g) => g.note === 60 && g.on), "Follow mode emits visual guide for RH notes");

        player.stop();
        events.length = 0;
        player.setHands({ rh: false, lh: true });
        player.play(MODE_FOLLOW);
        audio.ctx.currentTime = 0.04;
        frame();
        const playedNotes = events.filter((e) => e.type === EVENT_TYPES.NOTE_ON).map((e) => e.note);
        assert.equal(playedNotes.join(","), "48", "Muting RH plays only LH notes");

        player.stop();
        player.setHands({ rh: true, lh: true });
        player.seek(0.5);
        assert.equal(player.pausedBeat, 2, "Seek updates paused beat position");

        player.play(MODE_TEACH);
        eventBus.emit("midi:performance", { type: EVENT_TYPES.NOTE_ON, sourceId: "keyboard", note: 61, velocity: 80 });
        assert.equal(wrongs.length, 1, "Teach mode emits score:wrong on incorrect key");
        assert.equal(player.stats.misses, 1, "Teach mode counts misses");

        player.stop();
        player.setMode(MODE_TEACH);
        player.seek(0.5);
        guides.length = 0;
        player.play(MODE_TEACH);
        assert.ok(guides.some((g) => g.note === 64 && g.on), "Seeking after setMode(teach) starts at the sought teach step");

        player.setLoop(true);
        events.length = 0;
        guides.length = 0;
        eventBus.emit("midi:performance", { type: EVENT_TYPES.NOTE_ON, sourceId: "keyboard", note: 64, velocity: 80 });
        assert.ok(guides.some((g) => g.note === 60 && g.on), "Teach loop wraps smoothly back to the first step");
        assert.ok(!events.some((e) => e.controller === 120), "Teach loop does not silence final accompaniment chord");

        // Switching score in teach mode clears stale teach steps before seek().
        player.setLoop(false);
        player.load({
            id: "song-b",
            bpm: 120,
            beats: 4,
            pedal: false,
            events: [
                { beat: 0, duration: 1, note: 72, hand: "rh" },
                { beat: 2, duration: 1, note: 74, hand: "rh" },
            ],
        });
        guides.length = 0;
        player.seek(0.5);
        player.play(MODE_TEACH);
        assert.ok(guides.some((g) => g.note === 74 && g.on), "Teach seek after switching scores uses the new score's notes");

        // Seeking into a score with many pedalEvents emits only the final pedal state once.
        player.load({
            id: "pedal-test",
            bpm: 120,
            beats: 10,
            pedalEvents: [[0, 127], [1, 0], [2, 127], [3, 0], [4, 127]],
            events: [{ beat: 0, duration: 1, note: 60, hand: "rh" }, { beat: 6, duration: 1, note: 64, hand: "rh" }],
        });
        player.setMode(MODE_FOLLOW);
        events.length = 0;
        player.seek(0.5);
        player.play(MODE_FOLLOW);
        const cc64 = events.filter((e) => e.type === EVENT_TYPES.CONTROL_CHANGE && e.controller === 64);
        assert.equal(cc64.length, 2, "Seeking past many pedal events sends only one RH/LH CC64 update");
        assert.equal(cc64[0].value, 127, "Seek applies the latest pedal state at the target beat");

        // System Common clears running status per MIDI 1.0 spec.
        const sysCommon = parseMidiMessage([0x90, 0x3c, 0x64, 0xf2, 0x00, 0x00, 0x3e, 0x64]);
        assert.equal(sysCommon.length, 2, "System Common clears running status instead of parsing stray bytes as Note On");
    } finally {
        player.destroy();
        unsubGuide();
        unsubWrong();
        globalThis.requestAnimationFrame = originalRequest;
        globalThis.cancelAnimationFrame = originalCancel;
    }
}
