import { MIDI_NOTE_MAX, MIDI_NOTE_MIN } from "../config.js";

export function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

export function clampMidi(note) {
    const n = Number(note);
    if (!Number.isFinite(n)) return MIDI_NOTE_MIN;
    return clamp(Math.round(n), MIDI_NOTE_MIN, MIDI_NOTE_MAX);
}

export function clampVelocity(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return clamp(Math.round(n), 0, 127);
}

export function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

export function deepMerge(target, source) {
    if (!source || typeof source !== "object") return target;
    for (const [key, value] of Object.entries(source)) {
        if (
            value &&
            typeof value === "object" &&
            !Array.isArray(value) &&
            target[key] &&
            typeof target[key] === "object" &&
            !Array.isArray(target[key])
        ) {
            deepMerge(target[key], value);
        } else if (value !== undefined) {
            target[key] = value;
        }
    }
    return target;
}

export function debounce(fn, ms) {
    let timer = 0;
    return (...args) => {
        clearTimeout(timer);
        timer = window.setTimeout(() => fn(...args), ms);
    };
}

export function $(selector, root = document) {
    return root.querySelector(selector);
}

export function $$(selector, root = document) {
    return [...root.querySelectorAll(selector)];
}

const NON_TEXT_INPUT_TYPES = new Set([
    "button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);

export function isEditableTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    const tag = target.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") {
        const type = (target.getAttribute("type") || "text").toLowerCase();
        return !NON_TEXT_INPUT_TYPES.has(type);
    }
    if (target.isContentEditable) return true;
    return Boolean(target.closest("[contenteditable='true']"));
}

export function bytesToHex(bytes) {
    return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
        .join(" ");
}

export function parseHexBytes(text) {
    const clean = String(text || "")
        .replace(/[^0-9a-fA-F]/g, "");
    if (!clean.length || clean.length % 2 !== 0) return null;
    const out = [];
    for (let i = 0; i < clean.length; i += 2) {
        out.push(parseInt(clean.slice(i, i + 2), 16));
    }
    return out;
}

export function downloadText(filename, text, mime = "text/plain") {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

export function readFileAsText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file);
    });
}

export function getByPath(obj, path) {
    return path.split(".").reduce((acc, key) => (acc == null ? acc : acc[key]), obj);
}

export function setByPath(obj, path, value) {
    const parts = path.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i += 1) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") {
            cur[parts[i]] = {};
        }
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
    return obj;
}

export function formatTime(ms) {
    return (ms / 1000).toFixed(3);
}

export function applyVelocityCurve(velocity, curve, fixedVelocity = 100) {
    const v = clampVelocity(velocity);
    if (v <= 0) return 0;
    let out;
    switch (curve) {
        case "soft":
            out = Math.round(127 * (v / 127) ** 1.6);
            break;
        case "hard":
            out = Math.round(127 * (v / 127) ** 0.55);
            break;
        case "fixed":
            out = fixedVelocity || 100;
            break;
        default:
            out = v;
            break;
    }
    return clamp(clampVelocity(out), 1, 127);
}

export function unique(list) {
    return [...new Set(list)];
}

/** Map viewport X to the element's local horizontal coordinate. */
export function pointerLocalX(el, clientX) {
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return ((clientX - rect.left) / Math.max(1, rect.width)) * el.clientWidth;
}
