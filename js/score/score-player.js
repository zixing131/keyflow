import { SOURCE_SCORE } from "../config.js";
import { CC, EVENT_TYPES } from "../midi/midi-utils.js";
import { eventBus } from "../utils/events.js";

export const MODE_PLAY = "play";
export const MODE_FOLLOW = "follow";
export const MODE_TEACH = "teach";

/** Separate MIDI channels so RH/LH don't steal voices and can be balanced. */
const CH_RH = 0;
const CH_LH = 1;
const LOOKAHEAD = 0.045;
const START_DELAY = 0.05;
const OFF_WINDOW = 0.008;
const PEDAL_LIFT = 0.07;

/**
 * Plays compiled score events through the audio engine.
 * - MODE_PLAY: full auto-playback with key highlighting.
 * - MODE_FOLLOW: softened melody with guide highlights so user can play along.
 * - MODE_TEACH: lights the next melody key(s) and waits for correct press.
 */
export class ScorePlayer {
    constructor({ audio, router, pianoView }) {
        this.audio = audio;
        this.router = router;
        this.piano = pianoView;
        this.score = null;
        this.mode = MODE_PLAY;
        this.speed = 1;
        this.loop = false;
        this.hands = { rh: true, lh: true };
        this.playing = false;
        this.pausedBeat = null;
        this.pausedTeachNotes = null;
        this.beatStart = 0;
        this.startBeat = 0;
        this.nextEventIdx = 0;
        this._raf = null;
        this._pendingOffs = [];
        this._pedalOn = false;
        this._pedalIdx = 0;
        this._teachSteps = [];
        this._teachStepIdx = 0;
        this._teachWaiting = new Set();
        this._teachGuided = new Set();
        this._followGuides = new Map();
        this._lhCursor = 0;
        this.stats = { hits: 0, misses: 0 };
        this._unsubscribe = [
            eventBus.on("midi:performance", (event) => this.#checkInput(event)),
            eventBus.on("app:panic", () => this.stop()),
        ];
    }

    load(score) {
        this.stop();
        this.score = score;
        this._teachSteps = [];
        this._teachStepIdx = 0;
        this._lhCursor = 0;
        this.stats = { hits: 0, misses: 0 };
        this.#emitProgress(0);
    }

    setSpeed(rate) {
        const next = Math.max(0.25, Math.min(2, Number(rate) || 1));
        if (next === this.speed) return;
        if (this.playing && this.mode !== MODE_TEACH) {
            const beatNow = this.#nowBeat();
            const now = this.audio.ctx.currentTime;
            this.speed = next;
            this.beatStart = now - beatNow / this.#bpm();
            return;
        }
        this.speed = next;
    }

    setLoop(on) {
        this.loop = Boolean(on);
    }

    setHands({ rh, lh }) {
        if (typeof rh === "boolean") this.hands.rh = rh;
        if (typeof lh === "boolean") this.hands.lh = lh;
    }

    setMode(mode) {
        if (this.playing || !mode || mode === this.mode) return;
        this.mode = mode;
        this.pausedBeat = null;
        this.pausedTeachNotes = null;
        this.#emitProgress(0);
    }

    seek(ratio) {
        if (!this.score) return;
        const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
        const targetBeat = clamped * (this.score.beats || 0);
        const wasPlaying = this.playing;

        if (this.mode === MODE_TEACH) {
            if (!this._teachSteps.length) this._teachSteps = this.#buildTeachSteps();
            let idx = this._teachSteps.findIndex((s) => s.beat >= targetBeat);
            if (idx === -1) idx = Math.max(0, this._teachSteps.length - 1);
            this._teachStepIdx = idx;
            const stepBeat = this._teachSteps[idx]?.beat ?? 0;
            this._lhCursor = 0;
            while (this._lhCursor < this.score.events.length && this.score.events[this._lhCursor].beat < stepBeat) {
                this._lhCursor += 1;
            }
            this.pausedTeachNotes = null;
            if (wasPlaying) {
                this.#silence();
                this.#showTeachStep();
            } else {
                this.pausedBeat = stepBeat;
                const total = this._teachSteps.length;
                eventBus.emit("score:progress", {
                    beat: stepBeat,
                    total: this.score.beats,
                    progress: total > 0 ? idx / total : 0,
                });
            }
            return;
        }

        if (wasPlaying) {
            this.playing = false;
            this.#silence();
            this.pausedBeat = targetBeat;
            this.play(this.mode);
        } else {
            this.pausedBeat = targetBeat;
            this.#emitProgress(targetBeat);
        }
    }

    play(mode = MODE_PLAY) {
        if (!this.score || this.playing || !Number.isFinite(this.audio.ctx.currentTime)) return;
        if (this.audio.ctx.state === "suspended" || this.audio.ctx.state === "interrupted") {
            this.audio.resume?.();
        }
        if (this._pendingOffs.length) this.#silence();
        const resuming = this.pausedBeat != null && mode === this.mode;
        const position = resuming ? this.pausedBeat : 0;
        const pendingTeachNotes = resuming ? this.pausedTeachNotes : null;
        this.pausedBeat = null;
        this.pausedTeachNotes = null;
        this.mode = mode;
        this.playing = true;
        this.#showScoreRange();
        this.#setupHands();

        if (mode === MODE_TEACH) {
            if (!resuming) {
                this._teachSteps = this.#buildTeachSteps();
                this._teachStepIdx = 0;
                this._lhCursor = 0;
                this.stats = { hits: 0, misses: 0 };
                eventBus.emit("score:stats", { ...this.stats });
            }
            eventBus.emit("score:state", { state: "play", score: this.score.id, mode });
            this.#showTeachStep(pendingTeachNotes);
            return;
        }

        const bps = this.#bpm();
        const startTime = this.audio.ctx.currentTime + START_DELAY;
        this.startBeat = position;
        this.beatStart = startTime - position / bps;
        this.nextEventIdx = 0;
        this._pedalIdx = 0;
        this.#updatePedal(position);
        while (this.nextEventIdx < this.score.events.length) {
            const index = this.nextEventIdx;
            const event = this.score.events[index];
            if (event.beat >= position) break;
            const end = event.offBeat ?? (event.beat + event.duration);
            if (end > position) this.#playNote(event, startTime, bps, index, end - position);
            this.nextEventIdx += 1;
        }
        this.#emitProgress(position);
        this.#scheduleLoop();
        eventBus.emit("score:state", { state: "play", score: this.score.id, mode });
    }

    stop() {
        const hasPlayback = this.playing || this.pausedBeat != null || this._pendingOffs.length;
        this.playing = false;
        this.pausedBeat = null;
        this.pausedTeachNotes = null;
        if (hasPlayback) this.#silence();
        this.#clearTeachGuide();
        this.#clearFollowGuides();
        this.piano?.setScoreRange?.(null);
        this.#emitProgress(0);
        eventBus.emit("score:state", { state: "stop" });
    }

    pause() {
        if (!this.playing) return;
        this.pausedBeat = this.mode === MODE_TEACH
            ? this._teachSteps[this._teachStepIdx]?.beat ?? 0
            : Math.max(0, this.#nowBeat());
        if (this.mode === MODE_TEACH) this.pausedTeachNotes = new Set(this._teachWaiting);
        this.playing = false;
        this.#silence();
        this.#clearTeachGuide();
        this.#clearFollowGuides();
        if (this.mode !== MODE_TEACH) this.#emitProgress(this.pausedBeat);
        eventBus.emit("score:state", { state: "pause" });
    }

    destroy() {
        this.stop();
        this._unsubscribe.forEach((unsubscribe) => unsubscribe());
    }

    #emitProgress(beat) {
        const total = this.score?.beats || 0;
        eventBus.emit("score:progress", { beat, total, progress: total ? Math.min(1, beat / total) : 0 });
    }

    #showScoreRange() {
        let minNote = 127;
        let maxNote = 0;
        for (const { note } of this.score.events) {
            minNote = Math.min(minNote, note);
            maxNote = Math.max(maxNote, note);
        }
        if (minNote <= maxNote) this.piano?.setScoreRange?.({ minNote, maxNote });
    }

    #bpm() { return ((this.score?.bpm ?? 120) * this.speed) / 60; }
    #nowBeat() {
        return Math.max(this.startBeat, (this.audio.ctx.currentTime - this.beatStart) * this.#bpm());
    }
    #scheduleLoop() { this._raf = requestAnimationFrame(() => this.#tick()); }

    #setupHands() {
        const follow = this.mode === MODE_FOLLOW;
        this.#cc(CH_RH, CC.VOLUME, follow ? 76 : 112);
        this.#cc(CH_RH, CC.EXPRESSION, follow ? 88 : 112);
        this.#cc(CH_RH, CC.PAN, 72);
        this.#cc(CH_RH, CC.SOFT, 0);
        this.#cc(CH_RH, CC.BRIGHTNESS, follow ? 68 : 80);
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

        this.#flushOffs(ctxNow);
        while (this.nextEventIdx < events.length) {
            const ev = events[this.nextEventIdx];
            const when = this.beatStart + ev.beat / bps;
            if (when > ahead) break;
            this.#playNote(ev, when, bps, this.nextEventIdx);
            this.nextEventIdx += 1;
        }

        const beatNow = this.#nowBeat();
        this.#updatePedal(beatNow);
        this.#emitProgress(Math.max(0, beatNow));

        const finished = this.nextEventIdx >= events.length && this._pendingOffs.length === 0
            && beatNow >= this.score.beats + 0.2;
        if (finished) {
            this.#cc(CH_RH, CC.SUSTAIN, 0);
            this.#cc(CH_LH, CC.SUSTAIN, 0);
            this._pedalOn = false;
            this.#clearFollowGuides();
            this.playing = false;
            this._raf = null;
            if (this.loop) {
                this.play(this.mode);
                return;
            }
            this.piano?.setScoreRange?.(null);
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
            if (last && (ev.beat === last.beat ||
                (!this.score.sourceUrl && ev.beat - last.beat < 0.04))) last.notes.push(ev);
            else steps.push({ beat: ev.beat, notes: [ev] });
        }
        return steps;
    }

    #showTeachStep(pendingNotes) {
        this.#clearTeachGuide();
        if (!this.playing || this.mode !== MODE_TEACH) return;

        if (this._teachStepIdx >= this._teachSteps.length) {
            if (this.loop && this._teachSteps.length > 0) {
                this._teachStepIdx = 0;
                this._lhCursor = 0;
                this.stats = { hits: 0, misses: 0 };
                eventBus.emit("score:stats", { ...this.stats });
                this.#showTeachStep();
                return;
            }
            this.playing = false;
            this.#emitProgress(this.score.beats);
            this.piano?.setScoreRange?.(null);
            eventBus.emit("score:state", { state: "complete", score: this.score.id });
            return;
        }

        const step = this._teachSteps[this._teachStepIdx];
        this._teachWaiting = pendingNotes ?? new Set(step.notes.map((n) => n.note));
        for (const note of this._teachWaiting) {
            this._teachGuided.add(note);
            eventBus.emit("score:guide", { note, on: true });
        }
        const focus = [...this._teachWaiting][Math.floor(this._teachWaiting.size / 2)];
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

    #clearFollowGuides() {
        for (const note of this._followGuides.keys()) {
            eventBus.emit("score:guide", { note, on: false });
        }
        this._followGuides.clear();
    }

    #setFollowGuide(note, on) {
        const count = this._followGuides.get(note) || 0;
        if (on) {
            this._followGuides.set(note, count + 1);
            if (count === 0) eventBus.emit("score:guide", { note, on: true });
        } else if (count > 0) {
            if (count === 1) {
                this._followGuides.delete(note);
                eventBus.emit("score:guide", { note, on: false });
            } else {
                this._followGuides.set(note, count - 1);
            }
        }
    }

    #advanceTeach() {
        const step = this._teachSteps[this._teachStepIdx];
        const nextStep = this._teachSteps[this._teachStepIdx + 1];
        if (this.hands.lh) {
            this.#playTeachAccompaniment(step.beat, nextStep?.beat ?? this.score.beats + 0.01);
        }
        this._teachStepIdx += 1;
        this.#showTeachStep();
    }

    #playTeachAccompaniment(beat, nextBeat) {
        const now = this.audio.ctx.currentTime;
        const bps = this.#bpm();
        const events = this.score.events;
        while (this._lhCursor < events.length) {
            const index = this._lhCursor;
            const event = events[index];
            if (event.beat >= nextBeat - 0.001) break;
            this._lhCursor += 1;
            if (event.hand !== "lh") continue;
            const end = event.offBeat ?? event.beat + event.duration;
            if (end > beat) {
                const start = Math.max(event.beat, beat);
                this.#playNote(event, now + (start - beat) / bps, bps, index, end - start);
            }
        }
        this.#flushTeachOffs();
    }

    #flushTeachOffs() {
        const now = this.audio.ctx.currentTime;
        this.#flushOffs(now);
        clearTimeout(this._teachOffTimer);
        if (this._pendingOffs.length) {
            const nextAt = Math.min(...this._pendingOffs.map((off) => off.time));
            const delay = Math.max(10, Math.min(120, (nextAt - now - OFF_WINDOW) * 1000));
            this._teachOffTimer = setTimeout(() => this.#flushTeachOffs(), delay);
        }
    }

    #checkInput(ev) {
        if (!this.playing || this.mode !== MODE_TEACH) return;
        if (ev.type !== EVENT_TYPES.NOTE_ON || !ev.velocity) return;
        if (ev.sourceId === SOURCE_SCORE) return;
        const hit = ev.note;
        if (!this._teachWaiting.has(hit)) {
            this.stats.misses += 1;
            eventBus.emit("score:wrong", { note: hit, stats: { ...this.stats } });
            eventBus.emit("score:stats", { ...this.stats });
            return;
        }

        this.stats.hits += 1;
        eventBus.emit("score:stats", { ...this.stats });
        this._teachWaiting.delete(hit);
        // Drop guide glow for notes already pressed in this chord.
        if (this._teachGuided.has(hit)) {
            this._teachGuided.delete(hit);
            eventBus.emit("score:guide", { note: hit, on: false });
        }
        if (this._teachWaiting.size === 0) this.#advanceTeach();
        else this.piano?.ensureNoteVisible?.(this._teachWaiting.values().next().value);
    }

    /* ---------- Shared playback ---------- */

    #playNote(event, when, bps, inputId, remainingBeats) {
        const isLh = event.hand === "lh";
        if (isLh && !this.hands.lh) return;
        if (!isLh && !this.hands.rh) return;

        const offBeat = event.offBeat ?? (event.beat + event.duration);
        const duration = (remainingBeats ?? (offBeat - event.beat)) / bps;
        const durSec = this.score.sourceUrl ? duration : Math.max(0.06, duration);
        const channel = isLh ? CH_LH : CH_RH;
        const base = event.velocity ?? (isLh ? 50 : 90);
        const velocity = this.score.sourceUrl ? base
            : Math.max(28, Math.min(120, Math.round(base + this.#jitter(event.beat, isLh ? 3 : 1) * (isLh ? 3 : 5))));
        this.router.ingest({
            type: EVENT_TYPES.NOTE_ON, channel, note: event.note, inputId,
            velocity, sourceId: SOURCE_SCORE, time: when, hand: event.hand || "rh",
        });
        const guided = this.mode === MODE_FOLLOW && !isLh;
        if (guided) this.#setFollowGuide(event.note, true);
        this._pendingOffs.push({ time: when + durSec, note: event.note, channel, hand: event.hand, inputId, guided });
    }

    #flushOffs(ctxNow) {
        if (!this._pendingOffs.length) return;
        const keep = [];
        for (const off of this._pendingOffs) {
            if (off.time > ctxNow + OFF_WINDOW) { keep.push(off); continue; }
            if (off.guided) this.#setFollowGuide(off.note, false);
            this.router.ingest({
                type: EVENT_TYPES.NOTE_OFF, channel: off.channel, note: off.note,
                velocity: 0, sourceId: SOURCE_SCORE, time: off.time, hand: off.hand, inputId: off.inputId,
            });
        }
        this._pendingOffs = keep;
    }

    #updatePedal(beatNow) {
        if (this.score.pedalEvents) {
            const points = this.score.pedalEvents;
            let lastValue = null;
            while (this._pedalIdx < points.length && points[this._pedalIdx][0] <= beatNow) {
                lastValue = points[this._pedalIdx][1];
                this._pedalIdx += 1;
            }
            if (lastValue != null) this.#setPedal(lastValue);
            return;
        }
        if (this.score.pedal === false) return;
        const points = this.score.pedalBeats || [0];
        while (this._pedalIdx + 1 < points.length && points[this._pedalIdx + 1] <= beatNow) {
            this._pedalIdx += 1;
        }
        const since = beatNow - (points[this._pedalIdx] ?? 0);
        this.#setPedal(beatNow > 0.25 && since >= 0 && since < PEDAL_LIFT ? 0 : 95);
    }

    #setPedal(value) {
        const on = value >= 64;
        if (on === this._pedalOn) return;
        this._pedalOn = on;
        this.#cc(CH_RH, CC.SUSTAIN, value);
        this.#cc(CH_LH, CC.SUSTAIN, value);
    }

    #cc(channel, controller, value) {
        this.router.ingest({
            type: EVENT_TYPES.CONTROL_CHANGE, channel,
            controller, value, sourceId: SOURCE_SCORE, time: this.audio.ctx.currentTime,
        });
    }

    #silence() {
        if (this._raf != null) cancelAnimationFrame(this._raf);
        this._raf = null;
        clearTimeout(this._teachOffTimer);
        this._pendingOffs = [];
        this._pedalOn = false;
        this.#clearFollowGuides();
        this.#cc(CH_RH, CC.SUSTAIN, 0);
        this.#cc(CH_LH, CC.SUSTAIN, 0);
        this.#cc(CH_RH, CC.ALL_SOUND_OFF, 0);
        this.#cc(CH_LH, CC.ALL_SOUND_OFF, 0);
    }

    #jitter(beat, salt) {
        const x = Math.sin(beat * 12.9898 + salt * 78.233) * 43758.5453;
        return (x - Math.floor(x)) * 2 - 1;
    }
}
