import { midiToFreq } from "../utils/notes.js";
import { logger } from "../utils/logger.js";

const NOTE_KEYS = (channel, note) => `${channel}:${note}`;

const waveCache = new Map();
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

function getHammerBuffer(ctx) {
    if (hammerBuffer && hammerBufferRate === ctx.sampleRate) return hammerBuffer;
    const length = Math.max(64, Math.floor(ctx.sampleRate * 0.045));
    hammerBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    hammerBufferRate = ctx.sampleRate;
    const data = hammerBuffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    return hammerBuffer;
}

function getPianoWave(ctx, note, velN) {
    const noteBucket = Math.round(note / 4);
    const velBucket = Math.round(velN * 5);
    const key = `${noteBucket}:${velBucket}`;
    const cached = waveCache.get(key);
    if (cached) return cached;

    const partials = 28;
    const real = new Float32Array(partials);
    const imag = new Float32Array(partials);
    const f0 = midiToFreq(note);
    const slope = 1.08 + (1 - velN) * 0.52;

    for (let n = 1; n < partials; n += 1) {
        const freq = f0 * n;
        if (freq > 14000) break;
        let amp = 1 / n ** slope;
        if (n === 2) amp *= 1.18;
        if (n === 3) amp *= 0.98;
        if (n % 2 === 0) amp *= 0.9;
        if (freq > 650 && freq < 2600) amp *= 1.18;
        if (freq > 7000) amp *= 0.42;
        if (freq > 10500) amp *= 0.2;
        imag[n] = amp;
    }

    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    waveCache.set(key, wave);
    return wave;
}

export class Voice {
    constructor(ctx, destination) {
        this.ctx = ctx;
        this.destination = destination;
        this.active = false;
        this.releasing = false;
        this.held = false;
        this.sustained = false;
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

    start({ note, channel, velocity, time, envelope, soft, pan, brightness }) {
        this.forceStop();
        const ctx = this.ctx;
        const now = time ?? ctx.currentTime;
        const velN = Math.max(1, velocity) / 127;
        const peak = pianoVelocityGain(velocity) * 0.72 * (soft ? 0.55 : 1);
        const wave = getPianoWave(ctx, note, velN);
        const bright = brightness ?? 1;
        const noteBright = 0.58 + (note / 127) * 0.65;
        const startHz = Math.min(14000, (820 + velN * 6200 * bright) * noteBright);
        const endHz = Math.max(220, (300 + velN * 1100 * bright) * noteBright);
        const attack = Math.max(0.002, envelope.attack);
        const decay = pianoDecaySeconds(note, envelope.decay);
        const rest = Math.max(0.0003, peak * Math.min(0.4, envelope.sustain) * 0.42);

        this.osc1 = ctx.createOscillator();
        this.osc2 = ctx.createOscillator();
        this.filter = ctx.createBiquadFilter();
        this.gain = ctx.createGain();
        this.panner = ctx.createStereoPanner();
        this._osc1Gain = ctx.createGain();
        this._osc2Gain = ctx.createGain();

        this.osc1.setPeriodicWave(wave);
        this.osc2.setPeriodicWave(wave);
        this.osc1.frequency.value = midiToFreq(note);
        this.osc2.frequency.value = midiToFreq(note);
        this.osc2.detune.value = note < 40 ? 3 : 6.5;

        this._osc1Gain.gain.value = 0.78;
        this._osc2Gain.gain.value = note < 36 ? 0.12 : 0.52 + velN * 0.12;

        this.filter.type = "lowpass";
        this.filter.Q.value = 0.85;
        this.filter.frequency.setValueAtTime(startHz, now);
        this.filter.frequency.exponentialRampToValueAtTime(endHz, now + decay * 0.85);

        this.panner.pan.value = pan ?? 0;
        this.gain.gain.setValueAtTime(0.0001, now);
        this.gain.gain.exponentialRampToValueAtTime(Math.max(0.0003, peak), now + attack);
        this.gain.gain.exponentialRampToValueAtTime(rest, now + attack + decay);

        this.osc1.connect(this._osc1Gain);
        this.osc2.connect(this._osc2Gain);
        this._osc1Gain.connect(this.filter);
        this._osc2Gain.connect(this.filter);

        if (note < 52) {
            this._shelf = ctx.createBiquadFilter();
            this._shelf.type = "lowshelf";
            this._shelf.frequency.value = 130;
            this._shelf.gain.value = 2.4 * (1 - note / 52);
            this.filter.connect(this._shelf);
            this._shelf.connect(this.gain);
        } else {
            this._shelf = null;
            this.filter.connect(this.gain);
        }

        this.#startHammer(now, velN, bright, note);

        this.gain.connect(this.panner);
        this.panner.connect(this.destination);

        this.osc1.start(now);
        this.osc2.start(now);

        this.active = true;
        this.releasing = false;
        this.held = true;
        this.sustained = false;
        this.channel = channel;
        this.note = note;
        this.baseFreq = midiToFreq(note);
        this.velocity = velocity;
        this.startTime = now;
        this.gainValue = peak;
        this.releaseTime = envelope.release;
    }

    #startHammer(now, velN, bright, note) {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        const bp = ctx.createBiquadFilter();
        const g = ctx.createGain();
        src.buffer = getHammerBuffer(ctx);
        bp.type = "bandpass";
        bp.frequency.value = 1800 + velN * 4200 * bright;
        bp.Q.value = 0.9;
        const hammerPeak = (0.06 + velN * 0.14) * (note > 96 ? 0.55 : 1);
        g.gain.setValueAtTime(hammerPeak, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.018 + velN * 0.012);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.filter);
        src.start(now);
        src.stop(now + 0.05);
        this._hammer = src;
        this._hammerFilter = bp;
        this._hammerGain = g;
    }

    setFrequency(freq) {
        if (!this.active || !this.osc1) return;
        const now = this.ctx.currentTime;
        this.osc1.frequency.setTargetAtTime(freq, now, 0.01);
        this.osc2.frequency.setTargetAtTime(freq, now, 0.01);
    }

    setPan(value) {
        if (this.panner) this.panner.pan.setTargetAtTime(value, this.ctx.currentTime, 0.03);
    }

    setFilter(amount) {
        if (!this.filter) return;
        const vel = this.velocity / 127;
        const noteBright = 0.58 + (this.note / 127) * 0.65;
        const hz = Math.min(14000, (820 + vel * 6200 * amount) * noteBright);
        this.filter.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.04);
    }

    release(time) {
        if (!this.active || this.releasing) return;
        this.held = false;
        this.releasing = true;
        const now = time ?? this.ctx.currentTime;
        const rel = Math.max(0.04, this.releaseTime || 0.3) * (0.78 + (1 - this.note / 127) * 0.4);
        try {
            this.gain.gain.cancelScheduledValues(now);
            this.gain.gain.setValueAtTime(Math.max(0.0002, this.gain.gain.value), now);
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
        clearTimeout(this._stopTimer);
        const oscillators = [this.osc1, this.osc2, this._hammer];
        oscillators.forEach((node) => {
            if (!node) return;
            try { node.stop(); } catch { /* already stopped */ }
            try { node.disconnect(); } catch { /* ignore */ }
        });
        [
            this.filter,
            this.gain,
            this.panner,
            this._osc1Gain,
            this._osc2Gain,
            this._hammerFilter,
            this._hammerGain,
            this._shelf,
        ].forEach((node) => {
            try { node?.disconnect(); } catch { /* ignore */ }
        });
        this.osc1 = this.osc2 = this.filter = this.gain = this.panner = null;
        this._osc1Gain = this._osc2Gain = this._hammer = this._hammerFilter = this._hammerGain = this._shelf = null;
        this.active = false;
        this.releasing = false;
        this.held = false;
        this.sustained = false;
    }
}

export class VoiceManager {
    constructor(ctx, destination, polyphony) {
        this.ctx = ctx;
        this.destination = destination;
        this.voices = [];
        this.setPolyphony(polyphony);
        this.byNote = new Map();
    }

    setPolyphony(n) {
        const count = Math.max(8, n | 0);
        while (this.voices.length < count) {
            this.voices.push(new Voice(this.ctx, this.destination));
        }
        while (this.voices.length > count) {
            const v = this.voices.pop();
            v.forceStop();
        }
    }

    allocate(channel, note) {
        const key = NOTE_KEYS(channel, note);
        const existing = this.byNote.get(key);
        if (existing?.active) {
            existing.forceStop();
            return existing;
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
        this.byNote.set(NOTE_KEYS(voice.channel, voice.note), voice);
    }

    find(channel, note) {
        return this.byNote.get(NOTE_KEYS(channel, note)) || null;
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

export { NOTE_KEYS };
