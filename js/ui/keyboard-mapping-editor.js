import { DEFAULT_KEYBOARD_MAPPING, MAPPING_ACTIONS } from "../config.js";
import { clone, downloadText, readFileAsText, $ } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { i18n } from "../i18n/i18n.js";
import { storage } from "../storage/storage.js";

const VALID_ACTIONS = new Set(MAPPING_ACTIONS);

function sanitizeMapping(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const clean = {};
    for (const [code, action] of Object.entries(raw)) {
        if (typeof code !== "string" || !code || code.length > 48) return null;
        if (!action || typeof action !== "object" || Array.isArray(action)) return null;
        if (typeof action.type !== "string" || !VALID_ACTIONS.has(action.type)) return null;
        const entry = { type: action.type };
        if (action.type === "noteOffset") {
            const offset = Number(action.offset);
            if (!Number.isFinite(offset)) return null;
            entry.offset = Math.round(offset);
        }
        clean[code] = entry;
    }
    return clean;
}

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

        this.addType.addEventListener("change", () => this.#syncOffsetField());
        this.#syncOffsetField();

        $("#mapping-add").addEventListener("click", () => this.add());
        $("#mapping-reset").addEventListener("click", () => this.reset());
        $("#mapping-export").addEventListener("click", () => this.exportJson());
        $("#mapping-import-file").addEventListener("change", (e) => this.importJson(e));
        $("#mapping-import").addEventListener("click", () => $("#mapping-import-file").click());

        eventBus.on("mapping:capture", ({ code }) => this.#capture(code));
        eventBus.on("mapping:cancel", () => this.cancelBind());
        eventBus.on("i18n:change", () => this.render());
        this.render();
    }

    render() {
        const mapping = this.appState.settings.keyboardMapping;
        this.body.replaceChildren();
        Object.entries(mapping).forEach(([code, action]) => {
            if (!action || typeof action !== "object") return;
            this.body.append(this.#row(code, action));
        });
        i18n.updateDOM(this.body);
    }

    add() {
        const type = this.addType.value;
        const action = { type };
        if (type === "noteOffset") action.offset = Math.round(Number(this.addOffset.value) || 0);
        const code = `Unbound${Date.now()}`;
        this.appState.settings.keyboardMapping[code] = action;
        this.#save();
        this.render();
        this.startBind(code);
    }

    reset() {
        this.cancelBind();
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
            const clean = sanitizeMapping(parsed);
            if (!clean) throw new Error("invalid");
            this.cancelBind();
            this.appState.settings.keyboardMapping = clean;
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

    cancelBind() {
        if (!this.bindCode && !this.keyboardInput.waitingBind) return;
        this.bindCode = null;
        this.keyboardInput.waitingBind = false;
        this.render();
    }

    #syncOffsetField() {
        const isNote = this.addType.value === "noteOffset";
        this.addOffset.disabled = !isNote;
        this.addOffset.closest(".field").hidden = !isNote;
    }

    #capture(code) {
        if (!this.bindCode) {
            this.keyboardInput.waitingBind = false;
            return;
        }
        const mapping = this.appState.settings.keyboardMapping;
        const action = mapping[this.bindCode];
        if (!action) {
            this.cancelBind();
            return;
        }
        const overwritten = code !== this.bindCode && Boolean(mapping[code]);
        delete mapping[this.bindCode];
        mapping[code] = action;
        this.bindCode = null;
        this.keyboardInput.waitingBind = false;
        this.#save();
        this.render();
        this.notifications.show(overwritten
            ? { type: "warn", key: "mapping.rebound", vars: { key: code } }
            : { key: "notify.mappingSaved" });
    }

    #row(code, action) {
        const tr = document.createElement("tr");
        const waiting = this.bindCode === code;

        const actionTd = document.createElement("td");
        actionTd.textContent = `${i18n.t(`actions.${action.type}`)}${action.type === "noteOffset" ? ` (${action.offset ?? 0})` : ""}`;

        const keyTd = document.createElement("td");
        keyTd.className = "mono";
        keyTd.textContent = waiting ? i18n.t("mapping.waiting") : code;

        const opsTd = document.createElement("td");
        const bindBtn = document.createElement("button");
        bindBtn.type = "button";
        bindBtn.className = "btn btn-small";
        bindBtn.textContent = i18n.t("mapping.bind");
        bindBtn.addEventListener("click", () => this.startBind(code));

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-small btn-ghost";
        delBtn.textContent = i18n.t("mapping.delete");
        delBtn.addEventListener("click", () => {
            if (this.bindCode === code) {
                this.bindCode = null;
                this.keyboardInput.waitingBind = false;
            }
            delete this.appState.settings.keyboardMapping[code];
            this.#save();
            this.render();
        });

        opsTd.append(bindBtn, " ", delBtn);
        tr.append(actionTd, keyTd, opsTd);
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
