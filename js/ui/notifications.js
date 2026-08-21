import { i18n } from "../i18n/i18n.js";

const MAX = 4;

export class Notifications {
    constructor(root) {
        this.root = root;
    }

    show({ type = "info", key, vars, text, timeout = 3200 }) {
        const el = document.createElement("div");
        el.className = `toast toast-${type}`;
        el.textContent = text || i18n.t(key, vars);
        this.root.appendChild(el);
        while (this.root.children.length > MAX) this.root.firstChild.remove();
        window.setTimeout(() => {
            el.classList.add("toast-out");
            window.setTimeout(() => el.remove(), 280);
        }, timeout);
    }
}
