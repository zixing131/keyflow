import { KEYBOARD_PRESETS, SOURCE_SIMULATOR } from "../config.js";
import { clamp, clampMidi, parseHexBytes, $ } from "../utils/helpers.js";
import { midiNoteToName, noteNameToMidi } from "../utils/notes.js";
import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import {
    encodeCc,
    encodeChannelPressure,
    encodeNoteOff,
    encodeNoteOn,
    encodePitchBend,
    encodePolyAftertouch,
    encodeProgramChange,
} from "../midi/midi-utils.js";
import { PITCH_BEND_CENTER, getPresetById } from "../config.js";
import { parseMidiMessage } from "../midi/midi-parser.js";

export class MidiSimulator {
    constructor({ router, appState, notifications }) {
        this.router = router;
        this.appState = appState;
        this.notifications = notifications;
        this.channel = 0;

        this.noteEl = $("#sim-note");
        this.noteNameEl = $("#sim-note-name");
        this.velEl = $("#sim-velocity");
        this.chEl = $("#sim-channel");
        this.ccEl = $("#sim-cc");
        this.ccValEl = $("#sim-cc-value");
        this.pbEl = $("#sim-pitchbend");
        this.pbValEl = $("#sim-pitchbend-value");
        this.pcEl = $("#sim-program");
        this.cpEl = $("#sim-channel-pressure");
        this.paNoteEl = $("#sim-poly-note");
        this.paValEl = $("#sim-poly-pressure");
        this.hexEl = $("#sim-hex");
        this.profileEl = $("#sim-profile");
        this.customMin = $("#sim-custom-min");
        this.customMax = $("#sim-custom-max");

        this.#fillProfiles();
        this.#syncNoteName();
        this.#syncCustomInputs();

        this.profileEl.addEventListener("change", () => this.#syncCustomInputs());

        this.noteEl.addEventListener("input", () => this.#syncNoteName());
        this.noteNameEl.addEventListener("change", () => {
            const midi = noteNameToMidi(this.noteNameEl.value);
            if (midi != null) {
                this.noteEl.value = String(midi);
                this.#syncNoteName();
            }
        });
        this.chEl.addEventListener("change", () => {
            this.channel = Number(this.chEl.value);
        });
        this.pbEl.addEventListener("input", () => {
            this.pbValEl.textContent = this.pbEl.value;
            this.#send(encodePitchBend(this.channel, Number(this.pbEl.value)));
        });

        $("#sim-note-on").addEventListener("click", () => this.noteOn());
        $("#sim-note-off").addEventListener("click", () => this.noteOff());
        $("#sim-cc-send").addEventListener("click", () => {
            this.#send(encodeCc(this.channel, clampMidi(this.ccEl.value), clampMidi(this.ccValEl.value)));
        });
        $("#sim-pc-send").addEventListener("click", () => {
            this.#send(encodeProgramChange(this.channel, clampMidi(this.pcEl.value)));
        });
        $("#sim-cp-send").addEventListener("click", () => {
            this.#send(encodeChannelPressure(this.channel, clampMidi(this.cpEl.value)));
        });
        $("#sim-poly-send").addEventListener("click", () => {
            this.#send(encodePolyAftertouch(this.channel, clampMidi(this.paNoteEl.value), clampMidi(this.paValEl.value)));
        });
        $("#sim-hex-send").addEventListener("click", () => this.sendHex());
        $("#sim-apply-profile").addEventListener("click", () => this.applyProfile());
        $("#sim-pb-center").addEventListener("click", () => {
            this.pbEl.value = String(PITCH_BEND_CENTER);
            this.pbValEl.textContent = String(PITCH_BEND_CENTER);
            this.#send(encodePitchBend(this.channel, PITCH_BEND_CENTER));
        });
        eventBus.on("i18n:change", () => this.#fillProfiles());
    }

    noteOn() {
        const note = clampMidi(this.noteEl.value);
        const vel = clamp(Math.round(Number(this.velEl.value) || 1), 1, 127);
        this.noteEl.value = String(note);
        this.velEl.value = String(vel);
        this.#send(encodeNoteOn(this.channel, note, vel));
    }

    noteOff() {
        const note = clampMidi(this.noteEl.value);
        this.noteEl.value = String(note);
        this.#send(encodeNoteOff(this.channel, note, 64));
    }

    sendHex() {
        const bytes = parseHexBytes(this.hexEl.value);
        if (!bytes) {
            this.notifications.show({ type: "error", key: "sim.invalidHex" });
            return;
        }
        this.#send(bytes);
    }

    applyProfile() {
        const id = this.profileEl.value;
        let minNote;
        let maxNote;
        let presetId = id;
        if (id === "custom") {
            minNote = clampMidi(this.customMin.value);
            maxNote = clampMidi(this.customMax.value);
            if (maxNote < minNote) {
                this.notifications.show({ type: "error", key: "errors.invalidRange" });
                return;
            }
        } else {
            const preset = getPresetById(id);
            minNote = preset.minNote;
            maxNote = preset.maxNote;
        }
        this.appState.patch({ presetId, minNote, maxNote }, "ui");
    }

    #syncCustomInputs() {
        const isCustom = this.profileEl.value === "custom";
        this.customMin.disabled = !isCustom;
        this.customMax.disabled = !isCustom;
        if (!isCustom) {
            const preset = getPresetById(this.profileEl.value);
            this.customMin.value = String(preset.minNote);
            this.customMax.value = String(preset.maxNote);
        }
    }

    #send(bytes) {
        parseMidiMessage(bytes, {
            timestamp: performance.now(),
            sourceId: SOURCE_SIMULATOR,
        }).forEach((ev) => {
            ev.sourceLabel = i18n.t("sources.simulator");
            this.router.ingest(ev);
        });
    }

    #syncNoteName() {
        if (this.noteEl.value === "") return;
        const note = clampMidi(this.noteEl.value);
        this.noteNameEl.value = midiNoteToName(note);
        this.paNoteEl.value = String(note);
    }

    #fillProfiles() {
        const current = this.profileEl.value || "61-standard";
        this.profileEl.innerHTML = "";
        KEYBOARD_PRESETS.forEach((preset) => {
            const opt = document.createElement("option");
            opt.value = preset.id;
            opt.textContent = preset.id === "custom"
                ? i18n.t("toolbar.custom")
                : `${preset.keyCount} · ${midiNoteToName(preset.minNote)}–${midiNoteToName(preset.maxNote)}`;
            this.profileEl.append(opt);
        });
        this.profileEl.value = current;
    }
}
