import { MIDI_CHANNEL_COUNT, PITCH_BEND_CENTER, SOURCE_KEYBOARD, SOURCE_POINTER, SOURCE_SCORE } from "../config.js";
import { midiToFreq } from "../utils/notes.js";
import { logger } from "../utils/logger.js";
import { eventBus } from "../utils/events.js";
import { CC, EVENT_TYPES } from "../midi/midi-utils.js";
import { VoiceManager } from "./voice-manager.js";
import { createMasterChain, createReverbBus, midiPanToStereo } from "./effects.js";

function createChannelState() {
    return {
        sustain: false,
        sostenuto: false,
        soft: false,
        pitchBendNorm: 0,
        pitchBendRaw: PITCH_BEND_CENTER,
        volume: 1,
        pan: 0,
        modulation: 0,
        expression: 1,
        program: null,
        pressure: 0,
        brightness: 1,
    };
}

function programToTimbre(program) {
    if (program == null) return null;
    if (program >= 4 && program <= 7) return "epiano";
    if (program >= 16 && program <= 23) return "organ";
    if (program >= 80 && program <= 95) return "synth";
    return "piano";
}

function channelKey({ sourceId, channel }) {
    const source = sourceId === SOURCE_POINTER ? SOURCE_KEYBOARD : sourceId;
    return source ? `${source}:${channel}` : channel;
}

export class AudioEngine {
    constructor(appState, context = new AudioContext({ latencyHint: "interactive" })) {
        this.appState = appState;
        this.ctx = context;
        const chain = createMasterChain(this.ctx);
        this.master = chain.master;
        this.compressor = chain.compressor;
        this.reverb = createReverbBus(this.ctx, appState.settings.audio.reverb ?? 0.22);
        this.master.connect(this.reverb.input);
        this.reverb.output.connect(this.compressor);
        this.voices = new VoiceManager(this.ctx, this.master, appState.settings.audio.polyphony);
        this.channels = new Map();
        this.master.gain.value = appState.settings.audio.masterVolume;
        this.unlocked = false;

        eventBus.on("settings:change", ({ path }) => {
            if (path === "audio.masterVolume" || path === "audio") {
                this.master.gain.setTargetAtTime(this.appState.settings.audio.masterVolume, this.ctx.currentTime, 0.02);
            }
            if (path === "audio.reverb" || path === "audio") {
                this.reverb.setWet(this.appState.settings.audio.reverb);
            }
            if (path === "audio.polyphony" || path === "audio") {
                this.voices.setPolyphony(this.appState.settings.audio.polyphony);
            }
            if (path === "audio.timbre" || path === "audio") {
                this.channels.forEach((ch) => { ch.program = null; });
            }
        });
    }

    async resume() {
        if (this.ctx.state === "suspended" || this.ctx.state === "interrupted") {
            await this.ctx.resume();
        }
        this.unlocked = this.ctx.state === "running";
        eventBus.emit("audio:state", { state: this.ctx.state });
        return this.unlocked;
    }

    handle(event) {
        switch (event.type) {
            case EVENT_TYPES.NOTE_ON:
                this.noteOn(event);
                break;
            case EVENT_TYPES.NOTE_OFF:
                this.noteOff(event);
                break;
            case EVENT_TYPES.CONTROL_CHANGE:
                this.controlChange(event);
                break;
            case EVENT_TYPES.PITCH_BEND:
                this.pitchBend(event);
                break;
            case EVENT_TYPES.PROGRAM_CHANGE:
                this.#channel(channelKey(event)).program = event.program;
                eventBus.emit("audio:program", event);
                break;
            case EVENT_TYPES.CHANNEL_PRESSURE: {
                const key = channelKey(event);
                const ch = this.#channel(key);
                ch.pressure = event.pressure;
                const amount = 0.6 + (event.pressure / 127) * 0.8;
                this.voices.forChannel(key, (voice) => voice.setFilter(amount));
                break;
            }
            case EVENT_TYPES.POLY_AFTERTOUCH:
                this.#polyAftertouch(event);
                break;
            default:
                break;
        }
    }

    noteOn(event) {
        const { note, velocity, noteId } = event;
        const key = channelKey(event);
        const ch = this.#channel(key);
        const voice = this.voices.allocate(key, note, noteId);
        const level = Math.max(0.05, (ch.volume ?? 1) * (ch.expression ?? 1));
        const timbre = programToTimbre(ch.program) || this.appState.settings.audio.timbre || "piano";
        voice.start({
            note,
            noteId,
            channel: key,
            frequency: midiToFreq(note) * this.#bendRatio(ch, event.pitchBendRange),
            velocity: Math.max(1, Math.min(127, velocity)),
            level,
            modulation: ch.modulation,
            timbre,
            time: event.time,
            envelope: this.appState.settings.audio,
            soft: ch.soft,
            pan: ch.pan,
            brightness: ch.brightness,
            hand: event.hand,
        });
        this.voices.register(voice);
    }

    noteOff(event) {
        const key = channelKey(event);
        const voice = this.voices.find(key, event.note, event.noteId);
        if (voice?.held) this.#releaseKey(voice, this.#channel(key), event.time);
    }

    controlChange(event) {
        const key = channelKey(event);
        const ch = this.#channel(key);
        const { controller, value } = event;
        switch (controller) {
            case CC.SUSTAIN:
                ch.sustain = value >= 64;
                if (!ch.sustain) this.#releaseDeferred(key, ch);
                this.#emitPedals(event, ch);
                break;
            case CC.SOSTENUTO:
                this.#setSostenuto(key, ch, value >= 64);
                this.#emitPedals(event, ch);
                break;
            case CC.SOFT:
                ch.soft = value >= 64;
                this.#emitPedals(event, ch);
                break;
            case CC.PAN:
                ch.pan = midiPanToStereo(value);
                this.voices.forChannel(key, (v) => v.setPan(ch.pan));
                break;
            case CC.VOLUME: {
                ch.volume = value / 127;
                const level = Math.max(0.05, ch.volume * (ch.expression ?? 1));
                this.voices.forChannel(key, (v) => v.setLevel(level));
                break;
            }
            case CC.EXPRESSION: {
                ch.expression = value / 127;
                const level = Math.max(0.05, (ch.volume ?? 1) * ch.expression);
                this.voices.forChannel(key, (v) => v.setLevel(level));
                break;
            }
            case CC.MODULATION:
                ch.modulation = value / 127;
                this.voices.forChannel(key, (v) => v.setModulation(ch.modulation));
                eventBus.emit("audio:mod", { channel: event.channel, value: ch.modulation });
                break;
            case CC.BRIGHTNESS:
                ch.brightness = 0.35 + (value / 127) * 1.4;
                this.voices.forChannel(key, (v) => v.setFilter(ch.brightness));
                break;
            case CC.ALL_SOUND_OFF:
                this.voices.forChannel(key, (voice) => voice.forceStop());
                break;
            case CC.ALL_NOTES_OFF:
                this.voices.forChannel(key, (voice) => {
                    if (voice.held) this.#releaseKey(voice, ch, event.time);
                });
                break;
            case CC.RESET_ALL_CONTROLLERS:
                this.#resetControllers(event, key, ch);
                break;
            default:
                break;
        }
        eventBus.emit("audio:cc", event);
    }

    pitchBend(event) {
        const key = channelKey(event);
        const ch = this.#channel(key);
        ch.pitchBendNorm = event.normalizedValue;
        ch.pitchBendRaw = event.rawValue;
        const ratio = this.#bendRatio(ch, event.pitchBendRange);
        this.voices.forChannel(key, (voice) => voice.setFrequency(voice.baseFreq * ratio));
        eventBus.emit("audio:pitchBend", event);
    }

    releaseSource(sourceId) {
        for (let channel = 0; channel < MIDI_CHANNEL_COUNT; channel += 1) {
            const key = channelKey({ sourceId, channel });
            const ch = this.channels.get(key);
            if (!ch) continue;
            this.voices.forChannel(key, (voice) => voice.forceStop());
            this.channels.delete(key);
            if (ch.sustain || ch.sostenuto || ch.soft) {
                this.#emitPedals({ sourceId, channel }, createChannelState());
            }
        }
    }

    panic() {
        this.voices.panic();
        this.channels.clear();
        this.#emitPedals({ channel: 0 }, createChannelState());
        logger.info("Audio panic");
    }

    #channel(key) {
        if (!this.channels.has(key)) this.channels.set(key, createChannelState());
        return this.channels.get(key);
    }

    #bendRatio(ch, rangeOverride) {
        const range = rangeOverride ?? this.appState.settings.midi.pitchBendRange ?? 2;
        return 2 ** (((ch.pitchBendNorm || 0) * range) / 12);
    }

    #emitPedals({ sourceId, channel }, { sustain, sostenuto, soft }) {
        if (sourceId !== SOURCE_SCORE) eventBus.emit("audio:pedal", { channel, sustain, sostenuto, soft });
    }

    #releaseKey(voice, ch, time) {
        voice.held = false;
        if (ch.sustain || voice.sostenuto) voice.sustained = true;
        else voice.release(time);
    }

    #setSostenuto(key, ch, on) {
        if (on === ch.sostenuto) return;
        ch.sostenuto = on;
        this.voices.forChannel(key, (voice) => {
            voice.sostenuto = on && voice.held;
        });
        if (!on) this.#releaseDeferred(key, ch);
    }

    #releaseDeferred(key, ch) {
        if (ch.sustain) return;
        this.voices.forChannel(key, (voice) => {
            if (voice.sustained && !voice.sostenuto) voice.release();
        });
    }

    #resetControllers(event, key, ch) {
        ch.sustain = false;
        this.#setSostenuto(key, ch, false);
        this.#releaseDeferred(key, ch);
        ch.soft = false;
        ch.modulation = 0;
        ch.expression = 1;
        ch.pan = 0;
        ch.brightness = 1;
        this.voices.forChannel(key, (v) => {
            v.setLevel(Math.max(0.05, ch.volume ?? 1));
            v.setModulation(0);
            v.setPan(0);
            v.setFilter(1);
        });
        this.#emitPedals(event, ch);
        this.pitchBend({
            type: EVENT_TYPES.PITCH_BEND,
            sourceId: event.sourceId,
            channel: event.channel,
            rawValue: PITCH_BEND_CENTER,
            normalizedValue: 0,
        });
    }

    #polyAftertouch(event) {
        this.voices.forChannel(channelKey(event), (voice) => {
            if (voice.note === event.note) voice.setFilter(0.6 + (event.pressure / 127) * 0.8);
        });
    }
}
