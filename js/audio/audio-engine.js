import { PITCH_BEND_CENTER } from "../config.js";
import { midiToFreq } from "../utils/notes.js";
import { logger } from "../utils/logger.js";
import { eventBus } from "../utils/events.js";
import { CC, EVENT_TYPES } from "../midi/midi-utils.js";
import { VoiceManager, NOTE_KEYS } from "./voice-manager.js";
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
        program: 0,
        pressure: 0,
        brightness: 1,
        held: new Set(),
        sustained: new Set(),
        sostenutoHeld: new Set(),
    };
}

export class AudioEngine {
    constructor(appState) {
        this.appState = appState;
        this.ctx = new AudioContext({ latencyHint: "interactive" });
        const chain = createMasterChain(this.ctx);
        this.master = chain.master;
        this.compressor = chain.compressor;
        this.reverb = createReverbBus(this.ctx, appState.settings.audio.reverb ?? 0.22);
        this.master.connect(this.reverb.input);
        this.reverb.output.connect(this.compressor);
        this.voices = new VoiceManager(this.ctx, this.master, appState.settings.audio.polyphony);
        this.channels = Array.from({ length: 16 }, createChannelState);
        this.master.gain.value = appState.settings.audio.masterVolume;
        this.unlocked = false;

        eventBus.on("settings:change", ({ path }) => {
            if (path === "audio.masterVolume") {
                this.master.gain.setTargetAtTime(this.appState.settings.audio.masterVolume, this.ctx.currentTime, 0.02);
            }
            if (path === "audio.reverb") {
                this.reverb.setWet(this.appState.settings.audio.reverb);
            }
            if (path === "audio.polyphony") {
                this.voices.setPolyphony(this.appState.settings.audio.polyphony);
            }
        });
    }

    async resume() {
        if (this.ctx.state === "suspended") {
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
                this.channels[event.channel].program = event.program;
                eventBus.emit("audio:program", event);
                break;
            case EVENT_TYPES.CHANNEL_PRESSURE:
                this.channels[event.channel].pressure = event.pressure;
                break;
            case EVENT_TYPES.POLY_AFTERTOUCH:
                this.#polyAftertouch(event);
                break;
            default:
                break;
        }
    }

    noteOn(event) {
        const { channel, note, velocity } = event;
        const ch = this.channels[channel];
        const env = this.appState.settings.audio;
        const voice = this.voices.allocate(channel, note);
        const ratio = this.#bendRatio(channel, event.pitchBendRange);
        const level = Math.max(0.05, (ch.volume ?? 1) * (ch.expression ?? 1));
        const scaledVel = Math.max(1, Math.min(127, Math.round(velocity * level)));
        voice.start({
            note,
            channel,
            velocity: scaledVel,
            time: event.time,
            envelope: env,
            soft: ch.soft,
            pan: ch.pan,
            brightness: ch.brightness,
            hand: event.hand,
        });
        voice.setFrequency(midiToFreq(note) * ratio);
        this.voices.register(voice);
        ch.held.add(note);
        ch.sustained.delete(note);
    }

    noteOff(event) {
        const { channel, note } = event;
        const ch = this.channels[channel];
        ch.held.delete(note);
        const voice = this.voices.find(channel, note);
        if (!voice || !voice.active) return;

        if (ch.sustain || (ch.sostenuto && ch.sostenutoHeld.has(note))) {
            voice.held = false;
            voice.sustained = true;
            ch.sustained.add(note);
            return;
        }
        voice.release(event.time);
        ch.sustained.delete(note);
    }

    controlChange(event) {
        const ch = this.channels[event.channel];
        const { controller, value } = event;
        switch (controller) {
            case CC.SUSTAIN:
                this.#setSustain(event.channel, value >= 64);
                break;
            case CC.SOSTENUTO:
                this.#setSostenuto(event.channel, value >= 64);
                break;
            case CC.SOFT:
                ch.soft = value >= 64;
                eventBus.emit("audio:pedal", { channel: event.channel, soft: ch.soft, sustain: ch.sustain, sostenuto: ch.sostenuto });
                break;
            case CC.PAN:
                ch.pan = midiPanToStereo(value);
                this.voices.forChannel(event.channel, (v) => v.setPan(ch.pan));
                break;
            case CC.VOLUME:
                ch.volume = value / 127;
                break;
            case CC.EXPRESSION:
                ch.expression = value / 127;
                break;
            case CC.MODULATION:
                ch.modulation = value / 127;
                eventBus.emit("audio:mod", { channel: event.channel, value: ch.modulation });
                break;
            case CC.BRIGHTNESS:
                ch.brightness = 0.35 + (value / 127) * 1.4;
                this.voices.forChannel(event.channel, (v) => v.setFilter(ch.brightness));
                break;
            case CC.ALL_SOUND_OFF:
                this.#soundOff(event.channel);
                break;
            case CC.ALL_NOTES_OFF:
                this.#notesOff(event.channel, false);
                break;
            case CC.RESET_ALL_CONTROLLERS:
                this.#resetControllers(event.channel);
                break;
            default:
                break;
        }
        eventBus.emit("audio:cc", event);
    }

    pitchBend(event) {
        const ch = this.channels[event.channel];
        ch.pitchBendNorm = event.normalizedValue;
        ch.pitchBendRaw = event.rawValue;
        const ratio = this.#bendRatio(event.channel, event.pitchBendRange);
        this.voices.forChannel(event.channel, (v) => {
            v.setFrequency(v.baseFreq * ratio);
        });
        eventBus.emit("audio:pitchBend", event);
    }

    panic() {
        this.voices.panic();
        this.channels = Array.from({ length: 16 }, createChannelState);
        eventBus.emit("audio:pedal", { channel: 0, soft: false, sustain: false, sostenuto: false });
        logger.info("Audio panic");
    }

    #bendRatio(channel, rangeOverride) {
        const range = rangeOverride ?? this.appState.settings.midi.pitchBendRange ?? 2;
        const norm = this.channels[channel].pitchBendNorm || 0;
        return 2 ** ((norm * range) / 12);
    }

    #setSustain(channel, on) {
        const ch = this.channels[channel];
        ch.sustain = on;
        if (!on) this.#releaseSustained(channel, "sustain");
        eventBus.emit("audio:pedal", { channel, sustain: ch.sustain, sostenuto: ch.sostenuto, soft: ch.soft });
    }

    #setSostenuto(channel, on) {
        const ch = this.channels[channel];
        ch.sostenuto = on;
        if (on) {
            ch.sostenutoHeld = new Set(ch.held);
        } else {
            this.#releaseSustained(channel, "sostenuto");
            ch.sostenutoHeld.clear();
        }
        eventBus.emit("audio:pedal", { channel, sustain: ch.sustain, sostenuto: ch.sostenuto, soft: ch.soft });
    }

    #releaseSustained(channel, reason) {
        const ch = this.channels[channel];
        for (const note of [...ch.sustained]) {
            if (ch.held.has(note)) continue;
            if (reason === "sustain" && ch.sostenuto && ch.sostenutoHeld.has(note)) continue;
            if (reason === "sostenuto" && ch.sustain) continue;
            const voice = this.voices.find(channel, note);
            voice?.release();
            ch.sustained.delete(note);
        }
    }

    #soundOff(channel) {
        this.voices.forChannel(channel, (v) => v.forceStop());
        const ch = this.channels[channel];
        ch.held.clear();
        ch.sustained.clear();
        ch.sostenutoHeld.clear();
    }

    #notesOff(channel, immediate) {
        const ch = this.channels[channel];
        this.voices.forChannel(channel, (v) => {
            if (immediate) v.forceStop();
            else if (!ch.sustain) v.release();
        });
        ch.held.clear();
        if (!ch.sustain) ch.sustained.clear();
    }

    #resetControllers(channel) {
        const ch = this.channels[channel];
        this.#setSustain(channel, false);
        this.#setSostenuto(channel, false);
        ch.soft = false;
        ch.pitchBendNorm = 0;
        ch.pitchBendRaw = PITCH_BEND_CENTER;
        ch.modulation = 0;
        ch.expression = 1;
        ch.pan = 0;
        ch.brightness = 1;
        this.pitchBend({
            type: EVENT_TYPES.PITCH_BEND,
            channel,
            rawValue: PITCH_BEND_CENTER,
            normalizedValue: 0,
        });
    }

    #polyAftertouch(event) {
        const voice = this.voices.find(event.channel, event.note);
        if (voice) voice.setFilter(0.6 + (event.pressure / 127) * 0.8);
    }
}

void NOTE_KEYS;
