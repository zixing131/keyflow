import { eventBus } from "../utils/events.js";

let media;

function resolvedTheme(theme) {
    if (theme === "light" || theme === "dark") return theme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme) {
    const mode = theme === "light" || theme === "dark" ? theme : "system";
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.themeResolved = resolvedTheme(mode);
}

export function initTheme(theme) {
    applyTheme(theme);
    if (media) media.removeEventListener("change", onScheme);
    media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", onScheme);
}

function onScheme() {
    if (document.documentElement.dataset.theme === "system") {
        applyTheme("system");
        eventBus.emit("theme:resolved", document.documentElement.dataset.themeResolved);
    }
}
