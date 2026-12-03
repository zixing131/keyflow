import { MONITOR_MAX_ROWS, SOURCE_SCORE } from "../config.js";
import { eventBus } from "../utils/events.js";
import { bytesToHex, downloadText, formatTime, $ } from "../utils/helpers.js";
import { midiNoteToName } from "../utils/notes.js";
import { i18n } from "../i18n/i18n.js";
import { EVENT_TYPES } from "../midi/midi-utils.js";

const FILTERS = ["notes", "cc", "pitchBend", "aftertouch", "program", "sysex", "system", "score"];

export class MidiMonitor {
    constructor({ appState, notifications }) {
        this.appState = appState;
        this.notifications = notifications;
        this.paused = false;
        this.dirty = false;
        this.rows = [];
        this.pending = [];
        this.raf = 0;
        this.panel = document.querySelector('[data-workspace-panel="monitor"]');
        this.tbody = $("#monitor-body");
        this.empty = $("#monitor-empty");
        this.filters = {
            notes: true,
            cc: true,
            pitchBend: true,
            aftertouch: true,
            program: true,
            sysex: true,
            system: true,
            score: true,
            channel: "all",
        };

        $("#btn-monitor-pause").addEventListener("click", () => this.togglePause());
        $("#btn-monitor-clear").addEventListener("click", () => this.clear());
        $("#btn-monitor-copy").addEventListener("click", () => this.copy());
        $("#btn-monitor-export").addEventListener("click", () => this.exportText());
        $("#monitor-filter-channel").addEventListener("change", (e) => {
            this.filters.channel = e.target.value;
            this.#rerender();
        });
        FILTERS.forEach((name) => {
            const el = $(`#filter-${name}`);
            if (!el) return;
            el.checked = true;
            el.addEventListener("change", () => {
                this.filters[name] = el.checked;
                this.#rerender();
            });
        });

        eventBus.on("midi:event", (ev) => this.push(ev));
        eventBus.on("i18n:change", () => {
            const btn = $("#btn-monitor-pause");
            if (btn) btn.textContent = i18n.t(this.paused ? "monitor.resume" : "monitor.pause");
            this.#rerender();
        });
        eventBus.on("ui:panel-shown", (id) => {
            if (id === "monitor" && this.dirty) {
                this.dirty = false;
                this.#rerender();
            }
        });
    }

    push(event) {
        if (this.paused) return;
        this.pending.push(event);
        if (!this.raf) this.raf = requestAnimationFrame(() => this.#flush());
    }

    togglePause() {
        this.paused = !this.paused;
        const btn = $("#btn-monitor-pause");
        btn.textContent = i18n.t(this.paused ? "monitor.resume" : "monitor.pause");
    }

    clear() {
        this.rows = [];
        this.pending = [];
        this.dirty = false;
        this.#rerender();
    }

    async copy() {
        const text = this.#asText();
        try {
            await navigator.clipboard.writeText(text);
            this.notifications.show({ key: "monitor.copied" });
        } catch {
            this.notifications.show({ type: "error", key: "errors.clipboardFailed" });
        }
    }

    exportText() {
        downloadText(`keyflow-monitor-${Date.now()}.txt`, this.#asText());
    }

    #flush() {
        this.raf = 0;
        if (!this.pending.length) return;
        const batch = this.pending.reverse();
        this.pending = [];
        this.rows = batch.concat(this.rows).slice(0, MONITOR_MAX_ROWS);

        if (this.panel?.hidden) {
            this.dirty = true;
            return;
        }
        const matched = batch.filter((ev) => this.#matches(ev));
        if (!matched.length) return;
        const frag = document.createDocumentFragment();
        for (const ev of matched) frag.appendChild(this.#row(ev));
        this.tbody.prepend(frag);
        while (this.tbody.children.length > MONITOR_MAX_ROWS) {
            this.tbody.lastElementChild?.remove();
        }
        this.empty.hidden = this.tbody.children.length > 0;
    }

    #matches(event) {
        if (!this.filters.score && event.sourceId === SOURCE_SCORE) return false;
        if (this.filters.channel !== "all" && String(event.channel) !== this.filters.channel) return false;
        switch (event.type) {
            case EVENT_TYPES.NOTE_ON:
            case EVENT_TYPES.NOTE_OFF:
                return this.filters.notes;
            case EVENT_TYPES.CONTROL_CHANGE:
                return this.filters.cc;
            case EVENT_TYPES.PITCH_BEND:
                return this.filters.pitchBend;
            case EVENT_TYPES.CHANNEL_PRESSURE:
            case EVENT_TYPES.POLY_AFTERTOUCH:
                return this.filters.aftertouch;
            case EVENT_TYPES.PROGRAM_CHANGE:
                return this.filters.program;
            case EVENT_TYPES.SYSEX:
                return this.filters.sysex;
            case EVENT_TYPES.SYSTEM:
                return this.filters.system;
            default:
                return true;
        }
    }

    #rerender() {
        if (this.panel?.hidden) {
            this.dirty = true;
            return;
        }
        this.dirty = false;
        const visible = this.rows.filter((r) => this.#matches(r));
        this.empty.hidden = visible.length > 0;
        this.tbody.replaceChildren(...visible.map((ev) => this.#row(ev)));
    }

    #row(event) {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td>${formatTime(event.timestamp)}</td>
            <td>${escapeHtml(sourceLabel(event))}</td>
            <td>${event.channel == null ? "—" : event.channel + 1}</td>
            <td>${escapeHtml(i18n.t(`midiTypes.${event.type}`))}</td>
            <td>${escapeHtml(formatData(event))}</td>
            <td class="mono">${escapeHtml(bytesToHex(event.raw || []))}</td>`;
        return tr;
    }

    #asText() {
        const header = ["TIME", "DEVICE", "CH", "TYPE", "DATA", "RAW"].join("\t");
        const lines = this.rows.filter((r) => this.#matches(r)).map((ev) => [
            formatTime(ev.timestamp),
            sourceLabel(ev),
            ev.channel == null ? "-" : ev.channel + 1,
            ev.type,
            formatData(ev),
            bytesToHex(ev.raw || []),
        ].join("\t"));
        return [header, ...lines].join("\n");
    }
}

function sourceLabel(event) {
    if (event.sourceLabel) return event.sourceLabel;
    const id = event.sourceId || "";
    if (id === "keyboard") return i18n.t("sources.keyboard");
    if (id === "pointer") return i18n.t("sources.pointer");
    if (id === "simulator") return i18n.t("sources.simulator");
    if (id === SOURCE_SCORE) return i18n.t("sources.score");
    return id || i18n.t("sources.unknown");
}

function formatData(event) {
    switch (event.type) {
        case EVENT_TYPES.NOTE_ON:
            return `${midiNoteToName(event.note)}  Vel ${event.velocity}`;
        case EVENT_TYPES.NOTE_OFF:
            return `${midiNoteToName(event.note)}${event.velocity ? `  Vel ${event.velocity}` : ""}`;
        case EVENT_TYPES.CONTROL_CHANGE: {
            const name = event.ccKey ? i18n.t(event.ccKey) : `CC ${event.controller}`;
            return `${name}  ${event.controller} ${event.value}`;
        }
        case EVENT_TYPES.PITCH_BEND:
            return `${event.rawValue}  (${event.normalizedValue >= 0 ? "+" : ""}${event.normalizedValue.toFixed(3)})`;
        case EVENT_TYPES.PROGRAM_CHANGE:
            return String(event.program);
        case EVENT_TYPES.CHANNEL_PRESSURE:
            return String(event.pressure);
        case EVENT_TYPES.POLY_AFTERTOUCH:
            return `${midiNoteToName(event.note)}  ${event.pressure}`;
        case EVENT_TYPES.SYSEX:
            return bytesToHex(event.raw || []);
        default:
            return bytesToHex(event.raw || []);
    }
}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
}
