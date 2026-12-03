import {
    KEY_LABEL_MODES,
    KEYBOARD_PRESETS,
    PITCH_BEND_CENTER,
    SOURCE_KEYBOARD,
    TIMBRE_OPTIONS,
    ZOOM_OPTIONS,
    getPresetById,
} from "../config.js";
import { clamp, clampMidi, $ } from "../utils/helpers.js";
import { midiNoteToName } from "../utils/notes.js";
import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { encodeCc, encodePitchBend, CC } from "../midi/midi-utils.js";
import { parseMidiMessage } from "../midi/midi-parser.js";

const LABEL_I18N = {
    keys: "toolbar.labelsKeys",
    c: "toolbar.labelsC",
    all: "toolbar.labelsAll",
    none: "toolbar.labelsNone",
};

export class Toolbar {
    constructor({ appState, router, piano }) {
        this.appState = appState;
        this.router = router;
        this.piano = piano;
        this.pedalState = { sustain: false, sostenuto: false, soft: false };
        this._bending = false;

        this.#fillPreset();
        this.#fillTimbre();
        this.#fillLabels();
        this.#fillZoom();
        this.sync();

        $("#toolbar-preset").addEventListener("change", (e) => {
            const id = e.target.value;
            const preset = getPresetById(id);
            if (id !== "custom") {
                this.appState.patch({ presetId: id, minNote: preset.minNote, maxNote: preset.maxNote }, "ui");
            } else {
                this.appState.set("ui.presetId", id);
            }
        });
        $("#toolbar-timbre")?.addEventListener("change", (e) => {
            this.appState.set("audio.timbre", e.target.value);
        });
        $("#toolbar-labels")?.addEventListener("change", (e) => {
            this.appState.set("ui.keyLabels", e.target.value);
        });
        $("#toolbar-zoom").addEventListener("change", (e) => {
            this.appState.set("ui.zoom", e.target.value);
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
        });

        const wheel = $("#toolbar-pitchbend");
        const spring = () => {
            this._bending = false;
            if (wheel.value !== "0") {
                wheel.value = "0";
                this.#pitch(0);
            }
        };
        wheel.addEventListener("pointerdown", () => { this._bending = true; });
        wheel.addEventListener("input", () => this.#pitch(Number(wheel.value)));
        wheel.addEventListener("change", () => { if (!this._bending) spring(); });
        wheel.addEventListener("blur", spring);
        window.addEventListener("pointerup", () => { if (this._bending) spring(); });
        window.addEventListener("pointercancel", () => { if (this._bending) spring(); });

        $("#led-sustain")?.addEventListener("click", () => this.#togglePedal("sustain", CC.SUSTAIN));
        $("#led-sostenuto")?.addEventListener("click", () => this.#togglePedal("sostenuto", CC.SOSTENUTO));
        $("#led-soft")?.addEventListener("click", () => this.#togglePedal("soft", CC.SOFT));

        $("#btn-panic").addEventListener("click", () => {
            eventBus.emit("action:panic");
        });

        eventBus.on("settings:change", () => this.sync());
        eventBus.on("i18n:change", () => {
            this.#fillPreset();
            this.#fillTimbre();
            this.#fillLabels();
            this.#fillZoom();
            this.sync();
        });
        eventBus.on("audio:pedal", (p) => this.#pedals(p));
        eventBus.on("piano:rebuild", () => this.sync());
    }

    sync() {
        const ui = this.appState.settings.ui;
        const audio = this.appState.settings.audio;
        $("#toolbar-preset").value = ui.presetId;
        if ($("#toolbar-timbre")) $("#toolbar-timbre").value = audio.timbre || "piano";
        if ($("#toolbar-labels")) $("#toolbar-labels").value = ui.keyLabels || "keys";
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

    #fillTimbre() {
        const el = $("#toolbar-timbre");
        if (!el) return;
        el.innerHTML = "";
        TIMBRE_OPTIONS.forEach((t) => {
            const opt = document.createElement("option");
            opt.value = t;
            opt.textContent = i18n.t(`timbre.${t}`);
            el.append(opt);
        });
    }

    #fillLabels() {
        const el = $("#toolbar-labels");
        if (!el) return;
        el.innerHTML = "";
        KEY_LABEL_MODES.forEach((mode) => {
            const opt = document.createElement("option");
            opt.value = mode;
            opt.textContent = i18n.t(LABEL_I18N[mode]);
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

    #togglePedal(name, cc) {
        const next = !this.pedalState[name];
        parseMidiMessage(encodeCc(0, cc, next ? 127 : 0), {
            timestamp: performance.now(),
            sourceId: SOURCE_KEYBOARD,
        }).forEach((ev) => {
            ev.sourceLabel = i18n.t("sources.keyboard");
            this.router.ingest(ev);
        });
    }

    #pedals(state) {
        this.pedalState = {
            sustain: Boolean(state.sustain),
            sostenuto: Boolean(state.sostenuto),
            soft: Boolean(state.soft),
        };
        const syncLed = (id, on) => {
            const el = $(id);
            if (!el) return;
            el.classList.toggle("is-on", on);
            el.setAttribute("aria-pressed", String(on));
        };
        syncLed("#led-sustain", this.pedalState.sustain);
        syncLed("#led-sostenuto", this.pedalState.sostenuto);
        syncLed("#led-soft", this.pedalState.soft);
    }
}
