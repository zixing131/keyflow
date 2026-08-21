import { KEYBOARD_PRESETS, PITCH_BEND_CENTER, ZOOM_OPTIONS } from "../config.js";
import { clamp, clampMidi, $ } from "../utils/helpers.js";
import { midiNoteToName } from "../utils/notes.js";
import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { encodeCc, encodePitchBend, CC } from "../midi/midi-utils.js";
import { parseMidiMessage } from "../midi/midi-parser.js";
import { SOURCE_KEYBOARD } from "../config.js";
import { getPresetById } from "../config.js";

export class Toolbar {
    constructor({ appState, router, piano }) {
        this.appState = appState;
        this.router = router;
        this.piano = piano;
        this.#fillPreset();
        this.#fillZoom();
        this.sync();

        $("#toolbar-preset").addEventListener("change", (e) => {
            const id = e.target.value;
            const preset = getPresetById(id);
            this.appState.set("ui.presetId", id);
            if (id !== "custom") {
                this.appState.set("ui.minNote", preset.minNote);
                this.appState.set("ui.maxNote", preset.maxNote);
            }
            this.piano.render();
            this.sync();
        });
        $("#toolbar-zoom").addEventListener("change", (e) => {
            this.appState.set("ui.zoom", e.target.value);
            this.piano.applyZoom();
        });
        $("#toolbar-follow").addEventListener("change", (e) => {
            this.appState.set("ui.autoFollow", e.target.checked);
        });
        $("#toolbar-channel").addEventListener("change", (e) => {
            const v = e.target.value;
            this.appState.set("midi.channel", v === "omni" ? "omni" : Number(v));
        });
        $("#btn-oct-down").addEventListener("click", () => this.#base(-12));
        $("#btn-oct-up").addEventListener("click", () => this.#base(12));
        $("#btn-tr-down").addEventListener("click", () => this.#transpose(-1));
        $("#btn-tr-up").addEventListener("click", () => this.#transpose(1));
        $("#btn-tr-12-down").addEventListener("click", () => this.#transpose(-12));
        $("#btn-tr-12-up").addEventListener("click", () => this.#transpose(12));
        $("#toolbar-velocity").addEventListener("input", (e) => {
            this.appState.set("ui.computerVelocity", Number(e.target.value));
            this.sync();
        });
        const wheel = $("#toolbar-pitchbend");
        wheel.addEventListener("input", () => this.#pitch(Number(wheel.value)));
        const spring = () => {
            wheel.value = "0";
            this.#pitch(0);
        };
        wheel.addEventListener("pointerup", spring);
        wheel.addEventListener("pointercancel", spring);
        $("#btn-panic").addEventListener("click", () => {
            eventBus.emit("action:panic");
        });

        eventBus.on("settings:change", () => this.sync());
        eventBus.on("i18n:change", () => {
            this.#fillPreset();
            this.sync();
            this.piano.updateMeta();
        });
        eventBus.on("audio:pedal", (p) => this.#pedals(p));
        eventBus.on("piano:rebuild", () => {
            this.piano.render();
            this.sync();
        });
    }

    sync() {
        const ui = this.appState.settings.ui;
        $("#toolbar-preset").value = ui.presetId;
        $("#toolbar-zoom").value = ui.zoom;
        $("#toolbar-follow").checked = ui.autoFollow;
        $("#toolbar-channel").value = String(this.appState.settings.midi.channel);
        $("#toolbar-velocity").value = ui.computerVelocity;
        $("#toolbar-oct-value").textContent = midiNoteToName(ui.baseNote);
        $("#toolbar-tr-value").textContent = (ui.transpose >= 0 ? "+" : "") + ui.transpose;
        $("#toolbar-vel-value").textContent = String(ui.computerVelocity);
        this.piano.updateMeta();
    }

    #fillPreset() {
        const el = $("#toolbar-preset");
        el.innerHTML = "";
        KEYBOARD_PRESETS.forEach((p) => {
            const opt = document.createElement("option");
            opt.value = p.id;
            opt.textContent = p.id === "custom"
                ? i18n.t("toolbar.custom")
                : `${p.keyCount}`;
            el.append(opt);
        });
    }

    #fillZoom() {
        const el = $("#toolbar-zoom");
        el.innerHTML = "";
        ZOOM_OPTIONS.forEach((z) => {
            const opt = document.createElement("option");
            opt.value = z;
            opt.textContent = z === "fit" ? i18n.t("toolbar.fit") : `${z}%`;
            el.append(opt);
        });
    }

    #base(delta) {
        this.appState.set("ui.baseNote", clampMidi(this.appState.settings.ui.baseNote + delta));
    }

    #transpose(delta) {
        this.appState.set("ui.transpose", clamp(this.appState.settings.ui.transpose + delta, -48, 48));
    }

    #pitch(normInt) {
        const raw = PITCH_BEND_CENTER + Number(normInt);
        parseMidiMessage(encodePitchBend(0, raw), {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = i18n.t("sources.keyboard");
            this.router.ingest(ev);
        });
    }

    #pedals(state) {
        $("#led-sustain").classList.toggle("is-on", Boolean(state.sustain));
        $("#led-sostenuto").classList.toggle("is-on", Boolean(state.sostenuto));
        $("#led-soft").classList.toggle("is-on", Boolean(state.soft));
    }
}

void CC;
void encodeCc;
