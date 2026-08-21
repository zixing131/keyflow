const SUPPORTED = ["zh-CN", "en-US"];
const STORAGE_KEY = "keyflow.language";

function isSimplifiedChinese(tag) {
    if (!tag) return false;
    const l = String(tag).toLowerCase().replace("_", "-");
    return (
        l === "zh" ||
        l.startsWith("zh-cn") ||
        l.startsWith("zh-sg") ||
        l.includes("hans") ||
        l === "zh-hans"
    );
}

export function detectLanguage() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (SUPPORTED.includes(saved)) return saved;
    } catch (err) {
        console.warn("[KeyFlow] language storage unavailable", err);
    }

    const candidates = [];
    if (typeof navigator !== "undefined") {
        if (Array.isArray(navigator.languages)) candidates.push(...navigator.languages);
        if (navigator.language) candidates.push(navigator.language);
    }
    for (const tag of candidates) {
        if (isSimplifiedChinese(tag)) return "zh-CN";
    }
    return "en-US";
}

function lookup(dict, key) {
    if (!dict) return undefined;
    return key.split(".").reduce((acc, part) => (acc == null ? acc : acc[part]), dict);
}

function interpolate(template, vars) {
    if (!vars) return template;
    return String(template).replace(/\{(\w+)\}/g, (_, name) => (
        vars[name] == null ? `{${name}}` : String(vars[name])
    ));
}

class I18n {
    constructor() {
        this.language = "en-US";
        this.dictionaries = {};
        this.ready = false;
    }

    async init(preferred) {
        this.language = SUPPORTED.includes(preferred) ? preferred : detectLanguage();
        await Promise.all(SUPPORTED.map((lang) => this.#load(lang)));
        this.ready = true;
        this.#persist();
        this.#syncDocument();
        return this.language;
    }

    async #load(lang) {
        if (this.dictionaries[lang]) return;
        const url = new URL(`../../locales/${lang}.json`, import.meta.url);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to load locale ${lang}: ${res.status}`);
        this.dictionaries[lang] = await res.json();
    }

    t(key, vars) {
        const primary = lookup(this.dictionaries[this.language], key);
        const fallback = lookup(this.dictionaries["en-US"], key);
        const text = primary ?? fallback ?? key;
        return interpolate(text, vars);
    }

    getLanguage() {
        return this.language;
    }

    async setLanguage(lang) {
        const next = SUPPORTED.includes(lang) ? lang : "en-US";
        if (!this.dictionaries[next]) await this.#load(next);
        this.language = next;
        this.#persist();
        this.#syncDocument();
        this.updateDOM();
        return this.language;
    }

    updateDOM(root = document) {
        root.querySelectorAll("[data-i18n]").forEach((el) => {
            if (el.children.length) return;
            el.textContent = this.t(el.getAttribute("data-i18n"));
        });
        root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
            el.setAttribute("placeholder", this.t(el.getAttribute("data-i18n-placeholder")));
        });
        root.querySelectorAll("[data-i18n-title]").forEach((el) => {
            el.setAttribute("title", this.t(el.getAttribute("data-i18n-title")));
        });
        root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
            el.setAttribute("aria-label", this.t(el.getAttribute("data-i18n-aria")));
        });
        this.#syncDocument();
    }

    #persist() {
        try {
            localStorage.setItem(STORAGE_KEY, this.language);
        } catch (err) {
            console.warn("[KeyFlow] cannot persist language", err);
        }
    }

    #syncDocument() {
        if (typeof document !== "undefined") {
            document.documentElement.lang = this.language;
        }
    }
}

export const i18n = new I18n();
