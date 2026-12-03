import {
    DEFAULT_AUDIO,
    DEFAULT_MIDI,
    DEFAULT_UI,
    KEYBOARD_PRESETS,
    POLYPHONY_OPTIONS,
    TIMBRE_OPTIONS,
    getPresetById,
} from "../config.js";
import { clampMidi, $ } from "../utils/helpers.js";
import { midiNoteToName, noteNameToMidi } from "../utils/notes.js";
import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { createProfile, deviceFingerprint, deviceProfiles } from "../storage/device-profiles.js";

export class SettingsView {
    constructor({ appState, midiManager, notifications }) {
        this.appState = appState;
        this.midi = midiManager;
        this.notifications = notifications;
        this.#bindTabs();
        this.#bindModal();
        this.#bindFields();
        eventBus.on("settings:change", () => this.syncFromState());
        eventBus.on("i18n:change", () => this.syncFromState());
        this.syncFromState();
    }

    #bindModal() {
        this.modal = $("#modal-settings");
        $("#btn-open-settings").addEventListener("click", () => this.open());
        $("#btn-close-settings").addEventListener("click", () => this.close());
        this.modal.addEventListener("click", (e) => {
            if (e.target === this.modal) this.close();
        });
        eventBus.on("ui:open-settings", () => this.open());
        eventBus.on("ui:close-modals", () => this.close());
    }

    open() {
        this.modal.hidden = false;
        this.syncFromState();
    }

    close() {
        this.modal.hidden = true;
    }

    #bindTabs() {
        document.querySelectorAll("[data-settings-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = btn.dataset.settingsTab;
                document.querySelectorAll("[data-settings-tab]").forEach((b) => b.classList.toggle("is-active", b === btn));
                document.querySelectorAll("[data-settings-panel]").forEach((p) => {
                    p.hidden = p.dataset.settingsPanel !== id;
                });
            });
        });
    }

    #bindFields() {
        $("#setting-language").addEventListener("change", async (e) => {
            await i18n.setLanguage(e.target.value);
            this.appState.settings.language = i18n.getLanguage();
            eventBus.emit("i18n:change", i18n.getLanguage());
            this.notifications.show({ key: "notify.languageChanged" });
        });
        $("#setting-theme").addEventListener("change", (e) => {
            this.appState.set("theme", e.target.value);
            eventBus.emit("theme:change", e.target.value);
        });
        $("#setting-start-panel").addEventListener("change", (e) => this.appState.set("ui.startPanel", e.target.value));
        $("#setting-thru").addEventListener("change", (e) => this.appState.set("midi.thru", e.target.checked));
        $("#setting-sysex").addEventListener("change", async (e) => {
            this.appState.set("midi.sysex", e.target.checked);
            await this.midi.connect({ sysex: e.target.checked });
        });
        $("#setting-channel").addEventListener("change", (e) => {
            const v = e.target.value;
            this.appState.set("midi.channel", v === "omni" ? "omni" : Number(v));
        });
        $("#setting-velocity-curve").addEventListener("change", (e) => this.appState.set("midi.velocityCurve", e.target.value));
        $("#setting-fixed-velocity").addEventListener("input", (e) => this.appState.set("midi.fixedVelocity", Number(e.target.value)));
        $("#setting-pb-range").addEventListener("change", (e) => this.appState.set("midi.pitchBendRange", Number(e.target.value)));
        $("#setting-preset").addEventListener("change", (e) => this.#applyPreset(e.target.value));
        $("#setting-min-note").addEventListener("change", (e) => this.#setRange("min", e.target.value));
        $("#setting-max-note").addEventListener("change", (e) => this.#setRange("max", e.target.value));
        $("#setting-min-name").addEventListener("change", (e) => {
            const n = noteNameToMidi(e.target.value);
            if (n != null) this.#setRange("min", n);
        });
        $("#setting-max-name").addEventListener("change", (e) => {
            const n = noteNameToMidi(e.target.value);
            if (n != null) this.#setRange("max", n);
        });
        $("#setting-transpose").addEventListener("input", (e) => this.appState.set("ui.transpose", Number(e.target.value)));
        $("#setting-display-mode").addEventListener("change", (e) => this.appState.set("ui.displayMode", e.target.value));
        $("#setting-display-min").addEventListener("change", (e) => this.#setDisplayRange("min", e.target.value));
        $("#setting-display-max").addEventListener("change", (e) => this.#setDisplayRange("max", e.target.value));
        $("#setting-base-note").addEventListener("change", (e) => this.appState.set("ui.baseNote", clampMidi(e.target.value)));
        $("#setting-computer-velocity").addEventListener("input", (e) => this.appState.set("ui.computerVelocity", Number(e.target.value)));
        $("#setting-timbre").addEventListener("change", (e) => this.appState.set("audio.timbre", e.target.value));
        $("#setting-volume").addEventListener("input", (e) => this.appState.set("audio.masterVolume", Number(e.target.value)));
        $("#setting-attack").addEventListener("input", (e) => this.appState.set("audio.attack", Number(e.target.value)));
        $("#setting-decay").addEventListener("input", (e) => this.appState.set("audio.decay", Number(e.target.value)));
        $("#setting-sustain").addEventListener("input", (e) => this.appState.set("audio.sustain", Number(e.target.value)));
        $("#setting-release").addEventListener("input", (e) => this.appState.set("audio.release", Number(e.target.value)));
        $("#setting-reverb").addEventListener("input", (e) => this.appState.set("audio.reverb", Number(e.target.value)));
        $("#setting-polyphony").addEventListener("change", (e) => this.appState.set("audio.polyphony", Number(e.target.value)));
        $("#setting-debug").addEventListener("change", (e) => this.appState.set("ui.debugLogging", e.target.checked));
        $("#btn-save-profile").addEventListener("click", () => this.saveProfile());
        $("#btn-reset-settings").addEventListener("click", () => this.resetDefaults());
        $("#btn-detect-range").addEventListener("click", () => eventBus.emit("detect:start"));
    }

    syncFromState() {
        const s = this.appState.settings;
        this.#fillPresets();
        this.#fillPolyphony();
        this.#fillTimbres();
        $("#setting-language").value = i18n.getLanguage();
        $("#setting-theme").value = s.theme;
        const startPref = s.ui.startPanel || s.ui.panel || "monitor";
        $("#setting-start-panel").value = startPref === "settings" ? "monitor" : startPref;
        $("#setting-thru").checked = s.midi.thru;
        $("#setting-sysex").checked = s.midi.sysex;
        $("#setting-channel").value = String(s.midi.channel);
        $("#setting-velocity-curve").value = s.midi.velocityCurve;
        $("#setting-fixed-velocity").value = s.midi.fixedVelocity;
        $("#setting-fixed-velocity").disabled = s.midi.velocityCurve !== "fixed";
        $("#setting-fixed-velocity-value").textContent = String(s.midi.fixedVelocity);
        $("#setting-pb-range").value = String(s.midi.pitchBendRange);
        $("#setting-preset").value = s.ui.presetId;
        $("#setting-min-note").value = s.ui.minNote;
        $("#setting-max-note").value = s.ui.maxNote;
        $("#setting-min-name").value = midiNoteToName(s.ui.minNote);
        $("#setting-max-name").value = midiNoteToName(s.ui.maxNote);
        $("#setting-transpose").value = s.ui.transpose;
        $("#setting-transpose-value").textContent = (s.ui.transpose > 0 ? "+" : "") + s.ui.transpose;
        $("#setting-display-mode").value = s.ui.displayMode;
        $("#setting-display-min").value = s.ui.customDisplayMin;
        $("#setting-display-max").value = s.ui.customDisplayMax;
        const customDisplay = s.ui.displayMode === "custom";
        $("#setting-display-min").disabled = !customDisplay;
        $("#setting-display-max").disabled = !customDisplay;
        $("#setting-base-note").value = s.ui.baseNote;
        $("#setting-base-name").textContent = midiNoteToName(s.ui.baseNote);
        $("#setting-computer-velocity").value = s.ui.computerVelocity;
        $("#setting-computer-velocity-value").textContent = String(s.ui.computerVelocity);
        $("#setting-timbre").value = s.audio.timbre || "piano";
        $("#setting-volume").value = s.audio.masterVolume;
        $("#setting-volume-value").textContent = `${Math.round(s.audio.masterVolume * 100)}%`;
        $("#setting-attack").value = s.audio.attack;
        $("#setting-attack-value").textContent = s.audio.attack < 0.1
            ? `${Math.round(s.audio.attack * 1000)}ms`
            : `${s.audio.attack.toFixed(2)}s`;
        $("#setting-decay").value = s.audio.decay;
        $("#setting-decay-value").textContent = `${Number(s.audio.decay).toFixed(2)}s`;
        $("#setting-sustain").value = s.audio.sustain;
        $("#setting-sustain-value").textContent = `${Math.round(s.audio.sustain * 100)}%`;
        $("#setting-release").value = s.audio.release;
        $("#setting-release-value").textContent = `${Number(s.audio.release).toFixed(2)}s`;
        const reverb = s.audio.reverb ?? 0.22;
        $("#setting-reverb").value = reverb;
        $("#setting-reverb-value").textContent = `${Math.round((reverb / 0.6) * 100)}%`;
        $("#setting-polyphony").value = String(s.audio.polyphony);
        $("#setting-debug").checked = s.ui.debugLogging;
    }

    #fillPresets() {
        const el = $("#setting-preset");
        const current = this.appState.settings.ui.presetId;
        el.innerHTML = "";
        KEYBOARD_PRESETS.forEach((p) => {
            const opt = document.createElement("option");
            opt.value = p.id;
            opt.textContent = p.id === "custom"
                ? i18n.t("toolbar.custom")
                : `${p.keyCount} · ${midiNoteToName(p.minNote)}–${midiNoteToName(p.maxNote)}`;
            el.append(opt);
        });
        el.value = current;
    }

    #fillPolyphony() {
        const el = $("#setting-polyphony");
        if (!el.options.length) {
            POLYPHONY_OPTIONS.forEach((n) => {
                const opt = document.createElement("option");
                opt.value = String(n);
                opt.textContent = String(n);
                el.append(opt);
            });
        }
        el.value = String(this.appState.settings.audio.polyphony);
    }

    #fillTimbres() {
        const el = $("#setting-timbre");
        if (!el) return;
        const current = this.appState.settings.audio.timbre || "piano";
        el.innerHTML = "";
        TIMBRE_OPTIONS.forEach((t) => {
            const opt = document.createElement("option");
            opt.value = t;
            opt.textContent = i18n.t(`timbre.${t}`);
            el.append(opt);
        });
        el.value = current;
    }

    #applyPreset(id) {
        const preset = getPresetById(id);
        if (id !== "custom") {
            this.appState.patch({ presetId: id, minNote: preset.minNote, maxNote: preset.maxNote }, "ui");
        } else {
            this.appState.set("ui.presetId", id);
        }
    }

    #setRange(which, value) {
        const midi = clampMidi(value);
        if (which === "min") {
            if (midi > this.appState.settings.ui.maxNote) {
                this.notifications.show({ type: "error", key: "errors.invalidRange" });
                this.syncFromState();
                return;
            }
            this.appState.patch({ minNote: midi, presetId: "custom" }, "ui");
        } else {
            if (midi < this.appState.settings.ui.minNote) {
                this.notifications.show({ type: "error", key: "errors.invalidRange" });
                this.syncFromState();
                return;
            }
            this.appState.patch({ maxNote: midi, presetId: "custom" }, "ui");
        }
    }

    #setDisplayRange(which, value) {
        const midi = clampMidi(value);
        if (which === "min") {
            if (midi > this.appState.settings.ui.customDisplayMax) {
                this.notifications.show({ type: "error", key: "errors.invalidRange" });
                this.syncFromState();
                return;
            }
            this.appState.set("ui.customDisplayMin", midi);
        } else {
            if (midi < this.appState.settings.ui.customDisplayMin) {
                this.notifications.show({ type: "error", key: "errors.invalidRange" });
                this.syncFromState();
                return;
            }
            this.appState.set("ui.customDisplayMax", midi);
        }
    }

    async saveProfile() {
        const ui = this.appState.settings.ui;
        const midi = this.appState.settings.midi;
        const inputId = midi.inputId;
        const input = inputId && inputId !== "all" ? this.midi.inputs.get(inputId) : null;
        const profile = createProfile({
            id: input ? `midi:${input.id}` : "local:display",
            fingerprint: input ? deviceFingerprint(input) : "local:display",
            name: input?.name || "KeyFlow",
            manufacturer: input?.manufacturer || "",
            type: input ? "midi-input" : "local",
            minNote: ui.minNote,
            maxNote: ui.maxNote,
            transpose: ui.transpose,
            velocityCurve: midi.velocityCurve,
            fixedVelocity: midi.fixedVelocity,
            pitchBendRange: midi.pitchBendRange,
        });
        await deviceProfiles.save(profile);
        this.notifications.show({ key: "notify.profileSaved" });
    }

    resetDefaults() {
        this.appState.patch({ ...DEFAULT_UI }, "ui");
        this.appState.patch({ ...DEFAULT_MIDI }, "midi");
        this.appState.patch({ ...DEFAULT_AUDIO }, "audio");
        this.syncFromState();
        this.notifications.show({ key: "notify.settingsSaved" });
    }
}
