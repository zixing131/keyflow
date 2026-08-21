import { midiToFreq } from "../utils/notes.js";
import { logger } from "../utils/logger.js";

const NOTE_KEYS = (channel, note) => `${channel}:${note}`;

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
        const vel = Math.max(1, velocity) / 127;
        const peak = vel * vel * 0.38 * (soft ? 0.55 : 1);

        this.osc1 = ctx.createOscillator();
        this.osc2 = ctx.createOscillator();
        this.filter = ctx.createBiquadFilter();
        this.gain = ctx.createGain();
        this.panner = ctx.createStereoPanner();

        this.osc1.type = "triangle";
        this.osc2.type = "sawtooth";
        this.osc1.frequency.value = midiToFreq(note);
        this.osc2.frequency.value = midiToFreq(note);
        this.osc2.detune.value = 6;

        this.filter.type = "lowpass";
        this.filter.frequency.value = 700 + vel * 4200 * (brightness ?? 1);
        this.filter.Q.value = 0.7;

        this.panner.pan.value = pan ?? 0;
        this.gain.gain.setValueAtTime(0.0001, now);
        this.gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), now + Math.max(0.003, envelope.attack));
        this.gain.gain.exponentialRampToValueAtTime(
            Math.max(0.0002, peak * envelope.sustain),
            now + Math.max(0.003, envelope.attack) + Math.max(0.01, envelope.decay),
        );

        const osc2Gain = ctx.createGain();
        osc2Gain.gain.value = 0.18;

        this.osc1.connect(this.filter);
        this.osc2.connect(osc2Gain);
        osc2Gain.connect(this.filter);
        this.filter.connect(this.gain);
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
        this._osc2Gain = osc2Gain;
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
        this.filter.frequency.setTargetAtTime(700 + vel * 4200 * amount, this.ctx.currentTime, 0.04);
    }

    release(time) {
        if (!this.active || this.releasing) return;
        this.held = false;
        this.releasing = true;
        const now = time ?? this.ctx.currentTime;
        const rel = Math.max(0.02, this.releaseTime || 0.3);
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
        if (this.osc1) {
            try { this.osc1.stop(); } catch { /* already stopped */ }
            try { this.osc1.disconnect(); } catch { /* ignore */ }
        }
        if (this.osc2) {
            try { this.osc2.stop(); } catch { /* already stopped */ }
            try { this.osc2.disconnect(); } catch { /* ignore */ }
        }
        this.filter?.disconnect();
        this.gain?.disconnect();
        this.panner?.disconnect();
        this._osc2Gain?.disconnect();
        this.osc1 = this.osc2 = this.filter = this.gain = this.panner = this._osc2Gain = null;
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
