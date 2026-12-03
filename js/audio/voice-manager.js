import { midiToFreq } from "../utils/notes.js";
import { logger } from "../utils/logger.js";

const noteKey = (channel, note, noteId) => `${channel}:${note}:${noteId ?? ""}`;
const nyquistCap = (ctx) => Math.min(15000, Math.max(2000, (ctx?.sampleRate || 44100) * 0.45));

const wavesByContext = new WeakMap();
let hammerBuffer = null;
let hammerBufferRate = 0;

/** Piano dynamics: mid velocities stay close so on-screen keys (vel 100) and MIDI feel equally loud. */
export function pianoVelocityGain(velocity) {
    const vel = Math.max(1, velocity) / 127;
    return 0.42 + 0.58 * vel ** 0.62;
}

function pianoDecaySeconds(note, decaySetting) {
    const t = Math.max(0, Math.min(1, (note - 21) / 87));
    const natural = 4.4 * (1 - t) ** 1.35 + 0.62;
    return natural * (0.55 + Math.max(0.04, decaySetting) * 0.55);
}

/** Deterministic pseudo-random per note so repeated strikes sound identical. */
function noteRand(note, salt = 0) {
    const x = Math.sin(note * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
}

function getHammerBuffer(ctx) {
    if (hammerBuffer && hammerBufferRate === ctx.sampleRate) return hammerBuffer;
    const length = Math.max(64, Math.floor(ctx.sampleRate * 0.045));
    hammerBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    hammerBufferRate = ctx.sampleRate;
    const data = hammerBuffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 1.6;
    }
    return hammerBuffer;
}

/**
 * Piano harmonic spectrum.
 * - Strong fundamental with fast-rolling upper partials (low notes richer,
 *   high notes purer; harder strikes brighter).
 * - A mild formant lift around 800–2800 Hz reproduces the soundboard
 *   resonance that makes a piano sound "woody" rather than synthetic.
 */
function getPianoWave(ctx, note, velN) {
    const noteBucket = Math.round(note / 3);
    const velBucket = Math.round(velN * 6);
    const key = `${noteBucket}:${velBucket}`;
    let waves = wavesByContext.get(ctx);
    if (!waves) {
        waves = new Map();
        wavesByContext.set(ctx, waves);
    }
    const cached = waves.get(key);
    if (cached) return cached;

    const partials = 32;
    const real = new Float32Array(partials);
    const imag = new Float32Array(partials);
    const f0 = midiToFreq(note);
    const rangeT = Math.max(0, Math.min(1, (note - 21) / 87));
    const slope = 1.22 + rangeT * 0.95 + (1 - velN) * 0.4;

    for (let n = 1; n < partials; n += 1) {
        const freq = f0 * n;
        if (freq > 12000) break;
        let amp = 1 / n ** slope;
        if (n === 1) amp *= 1.42;
        if (n === 2) amp *= 0.86;
        if (n === 3) amp *= 0.7;
        if (n === 4) amp *= 0.55;
        if (freq > 700 && freq < 2400) amp *= 1.16;
        if (freq > 5000) amp *= 0.55;
        if (freq > 8000) amp *= 0.32;
        imag[n] = amp;
    }

    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    waves.set(key, wave);
    return wave;
}

function getTimbreWave(ctx, timbre, note, velN) {
    if (timbre === "piano" || !timbre) return getPianoWave(ctx, note, velN);
    let waves = wavesByContext.get(ctx);
    if (!waves) {
        waves = new Map();
        wavesByContext.set(ctx, waves);
    }
    const key = `${timbre}:${Math.round(note / 6)}`;
    const cached = waves.get(key);
    if (cached) return cached;

    const partials = 24;
    const real = new Float32Array(partials);
    const imag = new Float32Array(partials);
    const f0 = midiToFreq(note);

    if (timbre === "epiano") {
        const weights = [0, 1.0, 0.36, 0.14, 0.08, 0.04, 0.03, 0.07, 0.025];
        for (let n = 1; n < weights.length; n += 1) {
            if (f0 * n > 12000) break;
            imag[n] = weights[n];
        }
    } else if (timbre === "organ") {
        const drawbars = [0, 1.0, 0.82, 0.68, 0.52, 0.12, 0.38, 0.06, 0.26, 0, 0.12, 0, 0.1];
        for (let n = 1; n < drawbars.length; n += 1) {
            if (f0 * n > 11000) break;
            imag[n] = drawbars[n];
        }
    } else {
        // Warm analog poly-synth (filtered saw-like spectrum)
        for (let n = 1; n < partials; n += 1) {
            if (f0 * n > 12000) break;
            imag[n] = 1 / (n ** 1.08);
        }
    }

    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    waves.set(key, wave);
    return wave;
}

export class Voice {
    constructor(ctx, destination, onStopped) {
        this.ctx = ctx;
        this.destination = destination;
        this.onStopped = onStopped;
        this.active = false;
        this.releasing = false;
        this.held = false;
        this.sustained = false;
        this.sostenuto = false;
        this.channel = 0;
        this.note = 0;
        this.baseFreq = 440;
        this.velocity = 0;
        this.startTime = 0;
        this.gainValue = 0;
        this.osc1 = null;
        this.osc2 = null;
        this.filter = null;
        this.gain = null;
        this.panner = null;
    }

    start({
        note,
        noteId,
        channel,
        frequency = midiToFreq(note),
        velocity,
        time,
        envelope,
        soft,
        pan,
        brightness,
        hand,
        timbre = "piano",
        level = 1,
        modulation = 0,
    }) {
        this.forceStop();
        const ctx = this.ctx;
        const now = Math.max(ctx.currentTime, time ?? ctx.currentTime);
        const velN = Math.max(1, velocity) / 127;
        const isLh = hand === "lh";
        const mode = timbre || "piano";
        // Melody sits forward; accompaniment is quieter and darker so hands fuse.
        const handGain = isLh ? 0.52 : 0.8;
        const timbreGain = mode === "organ" ? 0.68 : mode === "synth" ? 0.62 : mode === "epiano" ? 0.84 : 1;
        const peak = pianoVelocityGain(velocity) * handGain * timbreGain * (soft ? 0.55 : 1);
        const wave = getTimbreWave(ctx, mode, note, isLh ? velN * 0.75 : velN);
        const bright = (brightness ?? 1) * (isLh ? 0.72 : 1.05);
        const rangeT = Math.max(0, Math.min(1, (note - 21) / 87));
        const noteBright = 0.62 + (note / 127) * 0.55;
        const maxHz = nyquistCap(ctx);
        const startHz = Math.min(maxHz, (1600 + velN * 8200 * bright) * noteBright);
        const endHz = Math.min(maxHz, Math.max(280, (420 + velN * 1400 * bright) * noteBright));
        const envAttack = Math.max(0.001, Number(envelope.attack) || 0.004);
        const attack = Math.max(0.003, Math.min(1.0, envAttack + (1 - velN) * 0.004 + (isLh ? 0.004 : 0)));
        const natural = pianoDecaySeconds(note, envelope.decay) * (isLh ? 0.85 : 1);

        // Two-stage envelope for struck instruments; true sustain for organ/synth.
        const earlyLevel = Math.max(0.0004, peak * (0.34 + envelope.sustain * 0.3));
        const earlyDecay = 0.2 + velN * 0.24 + (1 - rangeT) * 0.16;
        const tailTau = Math.max(0.16, natural / 2.3);

        this.osc1 = ctx.createOscillator();
        this.osc2 = ctx.createOscillator();
        this.oscFund = ctx.createOscillator();
        this.filter = ctx.createBiquadFilter();
        this.gain = ctx.createGain();
        this._exprGain = ctx.createGain();
        this.panner = ctx.createStereoPanner();
        this._osc1Gain = ctx.createGain();
        this._osc2Gain = ctx.createGain();
        this._fundGain = ctx.createGain();
        this._hand = hand || "rh";
        this._levelMul = Math.max(0.05, Math.min(1.5, Number(level) || 1));
        this._exprGain.gain.value = this._levelMul;

        this.osc1.setPeriodicWave(wave);
        this.osc2.setPeriodicWave(wave);
        this.oscFund.type = "sine";
        // Cheap inharmonicity for piano; wider chorus detune for epiano/synth.
        const stretch = mode === "piano" ? 1 + 0.00016 * (1 + rangeT * 2.4) : 1;
        this.osc1.frequency.value = frequency;
        this.osc2.frequency.value = frequency * stretch;
        this.oscFund.frequency.value = frequency;
        if (mode === "synth") {
            this.osc1.detune.value = -5;
            this.osc2.detune.value = 5.5;
        } else if (mode === "epiano") {
            this.osc2.detune.value = 2.8;
        } else if (mode === "organ") {
            this.osc2.detune.value = 1.2;
        } else {
            const spread = note < 40 ? 0.8 : note < 72 ? 1.4 : 2.0;
            this.osc2.detune.value = (noteRand(note) - 0.5) * spread + 0.35;
        }

        this._osc1Gain.gain.value = mode === "synth" ? 0.55 : 0.72;
        this._osc2Gain.gain.value = mode === "synth" ? 0.48 : (note < 40 ? 0.1 : 0.2 + velN * 0.08);
        this._fundGain.gain.value = mode === "epiano" ? 0.42 : (0.2 + (1 - rangeT) * 0.16);

        this.filter.type = "lowpass";
        this.filter.Q.value = mode === "synth" ? 1.8 : isLh ? 0.35 : 0.45;
        this.filter.frequency.setValueAtTime(mode === "organ" ? Math.min(maxHz, 9000, startHz) : startHz, now);
        if (mode === "organ") {
            this.filter.frequency.setTargetAtTime(Math.min(maxHz, Math.max(1200, endHz * 2.2)), now + 0.06, 0.12);
        } else {
            this.filter.frequency.exponentialRampToValueAtTime(endHz, now + natural * 0.85);
        }

        // Hands occupy slight stereo space; melody a touch right, bass left.
        const keyPan = Math.max(-0.55, Math.min(0.55, (note - 60) / 48));
        const handPan = isLh ? -0.22 : 0.18;
        const chPan = pan ?? 0;
        this.panner.pan.value = Math.max(-0.85, Math.min(0.85, chPan + handPan + keyPan * 0.55));
        this.gain.gain.setValueAtTime(0.0001, now);
        this.gain.gain.exponentialRampToValueAtTime(Math.max(0.0003, peak), now + attack);
        if (mode === "organ" || mode === "synth") {
            const sustainLevel = Math.max(0.0004, peak * (mode === "organ" ? 0.82 : (0.35 + envelope.sustain * 0.6)));
            this.gain.gain.exponentialRampToValueAtTime(sustainLevel, now + attack + Math.max(0.08, envelope.decay * 0.4));
        } else if (mode === "epiano") {
            const epEarly = Math.max(0.0004, peak * (0.45 + envelope.sustain * 0.32));
            this.gain.gain.exponentialRampToValueAtTime(epEarly, now + attack + earlyDecay * 1.15);
            this.gain.gain.setTargetAtTime(0.0003, now + attack + earlyDecay * 1.15, tailTau * 1.25);
        } else {
            this.gain.gain.exponentialRampToValueAtTime(earlyLevel, now + attack + earlyDecay);
            this.gain.gain.setTargetAtTime(0.0003, now + attack + earlyDecay, tailTau);
        }

        this.osc1.connect(this._osc1Gain);
        this.osc2.connect(this._osc2Gain);
        this.oscFund.connect(this._fundGain);
        this._osc1Gain.connect(this.filter);
        this._osc2Gain.connect(this.filter);
        this._fundGain.connect(this.filter);

        if (note < 52 && mode === "piano") {
            this._shelf = ctx.createBiquadFilter();
            this._shelf.type = "lowshelf";
            this._shelf.frequency.value = 140;
            this._shelf.gain.value = 1.15 * (1 - note / 52);
            this.filter.connect(this._shelf);
            this._shelf.connect(this.gain);
        } else {
            this._shelf = null;
            this.filter.connect(this.gain);
        }

        if (mode === "piano") {
            this.#startHammer(now, velN * (isLh ? 0.55 : 1), bright, note);
            this.#startThump(now, velN * (isLh ? 0.7 : 1), note);
        } else {
            this._hammer = this._hammerFilter = this._hammerGain = null;
            this._thump = this._thumpGain = null;
        }

        this.gain.connect(this._exprGain);
        this._exprGain.connect(this.panner);
        this.panner.connect(this.destination);

        this.osc1.start(now);
        this.osc2.start(now);
        this.oscFund.start(now);

        this.active = true;
        this.releasing = false;
        this.held = true;
        this.sustained = false;
        this.sostenuto = false;
        this.channel = channel;
        this.note = note;
        this.noteId = noteId;
        this.baseFreq = midiToFreq(note);
        this.velocity = velocity;
        this.startTime = now;
        this.gainValue = peak;
        this.releaseTime = (mode === "organ" ? Math.min(0.16, envelope.release) : envelope.release) * (isLh ? 0.85 : 1.05);
        if (modulation > 0.01) this.setModulation(modulation);
    }

    #startHammer(now, velN, bright, note) {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        const bp = ctx.createBiquadFilter();
        const g = ctx.createGain();
        src.buffer = getHammerBuffer(ctx);
        bp.type = "bandpass";
        bp.frequency.value = Math.min(nyquistCap(ctx), 1600 + velN * 4600 * bright);
        bp.Q.value = 0.8;
        const hammerPeak = (0.022 + velN * 0.055) * (note > 96 ? 0.4 : 1);
        g.gain.setValueAtTime(hammerPeak, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.012 + velN * 0.01);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.filter);
        src.start(now);
        src.stop(now + 0.05);
        this._hammer = src;
        this._hammerFilter = bp;
        this._hammerGain = g;
    }

    /** Low soundboard "thump" under the hammer for low/mid notes. */
    #startThump(now, velN, note) {
        this._thump = null;
        this._thumpGain = null;
        if (note > 55) return;
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = 82 + note * 0.6;
        const amp = (0.028 + velN * 0.06) * (1 - note / 64);
        g.gain.setValueAtTime(Math.max(0.001, amp), now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.1 + velN * 0.05);
        osc.connect(g);
        g.connect(this.gain);
        osc.start(now);
        osc.stop(now + 0.2);
        this._thump = osc;
        this._thumpGain = g;
    }

    setFrequency(freq) {
        if (!this.active || !this.osc1) return;
        const now = this.ctx.currentTime;
        const rangeT = Math.max(0, Math.min(1, (this.note - 21) / 87));
        const stretch = 1 + 0.00016 * (1 + rangeT * 2.4);
        this.osc1.frequency.setTargetAtTime(freq, now, 0.01);
        this.osc2.frequency.setTargetAtTime(freq * stretch, now, 0.01);
        this.oscFund?.frequency.setTargetAtTime(freq, now, 0.01);
    }

    setPan(value) {
        if (this.panner) this.panner.pan.setTargetAtTime(value, this.ctx.currentTime, 0.03);
    }

    setLevel(mul) {
        if (!this._exprGain || !this.active) return;
        this._levelMul = Math.max(0.05, Math.min(1.5, Number(mul) || 1));
        try {
            this._exprGain.gain.setTargetAtTime(this._levelMul, this.ctx.currentTime, 0.03);
        } catch { /* ignore */ }
    }

    setModulation(amount) {
        if (!this.active || !this.osc1) return;
        const depth = Math.max(0, Math.min(1, Number(amount) || 0)) * 32;
        if (!this._lfo) {
            if (depth <= 0.1) return;
            const ctx = this.ctx;
            const lfo = ctx.createOscillator();
            const lfoGain = ctx.createGain();
            lfo.type = "sine";
            lfo.frequency.value = 5.5;
            lfoGain.gain.value = depth;
            lfo.connect(lfoGain);
            lfoGain.connect(this.osc1.detune);
            if (this.osc2) lfoGain.connect(this.osc2.detune);
            if (this.oscFund) lfoGain.connect(this.oscFund.detune);
            lfo.start(ctx.currentTime);
            this._lfo = lfo;
            this._lfoGain = lfoGain;
            return;
        }
        this._lfoGain.gain.setTargetAtTime(depth, this.ctx.currentTime, 0.03);
    }

    setFilter(amount) {
        if (!this.filter) return;
        const vel = this.velocity / 127;
        const noteBright = 0.58 + (this.note / 127) * 0.65;
        const hz = Math.min(nyquistCap(this.ctx), 14000, (820 + vel * 6200 * amount) * noteBright);
        this.filter.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.04);
    }

    release(time) {
        if (!this.active || this.releasing) return;
        this.held = false;
        this.sustained = false;
        this.releasing = true;
        const now = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
        const rel = Math.max(0.04, this.releaseTime || 0.3) * (0.78 + (1 - this.note / 127) * 0.4);
        try {
            if (typeof this.gain.gain.cancelAndHoldAtTime === "function") {
                this.gain.gain.cancelAndHoldAtTime(now);
            } else {
                this.gain.gain.cancelScheduledValues(now);
                this.gain.gain.setValueAtTime(Math.max(0.0002, this.gain.gain.value), now);
            }
            this.gain.gain.exponentialRampToValueAtTime(0.0001, now + rel);
        } catch (err) {
            logger.warn("voice release ramp failed", err);
        }
        this.stopAt = now + rel + 0.02;
        this.#scheduleStop(this.stopAt);
    }

    forceStop() {
        this.#stopNow();
    }

    #scheduleStop(when) {
        const delay = Math.max(50, (when - this.ctx.currentTime) * 1000);
        clearTimeout(this._stopTimer);
        this._stopTimer = setTimeout(() => this.#stopNow(), delay);
    }

    #stopNow() {
        if (this.active) this.onStopped?.(this);
        clearTimeout(this._stopTimer);
        const oscillators = [this.osc1, this.osc2, this.oscFund, this._hammer, this._thump, this._lfo];
        oscillators.forEach((node) => {
            if (!node) return;
            try { node.stop(); } catch { /* already stopped */ }
            try { node.disconnect(); } catch { /* ignore */ }
        });
        [
            this.filter,
            this.gain,
            this._exprGain,
            this.panner,
            this._osc1Gain,
            this._osc2Gain,
            this._fundGain,
            this._hammerFilter,
            this._hammerGain,
            this._shelf,
            this._thumpGain,
            this._lfoGain,
        ].forEach((node) => {
            try { node?.disconnect(); } catch { /* ignore */ }
        });
        this.osc1 = this.osc2 = this.oscFund = this.filter = this.gain = this._exprGain = this.panner = null;
        this._osc1Gain = this._osc2Gain = this._fundGain = this._hammer = this._hammerFilter = this._hammerGain = this._shelf = null;
        this._thump = this._thumpGain = this._lfo = this._lfoGain = null;
        this.active = false;
        this.releasing = false;
        this.held = false;
        this.sustained = false;
        this.sostenuto = false;
    }
}

export class VoiceManager {
    constructor(ctx, destination, polyphony) {
        this.ctx = ctx;
        this.destination = destination;
        this.voices = [];
        this.byNote = new Map();
        this.setPolyphony(polyphony);
    }

    setPolyphony(n) {
        const count = Math.max(8, n | 0);
        while (this.voices.length < count) {
            this.voices.push(new Voice(this.ctx, this.destination, (voice) => {
                const key = noteKey(voice.channel, voice.note, voice.noteId);
                if (this.byNote.get(key) === voice) this.byNote.delete(key);
            }));
        }
        while (this.voices.length > count) {
            const v = this.voices.pop();
            v.forceStop();
        }
    }

    allocate(channel, note, noteId) {
        const existing = this.find(channel, note, noteId);
        if (existing?.active && !existing.releasing) {
            existing.held = false;
            existing.sustained = false;
            existing.release();
        }
        const idle = this.voices.find((v) => !v.active);
        if (idle) return idle;

        const releasing = this.voices.filter((v) => v.active && v.releasing);
        if (releasing.length) {
            releasing.sort((a, b) => a.startTime - b.startTime);
            releasing[0].forceStop();
            return releasing[0];
        }

        const oldest = [...this.voices].sort((a, b) => a.startTime - b.startTime)[0];
        oldest.forceStop();
        return oldest;
    }

    register(voice) {
        this.byNote.set(noteKey(voice.channel, voice.note, voice.noteId), voice);
    }

    find(channel, note, noteId) {
        return this.byNote.get(noteKey(channel, note, noteId)) || null;
    }

    forChannel(channel, fn) {
        this.voices.forEach((v) => {
            if (v.active && v.channel === channel) fn(v);
        });
    }

    all(fn) {
        this.voices.forEach((v) => {
            if (v.active) fn(v);
        });
    }

    panic() {
        this.voices.forEach((v) => v.forceStop());
        this.byNote.clear();
    }
}
