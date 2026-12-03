import { i18n } from "./i18n/i18n.js";
import { storage } from "./storage/storage.js";
import { appState } from "./state.js";
import { eventBus } from "./utils/events.js";
import { logger } from "./utils/logger.js";
import { $ } from "./utils/helpers.js";
import { deviceProfiles } from "./storage/device-profiles.js";
import { initTheme, applyTheme } from "./ui/theme.js";
import { Notifications } from "./ui/notifications.js";
import { AudioEngine } from "./audio/audio-engine.js";
import { MidiOutput } from "./midi/midi-output.js";
import { MidiRouter } from "./midi/midi-router.js";
import { MidiManager } from "./midi/midi-manager.js";
import { InputManager } from "./input/input-manager.js";
import { PianoView } from "./ui/piano.js";
import { DeviceSelector } from "./ui/device-selector.js";
import { MidiMonitor } from "./ui/midi-monitor.js";
import { MidiSimulator } from "./ui/midi-simulator.js";
import { KeyboardMappingEditor } from "./ui/keyboard-mapping-editor.js";
import { SettingsView } from "./ui/settings.js";
import { RangeDetect } from "./ui/range-detect.js";
import { Toolbar } from "./ui/toolbar.js";
import { MobilePlay } from "./ui/mobile-play.js";
import { ScorePanel } from "./ui/score-panel.js";

const profileCache = new Map();

function getDeviceProfile(sourceId, fingerprint) {
    return profileCache.get(sourceId) || profileCache.get(fingerprint) || null;
}

function cacheProfile(profile) {
    profileCache.set(profile.id, profile);
    if (profile.fingerprint) profileCache.set(profile.fingerprint, profile);
}

async function loadProfileCache() {
    const profiles = await deviceProfiles.getAll();
    profiles.sort((a, b) => a.updatedAt - b.updatedAt);
    for (const profile of profiles) {
        if (!profileCache.has(profile.id)) cacheProfile(profile);
    }
}

function showPanel(id) {
    if (id === "settings") {
        eventBus.emit("ui:open-settings");
        return;
    }
    document.querySelectorAll("[data-panel]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.panel === id);
    });
    document.querySelectorAll("[data-workspace-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.workspacePanel !== id;
    });
    eventBus.emit("ui:panel-shown", id);
}

function fillChannelSelects() {
    document.querySelectorAll("select[data-channels]").forEach((el) => {
        const prev = el.value;
        const withOmni = el.dataset.channels === "omni";
        const withAll = el.dataset.channels === "all";
        el.innerHTML = "";
        if (withOmni) {
            const o = document.createElement("option");
            o.value = "omni";
            o.textContent = i18n.t("midi.omni");
            el.append(o);
        }
        if (withAll) {
            const o = document.createElement("option");
            o.value = "all";
            o.textContent = i18n.t("monitor.all");
            el.append(o);
        }
        for (let ch = 0; ch < 16; ch += 1) {
            const o = document.createElement("option");
            o.value = String(ch);
            o.textContent = String(ch + 1);
            el.append(o);
        }
        if ([...el.options].some((o) => o.value === prev)) el.value = prev;
    });
}

async function boot() {
    await i18n.init();
    const saved = storage.loadAll();
    saved.language = i18n.getLanguage();
    appState.hydrate(saved);
    initTheme(appState.settings.theme);
    i18n.updateDOM();
    logger.setDebug(appState.settings.ui.debugLogging);
    fillChannelSelects();

    const notifications = new Notifications($("#toasts"));
    eventBus.on("notify", (msg) => notifications.show(msg));
    eventBus.on("config:invalid", () => {
        notifications.show({ type: "warn", key: "errors.invalidConfig" });
    });

    let audio;
    try {
        audio = new AudioEngine(appState);
    } catch (err) {
        logger.error("AudioEngine init failed", err);
        audio = {
            ctx: { state: "closed" },
            handle() {},
            panic() {},
            async resume() { return false; },
        };
    }
    const midiOutput = new MidiOutput();
    const router = new MidiRouter({
        audio,
        midiOutput,
        appState,
        getDeviceProfile,
    });
    const midiManager = new MidiManager({ router, midiOutput, appState });

    const piano = new PianoView({
        appState,
        root: $("#piano"),
        scroll: $("#piano-scroll"),
        meta: $("#piano-meta"),
        band: $("#piano-band"),
        grip: $("#piano-grip"),
        nav: $("#piano-nav"),
        navKeys: $("#piano-nav-keys"),
        navWindow: $("#piano-nav-window"),
    });
    piano.render();
    eventBus.on("profile:saved", cacheProfile);
    const profilesReady = loadProfileCache().catch((err) => logger.warn("profile cache", err));

    const inputs = new InputManager({
        router,
        appState,
        pianoRoot: $("#piano"),
        piano,
    });
    inputs.start();

    const deviceSelector = new DeviceSelector({ midiManager, appState });
    deviceSelector.render();

    new MidiMonitor({ appState, notifications });
    new MidiSimulator({ router, appState, notifications });
    new KeyboardMappingEditor({
        appState,
        keyboardInput: inputs.keyboard,
        notifications,
    });
    new SettingsView({ appState, midiManager, notifications });
    new RangeDetect({ router, appState, notifications });
    new Toolbar({ appState, router, piano });
    new MobilePlay({ piano });
    new ScorePanel({ audio, router, pianoView: piano });

    const startPref = appState.settings.ui.startPanel || appState.settings.ui.panel || "monitor";
    const startPanel = startPref === "settings" ? "monitor" : startPref;
    showPanel(startPanel);
    document.querySelectorAll("[data-panel]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const id = btn.dataset.panel;
            appState.set("ui.panel", id);
            showPanel(id);
        });
    });

    $("#select-language").value = i18n.getLanguage();
    $("#select-language").addEventListener("change", async (e) => {
        await i18n.setLanguage(e.target.value);
        appState.settings.language = i18n.getLanguage();
        eventBus.emit("i18n:change", i18n.getLanguage());
        notifications.show({ key: "notify.languageChanged" });
    });
    $("#select-theme").value = appState.settings.theme;
    $("#select-theme").addEventListener("change", (e) => {
        appState.set("theme", e.target.value);
        applyTheme(e.target.value);
    });
    document.querySelectorAll(".topbar, .toolbar, .score-controls").forEach((el) => {
        el.addEventListener("change", (e) => {
            if (e.target instanceof HTMLSelectElement) e.target.blur();
        });
    });

    eventBus.on("i18n:change", (lang) => {
        fillChannelSelects();
        i18n.updateDOM();
        $("#select-language").value = lang;
        const settingLang = $("#setting-language");
        if (settingLang) settingLang.value = lang;
    });

    eventBus.on("theme:change", (theme) => {
        applyTheme(theme);
        const sel = $("#select-theme");
        if (sel) sel.value = theme;
    });
    eventBus.on("action:panic", () => {
        router.panic();
        notifications.show({ key: "notify.panic" });
    });
    eventBus.on("settings:change", ({ path }) => {
        if (path === "ui.debugLogging") logger.setDebug(appState.settings.ui.debugLogging);
        if (path === "midi.inputId" || path === "midi.outputId") {
            /* MidiManager already applied when using its setters */
        }
    });
    eventBus.on("piano:rebuild", () => piano.render());

    const gestures = ["pointerdown", "pointerup", "touchend", "click", "keydown"];
    const unlock = () => {
        audio.resume().then(syncAudioUnlock).catch((err) => logger.debug("audio unlock skipped", err));
    };
    const syncAudioUnlock = () => {
        const waiting = audio.ctx.state === "suspended" || audio.ctx.state === "interrupted";
        $("#audio-banner").hidden = !waiting;
        for (const type of gestures) {
            if (waiting) window.addEventListener(type, unlock, { passive: true });
            else window.removeEventListener(type, unlock);
        }
    };
    audio.ctx.addEventListener?.("statechange", syncAudioUnlock);
    syncAudioUnlock();

    if (!midiManager.supported) {
        document.documentElement.classList.add("midi-unavailable");
        $("#midi-unsupported").hidden = false;
    } else {
        await profilesReady;
        await midiManager.autoConnectIfGranted();
        deviceSelector.render();
    }

    logger.info("KeyFlow ready", { lang: i18n.getLanguage(), midi: midiManager.status });
}

boot().catch((err) => {
    console.error("[KeyFlow] boot failed", err);
    const banner = document.createElement("div");
    banner.className = "banner banner-warn";
    banner.textContent = `[KeyFlow] ${err && err.message ? err.message : err}`;
    document.body.prepend(banner);
});
