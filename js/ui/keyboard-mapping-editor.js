import { DEFAULT_KEYBOARD_MAPPING, MAPPING_ACTIONS } from "../config.js";
import { clone, downloadText, readFileAsText, $ } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { storage } from "../storage/storage.js";

export class KeyboardMappingEditor {
    constructor({ appState, keyboardInput, notifications }) {
        this.appState = appState;
        this.keyboardInput = keyboardInput;
        this.notifications = notifications;
        this.body = $("#mapping-body");
        this.bindCode = null;
        this.addType = $("#mapping-add-type");
        this.addOffset = $("#mapping-add-offset");

        MAPPING_ACTIONS.forEach((type) => {
            const opt = document.createElement("option");
            opt.value = type;
            opt.dataset.i18n = `actions.${type}`;
            opt.textContent = i18n.t(`actions.${type}`);
            this.addType.append(opt);
        });

        $("#mapping-add").addEventListener("click", () => this.add());
        $("#mapping-reset").addEventListener("click", () => this.reset());
        $("#mapping-export").addEventListener("click", () => this.exportJson());
        $("#mapping-import-file").addEventListener("change", (e) => this.importJson(e));
        $("#mapping-import").addEventListener("click", () => $("#mapping-import-file").click());

        eventBus.on("mapping:capture", ({ code }) => this.#capture(code));
        eventBus.on("i18n:change", () => this.render());
        this.render();
    }

    render() {
        const mapping = this.appState.settings.keyboardMapping;
        this.body.replaceChildren();
        Object.entries(mapping).forEach(([code, action]) => {
            this.body.append(this.#row(code, action));
        });
        i18n.updateDOM(this.body);
    }

    add() {
        const type = this.addType.value;
        const action = { type };
        if (type === "noteOffset") action.offset = Number(this.addOffset.value) || 0;
        const code = `Unbound${Date.now()}`;
        this.appState.settings.keyboardMapping[code] = action;
        this.#save();
        this.render();
        this.startBind(code);
    }

    reset() {
        this.appState.settings.keyboardMapping = clone(DEFAULT_KEYBOARD_MAPPING);
        this.#save();
        this.render();
        this.notifications.show({ key: "mapping.reset" });
    }

    exportJson() {
        downloadText("keyflow-keyboard-mapping.json", JSON.stringify(this.appState.settings.keyboardMapping, null, 2), "application/json");
    }

    async importJson(event) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        try {
            const text = await readFileAsText(file);
            const parsed = JSON.parse(text);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
            this.appState.settings.keyboardMapping = parsed;
            this.#save();
            this.render();
            this.notifications.show({ key: "notify.imported" });
        } catch (err) {
            console.error("[KeyFlow] mapping import failed", err);
            this.notifications.show({ type: "error", key: "notify.invalidFile" });
        }
    }

    startBind(code) {
        this.bindCode = code;
        this.keyboardInput.waitingBind = true;
        this.render();
    }

    #capture(code) {
        if (!this.bindCode) return;
        const mapping = this.appState.settings.keyboardMapping;
        const action = mapping[this.bindCode];
        delete mapping[this.bindCode];
        mapping[code] = action;
        this.bindCode = null;
        this.keyboardInput.waitingBind = false;
        this.#save();
        this.render();
        this.notifications.show({ key: "notify.mappingSaved" });
    }

    #row(code, action) {
        const tr = document.createElement("tr");
        const waiting = this.bindCode === code;
        tr.innerHTML = `
            <td>${i18n.t(`actions.${action.type}`)}${action.type === "noteOffset" ? ` (${action.offset ?? 0})` : ""}</td>
            <td class="mono">${waiting ? i18n.t("mapping.waiting") : code}</td>
            <td>
                <button type="button" class="btn btn-small" data-bind>${i18n.t("mapping.bind")}</button>
                <button type="button" class="btn btn-small btn-ghost" data-del>${i18n.t("mapping.delete")}</button>
            </td>`;
        tr.querySelector("[data-bind]").addEventListener("click", () => this.startBind(code));
        tr.querySelector("[data-del]").addEventListener("click", () => {
            delete this.appState.settings.keyboardMapping[code];
            this.#save();
            this.render();
        });
        return tr;
    }

    #save() {
        storage.saveKeyboardMapping(this.appState.settings.keyboardMapping);
        eventBus.emit("settings:change", {
            path: "keyboardMapping",
            value: this.appState.settings.keyboardMapping,
            settings: this.appState.settings,
        });
    }
}
