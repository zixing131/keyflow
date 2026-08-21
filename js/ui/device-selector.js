import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { $ } from "../utils/helpers.js";

export class DeviceSelector {
    constructor({ midiManager, appState }) {
        this.midi = midiManager;
        this.appState = appState;
        this.inputEl = $("#select-midi-input");
        this.outputEl = $("#select-midi-output");
        this.statusEl = $("#midi-status");
        this.connectBtn = $("#btn-connect-midi");

        this.connectBtn.addEventListener("click", () => this.midi.connect());
        this.inputEl.addEventListener("change", () => this.midi.setInputId(this.inputEl.value));
        this.outputEl.addEventListener("change", () => this.midi.setOutputId(this.outputEl.value));

        eventBus.on("midi:ports", () => this.render());
        eventBus.on("midi:status", () => this.renderStatus());
        eventBus.on("i18n:change", () => this.render());
    }

    render() {
        const inputs = this.midi.getInputs();
        const outputs = this.midi.getOutputs();
        const inputId = this.appState.settings.midi.inputId;
        const outputId = this.appState.settings.midi.outputId;

        this.inputEl.innerHTML = "";
        this.inputEl.append(
            option("all", i18n.t("midi.allInputs")),
            option("", i18n.t("midi.none")),
            ...inputs.map((p) => option(p.id, portLabel(p))),
        );
        this.inputEl.value = inputId;
        if (this.inputEl.value !== String(inputId)) this.inputEl.value = "all";

        this.outputEl.innerHTML = "";
        this.outputEl.append(
            option("", i18n.t("midi.none")),
            ...outputs.map((p) => option(p.id, portLabel(p))),
        );
        this.outputEl.value = outputs.some((p) => p.id === outputId) ? outputId : "";
        this.renderStatus();
    }

    renderStatus() {
        const status = this.midi.status;
        const el = this.statusEl;
        el.classList.remove("is-ok", "is-warn", "is-bad");
        if (status === "ready") {
            el.classList.add("is-ok");
            el.textContent = i18n.t("midi.ready");
        } else if (status === "unsupported") {
            el.classList.add("is-warn");
            el.textContent = i18n.t("midi.unsupported");
        } else if (status === "denied") {
            el.classList.add("is-bad");
            el.textContent = i18n.t("midi.denied");
        } else if (status === "failed") {
            el.classList.add("is-bad");
            el.textContent = i18n.t("midi.failed");
        } else {
            el.textContent = this.midi.supported ? i18n.t("midi.connect") : i18n.t("midi.unsupported");
        }
    }
}

function option(value, label) {
    const el = document.createElement("option");
    el.value = value;
    el.textContent = label;
    return el;
}

function portLabel(port) {
    const man = port.manufacturer ? `${port.manufacturer} · ` : "";
    return `${man}${port.name || port.id}`;
}
