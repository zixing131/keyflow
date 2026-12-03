import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { midiNoteToName } from "../utils/notes.js";
import { $ } from "../utils/helpers.js";
import { createProfile, deviceProfiles } from "../storage/device-profiles.js";

export class RangeDetect {
    constructor({ router, appState, notifications }) {
        this.router = router;
        this.appState = appState;
        this.notifications = notifications;
        this.modal = $("#modal-detect");
        this.text = $("#detect-text");
        this.result = $("#detect-result");
        this.pending = null;

        $("#btn-detect-cancel").addEventListener("click", () => this.close());
        $("#btn-detect-retry").addEventListener("click", () => this.start());
        $("#btn-detect-save").addEventListener("click", () => this.save());
        this.modal.addEventListener("click", (e) => {
            if (e.target === this.modal) this.close();
        });

        eventBus.on("detect:start", () => this.start());
        eventBus.on("detect:prompt", (p) => this.#prompt(p));
        eventBus.on("detect:complete", (p) => this.#complete(p));
        eventBus.on("ui:close-modals", () => {
            if (!this.modal.hidden) this.close();
        });
    }

    start() {
        this.pending = null;
        this.result.hidden = true;
        $("#btn-detect-save").disabled = true;
        this.modal.hidden = false;
        this.router.startDetect();
        this.#prompt({ step: "low" });
    }

    close() {
        this.router.cancelDetect();
        this.modal.hidden = true;
    }

    async save() {
        if (!this.pending) return;
        this.appState.patch({
            minNote: this.pending.minNote,
            maxNote: this.pending.maxNote,
            presetId: "custom",
        }, "ui");
        const src = this.pending.source;
        const isMidi = Boolean(src?.sourceId?.startsWith("midi:"));
        await deviceProfiles.save(createProfile({
            id: isMidi ? src.sourceId : "local:display",
            fingerprint: isMidi ? (src.fingerprint || src.sourceId) : "local:display",
            name: isMidi ? (src.name || src.sourceId) : "KeyFlow",
            manufacturer: isMidi ? (src.manufacturer || "") : "",
            type: isMidi ? "midi-input" : "local",
            minNote: this.pending.minNote,
            maxNote: this.pending.maxNote,
            transpose: isMidi ? null : this.appState.settings.ui.transpose,
            velocityCurve: this.appState.settings.midi.velocityCurve,
            fixedVelocity: this.appState.settings.midi.fixedVelocity,
            pitchBendRange: this.appState.settings.midi.pitchBendRange,
        }));
        this.notifications.show({
            key: "notify.rangeDetected",
            vars: {
                count: this.pending.keyCount,
                low: midiNoteToName(this.pending.minNote),
                high: midiNoteToName(this.pending.maxNote),
            },
        });
        this.close();
    }

    #prompt(payload) {
        this.text.textContent = i18n.t(payload.step === "high" ? "detect.pressHighest" : "detect.pressLowest");
    }

    #complete(payload) {
        this.pending = payload;
        this.result.hidden = false;
        this.result.textContent = i18n.t("detect.result", {
            count: payload.keyCount,
            low: midiNoteToName(payload.minNote),
            high: midiNoteToName(payload.maxNote),
        });
        $("#btn-detect-save").disabled = false;
    }
}
