import { AudioEngine } from "../js/audio/audio-engine.js";
import { SOURCE_KEYBOARD, SOURCE_SCORE } from "../js/config.js";
import { MidiRouter } from "../js/midi/midi-router.js";
import { CC, EVENT_TYPES } from "../js/midi/midi-utils.js";
import { AppState } from "../js/state.js";

const SAMPLE_RATE = 22050;

function renderedPitch(data) {
    // Compare complete waveform periods after the hammer transient.
    const start = Math.round(SAMPLE_RATE * 0.12);
    const end = Math.round(SAMPLE_RATE * 0.32);
    const scores = new Float64Array(Math.ceil(SAMPLE_RATE / 55));
    let best = 0;
    for (let lag = Math.floor(SAMPLE_RATE / 1500); lag < scores.length; lag += 1) {
        let dot = 0;
        let energy = 0;
        let shiftedEnergy = 0;
        for (let i = start; i < end; i += 1) {
            const shifted = data[i + lag];
            dot += data[i] * shifted;
            energy += data[i] ** 2;
            shiftedEnergy += shifted ** 2;
        }
        scores[lag] = energy > 1e-6 && shiftedEnergy > 1e-6
            ? dot / Math.sqrt(energy * shiftedEnergy) : 0;
        best = Math.max(best, scores[lag]);
    }
    const period = scores.findIndex((score, i) => score > 0.95 * best
        && score > 0.6 && score >= scores[i - 1] && score >= scores[i + 1]);
    if (period <= 0) return null;
    const left = scores[period - 1];
    const center = scores[period];
    const right = scores[period + 1];
    const curvature = left - 2 * center + right;
    const offset = curvature ? (left - right) / (2 * curvature) : 0;
    return SAMPLE_RATE / (period + offset);
}

export async function runAudioTests(assert) {
    const cc = (audio, controller, value) => audio.controlChange({ channel: 0, controller, value });
    const sustainAudio = new AudioEngine(new AppState(), new OfflineAudioContext(2, 1, 48000));
    cc(sustainAudio, CC.SUSTAIN, 127);
    sustainAudio.noteOn({ channel: 0, note: 60, velocity: 90 });
    const voice = sustainAudio.voices.find(0, 60);
    cc(sustainAudio, CC.ALL_NOTES_OFF, 0);
    assert.ok(!voice.held && voice.sustained && !voice.releasing, "All Notes Off respects an engaged sustain pedal");
    cc(sustainAudio, CC.SUSTAIN, 0);
    assert.ok(voice.releasing, "Lifting sustain releases notes held by All Notes Off");
    sustainAudio.panic();

    const cases = [
        { sourceId: SOURCE_SCORE, channel: 0, note: 60, hand: "rh", expected: 261.626 },
        { sourceId: SOURCE_KEYBOARD, channel: 0, note: 60, expected: 523.251 },
        { sourceId: SOURCE_SCORE, channel: 1, note: 48, hand: "lh", expected: 130.813 },
    ];
    for (const { expected, ...event } of cases) {
        const ctx = new OfflineAudioContext(2, SAMPLE_RATE, SAMPLE_RATE);
        const appState = new AppState();
        appState.settings.ui.transpose = 12;
        appState.settings.midi.channel = 1;
        const audio = new AudioEngine(appState, ctx);
        new MidiRouter({ audio, appState }).ingest({ ...event, type: EVENT_TYPES.NOTE_ON, velocity: 96 });

        const rendered = await ctx.startRendering();
        const pitch = renderedPitch(rendered.getChannelData(0));
        assert.ok(pitch != null && Math.abs(pitch - expected) < 1,
            `Rendered ${event.hand ?? event.sourceId} pitch is ${pitch?.toFixed(2)} Hz (expected ${expected.toFixed(2)} Hz)`);
        audio.panic();
    }
}
