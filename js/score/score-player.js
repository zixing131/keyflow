import { CC, EVENT_TYPES } from "../midi/midi-utils.js";
import { eventBus } from "../utils/events.js";

export const MODE_PLAY = "play";
export const MODE_FOLLOW = "follow";
export const MODE_TEACH = "teach";

/** Separate MIDI channels so RH/LH don't steal voices and can be balanced. */
const CH_RH = 0;
const CH_LH = 1;
const LOOKAHEAD = 0.045;
const OFF_WINDOW = 0.008;
const PEDAL_LIFT = 0.07;

/**
 * Plays compiled score events through the audio engine.
 * - MODE_PLAY: full auto-playback with key highlighting.
 * - MODE_FOLLOW: auto-play; user may join in.
 * - MODE_TEACH: lights the next melody key(s) and waits for correct press.
 */
export class ScorePlayer {
    constructor({ audio, router, pianoView, appState }) {
        this.audio = audio;
        this.router = router;
        this.piano = pianoView;
        this.appState = appState;
        this.score = null;
        this.mode = MODE_PLAY;
        this.playing = false;
        this.beatStart = 0;
        this.nextEventIdx = 0;
        this._raf = null;
        this._pendingOffs = [];
        this._pedalOn = false;
        this._pedalIdx = 0;
        this._teachSteps = [];
        this._teachStepIdx = 0;
        this._teachWaiting = new Set();
        this._teachGuided = new Set();
        this._lhCursor = 0;
        this._handleKey = (ev) => this.#checkInput(ev);
        eventBus.on("midi:performance", this._handleKey);
    }

    load(score) {
        this.stop();
        this.score = score;
        this.nextEventIdx = 0;
        this._teachSteps = [];
        this._teachStepIdx = 0;
    }

    play(mode = MODE_PLAY) {
        if (!this.score) return;
        this.mode = mode;
        this.playing = true;
        this.beatStart = this.audio.ctx.currentTime + 0.05;
        this.nextEventIdx = 0;
        this._pendingOffs = [];
        this._pedalIdx = 0;
        this._lhCursor = 0;
        this.#setupHands();
        this._pedalOn = this.score.pedal !== false && mode !== MODE_TEACH;
        if (this._pedalOn) {
            this.#cc(CH_RH, CC.SUSTAIN, 95);
            this.#cc(CH_LH, CC.SUSTAIN, 95);
        }

        if (mode === MODE_TEACH) {
            this._teachSteps = this.#buildTeachSteps();
            this._teachStepIdx = 0;
            this.#showTeachStep();
            eventBus.emit("score:state", { state: "play", score: this.score.id, mode });
            return;
        }

        this.#scheduleLoop();
        eventBus.emit("score:state", { state: "play", score: this.score.id, mode });
    }

    stop() {
        this.playing = false;
        if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
        this.#clearTeachGuide();
        this.#silence();
        eventBus.emit("score:state", { state: "stop" });
    }

    pause() {
        this.playing = false;
        if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
        if (this.mode === MODE_TEACH) this.#clearTeachGuide();
        this.#silence();
        eventBus.emit("score:state", { state: "pause" });
    }

    setMode(mode) { this.mode = mode; eventBus.emit("score:mode", { mode }); }

    destroy() { this.stop(); eventBus.off("midi:performance", this._handleKey); }

    #bpm() { return (this.score?.bpm ?? 120) / 60; }
    #nowBeat() { return (this.audio.ctx.currentTime - this.beatStart) * this.#bpm(); }
    #scheduleLoop() { this._raf = requestAnimationFrame(() => this.#tick()); }

    #setupHands() {
        this.#cc(CH_RH, CC.VOLUME, 112);
        this.#cc(CH_RH, CC.EXPRESSION, 112);
        this.#cc(CH_RH, CC.PAN, 72);
        this.#cc(CH_RH, CC.SOFT, 0);
        this.#cc(CH_RH, CC.BRIGHTNESS, 80);
        this.#cc(CH_LH, CC.VOLUME, 78);
        this.#cc(CH_LH, CC.EXPRESSION, 88);
        this.#cc(CH_LH, CC.PAN, 52);
        this.#cc(CH_LH, CC.SOFT, 0);
        this.#cc(CH_LH, CC.BRIGHTNESS, 52);
    }

    #tick() {
        if (!this.playing || this.mode === MODE_TEACH) return;
        const ctxNow = this.audio.ctx.currentTime;
        const bps = this.#bpm();
        const events = this.score.events;
        const ahead = ctxNow + LOOKAHEAD;

        while (this.nextEventIdx < events.length) {
            const ev = events[this.nextEventIdx];
            const when = this.beatStart + ev.beat / bps;
            if (when > ahead) break;
            this.#playNote(ev, when, bps);
            this.nextEventIdx += 1;
        }

        this.#flushOffs(ctxNow);
        this.#updatePedal();

        const beatNow = Math.max(0, this.#nowBeat());
        eventBus.emit("score:progress", {
            beat: beatNow, total: this.score.beats,
            progress: this.score.beats > 0 ? Math.min(1, beatNow / this.score.beats) : 0,
        });

        const finished = this.nextEventIdx >= events.length && this._pendingOffs.length === 0
            && beatNow >= this.score.beats + 0.2;
        if (finished) {
            this.#silence();
            this.playing = false;
            eventBus.emit("score:state", { state: "complete", score: this.score.id });
            return;
        }
        this._raf = requestAnimationFrame(() => this.#tick());
    }

    /* ---------- Teach mode ---------- */

    #buildTeachSteps() {
        const rh = (this.score.events || []).filter((e) => e.hand !== "lh");
        const steps = [];
        for (const ev of rh) {
            const last = steps[steps.length - 1];
            if (last && Math.abs(ev.beat - last.beat) < 0.04) last.notes.push(ev);
            else steps.push({ beat: ev.beat, notes: [ev] });
        }
        return steps;
    }

    #showTeachStep() {
        this.#clearTeachGuide();
        if (!this.playing || this.mode !== MODE_TEACH) return;

        if (this._teachStepIdx >= this._teachSteps.length) {
            this.playing = false;
            this.#silence();
            eventBus.emit("score:progress", { beat: this.score.beats, total: this.score.beats, progress: 1 });
            eventBus.emit("score:state", { state: "complete", score: this.score.id });
            return;
        }

        const step = this._teachSteps[this._teachStepIdx];
        this._teachWaiting = new Set(step.notes.map((n) => n.note));
        for (const n of step.notes) {
            this._teachGuided.add(n.note);
            eventBus.emit("score:guide", { note: n.note, on: true });
        }
        // Keep the target key in view.
        const focus = step.notes[Math.floor(step.notes.length / 2)]?.note;
        if (focus != null) this.piano?.scrollToNote?.(focus);

        const total = this._teachSteps.length;
        const done = this._teachStepIdx;
        eventBus.emit("score:progress", {
            beat: step.beat,
            total: this.score.beats,
            progress: total > 0 ? done / total : 0,
        });
    }

    #clearTeachGuide() {
        for (const note of this._teachGuided) {
            eventBus.emit("score:guide", { note, on: false });
        }
        this._teachGuided.clear();
        this._teachWaiting.clear();
    }

    #advanceTeach() {
        const step = this._teachSteps[this._teachStepIdx];
        if (step) this.#playLhUpTo(step.beat);
        this._teachStepIdx += 1;
        this.#showTeachStep();
    }

    /** Softly play LH accompaniment that belongs up to the current melody beat. */
    #playLhUpTo(beat) {
        const events = this.score.events || [];
        const now = this.audio.ctx.currentTime;
        const bps = this.#bpm();
        while (this._lhCursor < events.length) {
            const ev = events[this._lhCursor];
            if (ev.beat > beat + 0.02) break;
            this._lhCursor += 1;
            if (ev.hand !== "lh") continue;
            const durSec = Math.max(0.08, (ev.duration * 0.9) / bps);
            this.router.ingest({
                type: EVENT_TYPES.NOTE_ON, channel: CH_LH, note: ev.note,
                velocity: Math.max(28, Math.round((ev.velocity ?? 48) * 0.85)),
                sourceId: "score", time: now, hand: "lh",
            });
            this._pendingOffs.push({ time: now + durSec, note: ev.note, channel: CH_LH, hand: "lh" });
        }
        // Schedule offs with a short rAF chain while teaching.
        this.#flushTeachOffs();
    }

    #flushTeachOffs() {
        if (!this._pendingOffs.length) return;
        const ctxNow = this.audio.ctx.currentTime;
        const keep = [];
        for (const off of this._pendingOffs) {
            if (off.time > ctxNow + OFF_WINDOW) { keep.push(off); continue; }
            this.router.ingest({
                type: EVENT_TYPES.NOTE_OFF, channel: off.channel, note: off.note,
                velocity: 0, sourceId: "score", time: off.time, hand: off.hand,
            });
        }
        this._pendingOffs = keep;
        if (this._pendingOffs.length && this.playing && this.mode === MODE_TEACH) {
            clearTimeout(this._teachOffTimer);
            const nextAt = Math.min(...this._pendingOffs.map((o) => o.time));
            const delayMs = Math.max(20, Math.min(120, (nextAt - ctxNow) * 1000));
            this._teachOffTimer = setTimeout(() => this.#flushTeachOffs(), delayMs);
        }
    }

    #checkInput(ev) {
        if (!this.playing || this.mode !== MODE_TEACH) return;
        if (ev.type !== EVENT_TYPES.NOTE_ON || !ev.velocity) return;
        const src = ev.sourceId || "";
        if (src === "score" || src === "score-ui" || src === "score-follow") return;
        if (!this._teachWaiting.size) return;
        const candidates = [ev.note];
        if (typeof ev.originalNote === "number") candidates.push(ev.originalNote);
        const hit = candidates.find((n) => this._teachWaiting.has(n));
        if (hit == null) return;

        this._teachWaiting.delete(hit);
        // Drop guide glow for notes already pressed in this chord.
        if (this._teachGuided.has(hit)) {
            this._teachGuided.delete(hit);
            eventBus.emit("score:guide", { note: hit, on: false });
        }
        if (this._teachWaiting.size === 0) this.#advanceTeach();
    }

    /* ---------- Shared playback ---------- */

    #playNote(event, when, bps) {
        const offBeat = event.offBeat ?? (event.beat + event.duration);
        const durSec = Math.max(0.06, (offBeat - event.beat) / bps);
        const isLh = event.hand === "lh";
        const channel = isLh ? CH_LH : CH_RH;
        const base = event.velocity ?? (isLh ? 50 : 90);
        const vel = Math.max(28, Math.min(120, Math.round(base + this.#jitter(event.beat, isLh ? 3 : 1) * (isLh ? 3 : 5))));
        this.router.ingest({
            type: EVENT_TYPES.NOTE_ON, channel, note: event.note,
            velocity: vel, sourceId: "score", time: when, hand: event.hand || "rh",
        });
        if (!isLh) this.#highlightNote(event.note, true);
        this._pendingOffs.push({ time: when + durSec, note: event.note, channel, hand: event.hand });
    }

    #flushOffs(ctxNow) {
        if (!this._pendingOffs.length) return;
        const keep = [];
        for (const off of this._pendingOffs) {
            if (off.time > ctxNow + OFF_WINDOW) { keep.push(off); continue; }
            this.router.ingest({
                type: EVENT_TYPES.NOTE_OFF, channel: off.channel, note: off.note,
                velocity: 0, sourceId: "score", time: off.time, hand: off.hand,
            });
            if (off.hand !== "lh") this.#highlightNote(off.note, false);
        }
        this._pendingOffs = keep;
    }

    #updatePedal() {
        if (this.score.pedal === false || !this.playing) return;
        const beatNow = this.#nowBeat();
        if (beatNow < 0) return;
        const points = this.score.pedalBeats || [0];
        while (this._pedalIdx + 1 < points.length && points[this._pedalIdx + 1] <= beatNow) {
            this._pedalIdx += 1;
        }
        const last = points[this._pedalIdx] ?? 0;
        const since = beatNow - last;
        const wantOn = !(beatNow > 0.25 && since >= 0 && since < PEDAL_LIFT);
        if (wantOn !== this._pedalOn) {
            this._pedalOn = wantOn;
            const v = wantOn ? 95 : 0;
            this.#cc(CH_RH, CC.SUSTAIN, v);
            this.#cc(CH_LH, CC.SUSTAIN, v);
        }
    }

    #cc(channel, controller, value) {
        this.router.ingest({
            type: EVENT_TYPES.CONTROL_CHANGE, channel,
            controller, value, sourceId: "score", time: this.audio.ctx.currentTime,
        });
    }

    #silence() {
        clearTimeout(this._teachOffTimer);
        this._pendingOffs = [];
        this._pedalOn = false;
        this.#cc(CH_RH, CC.SUSTAIN, 0);
        this.#cc(CH_LH, CC.SUSTAIN, 0);
        this.#cc(CH_RH, CC.ALL_NOTES_OFF, 0);
        this.#cc(CH_LH, CC.ALL_NOTES_OFF, 0);
        this.#cc(CH_RH, CC.SOFT, 0);
        this.#cc(CH_LH, CC.SOFT, 0);
        this.#allOff();
    }

    #highlightNote(note, on) {
        eventBus.emit("midi:performance", {
            type: on ? EVENT_TYPES.NOTE_ON : EVENT_TYPES.NOTE_OFF,
            channel: CH_RH, note, velocity: on ? 80 : 0, sourceId: "score-ui",
        });
    }

    #allOff() {
        for (const ev of this.score?.events || []) {
            eventBus.emit("midi:performance", {
                type: EVENT_TYPES.NOTE_OFF, channel: CH_RH, note: ev.note,
                velocity: 0, sourceId: "score-ui",
            });
        }
    }

    #jitter(beat, salt) {
        const x = Math.sin(beat * 12.9898 + salt * 78.233) * 43758.5453;
        return (x - Math.floor(x)) * 2 - 1;
    }
}
