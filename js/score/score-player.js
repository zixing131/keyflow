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
const PEDAL_LIFT = 0.07; // beats of lifted pedal on harmony change

/**
 * Plays compiled score events through the audio engine.
 * - MODE_PLAY: full auto-playback with key highlighting.
 * - MODE_FOLLOW: auto-play with highlighting; user can join.
 * - MODE_TEACH: waits for user to press correct key before advancing.
 *
 * Hands are mixed like teaching-site piano players:
 * melody forward, accompaniment quieter/darker, syncopated pedal.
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
        this.beatCursor = 0;
        this.nextEventIdx = 0;
        this.teachNote = null;
        this._raf = null;
        this._pendingOffs = [];
        this._pedalOn = false;
        this._pedalIdx = 0;
        this._handleKey = (ev) => this.#checkInput(ev);
        eventBus.on("midi:performance", this._handleKey);
    }

    load(score) { this.stop(); this.score = score; this.beatCursor = 0; this.nextEventIdx = 0; this.teachNote = null; }

    play(mode = MODE_PLAY) {
        if (!this.score) return;
        this.mode = mode;
        this.playing = true;
        this.beatStart = this.audio.ctx.currentTime + 0.05;
        this.beatCursor = 0;
        this.nextEventIdx = 0;
        this.teachNote = null;
        this._pendingOffs = [];
        this._pedalIdx = 0;
        this.#setupHands();
        this._pedalOn = this.score.pedal !== false;
        if (this._pedalOn) {
            this.#cc(CH_RH, CC.SUSTAIN, 95);
            this.#cc(CH_LH, CC.SUSTAIN, 95);
        }
        this.#scheduleLoop();
        eventBus.emit("score:state", { state: "play", score: this.score.id, mode });
    }

    stop() {
        this.playing = false;
        if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
        this.teachNote = null;
        this.#silence();
        eventBus.emit("score:state", { state: "stop" });
    }

    pause() {
        this.playing = false;
        if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
        this.#silence();
        eventBus.emit("score:state", { state: "pause" });
    }

    setMode(mode) { this.mode = mode; eventBus.emit("score:mode", { mode }); }

    destroy() { this.stop(); eventBus.off("midi:performance", this._handleKey); }

    #bpm() { return (this.score?.bpm ?? 120) / 60; }
    #nowBeat() { return (this.audio.ctx.currentTime - this.beatStart) * this.#bpm(); }
    #scheduleLoop() { this._raf = requestAnimationFrame(() => this.#tick()); }

    /** Melody channel louder / right; accompaniment quieter / left / slightly darker. */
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
        if (!this.playing) return;
        const ctxNow = this.audio.ctx.currentTime;
        const bps = this.#bpm();
        const events = this.score.events;
        const ahead = ctxNow + LOOKAHEAD;

        while (this.nextEventIdx < events.length) {
            const ev = events[this.nextEventIdx];
            const when = this.beatStart + ev.beat / bps;
            if (when > ahead) break;
            if (this.mode !== MODE_TEACH) this.#playNote(ev, when, bps);
            else if (ev.hand !== "lh") this.#highlightNote(ev.note, true);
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
        // Only flash melody keys so the keyboard doesn't look muddy.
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

    /**
     * Syncopated (chord-change) pedal: brief lift when harmony changes,
     * then re-engage — same pattern teaching sites recommend for clarity.
     */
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

    #checkInput(ev) {
        if (!this.playing || this.mode !== MODE_TEACH || !this.teachNote) return;
        if (ev.type !== EVENT_TYPES.NOTE_ON) return;
        if (ev.note !== this.teachNote.note) return;
        this.teachNote = null;
    }
}
