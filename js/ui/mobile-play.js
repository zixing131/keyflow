import { eventBus } from "../utils/events.js";
import { $ } from "../utils/helpers.js";
import { logger } from "../utils/logger.js";
import { isMobileDevice, isPortrait } from "../utils/device.js";

const PROMPT_KEY = "keyflow.mobilePlayPrompt";

function readPrompt() {
    try {
        return sessionStorage.getItem(PROMPT_KEY);
    } catch {
        return null;
    }
}

function writePrompt(value) {
    try {
        sessionStorage.setItem(PROMPT_KEY, value);
    } catch {
        /* private mode */
    }
}

export class MobilePlay {
    constructor({ piano }) {
        this.piano = piano;
        this.active = false;
        this.mobile = isMobileDevice();
        this.modal = $("#modal-mobile-play");
        this.playBtn = $("#btn-landscape-play");
        this.exitBtn = $("#btn-exit-play");
        this.root = document.documentElement;

        if (this.mobile) this.root.classList.add("is-mobile");
        this.#syncChrome();
        this.#bind();
        this.#onOrientation();

        if (this.mobile && !readPrompt()) {
            this.modal.hidden = false;
        }
    }

    #bind() {
        this.playBtn.addEventListener("click", () => this.enter());
        this.exitBtn.addEventListener("click", () => this.exit());
        $("#btn-choose-landscape").addEventListener("click", () => {
            writePrompt("landscape");
            this.modal.hidden = true;
            this.enter();
        });
        $("#btn-choose-portrait").addEventListener("click", () => {
            writePrompt("portrait");
            this.modal.hidden = true;
        });
        eventBus.on("ui:close-modals", () => {
            this.modal.hidden = true;
        });
        window.addEventListener("orientationchange", () => this.#onOrientation());
        window.addEventListener("resize", () => this.#onOrientation());
        window.visualViewport?.addEventListener("resize", () => this.#onOrientation());
        document.addEventListener("fullscreenchange", () => this.#onOrientation());
        document.addEventListener("webkitfullscreenchange", () => this.#onOrientation());
    }

    #syncChrome() {
        this.playBtn.hidden = !this.mobile || this.active;
        this.exitBtn.hidden = !this.active;
    }

    async enter() {
        this.active = true;
        this.root.classList.add("is-play-landscape");
        this.#syncChrome();
        this.#onOrientation();
        const tasks = [];
        try {
            const el = document.documentElement;
            if (el.requestFullscreen) tasks.push(el.requestFullscreen());
            else el.webkitRequestFullscreen?.();
        } catch (err) {
            logger.debug("fullscreen skipped", err);
        }
        try {
            if (screen.orientation?.lock) tasks.push(screen.orientation.lock("landscape"));
        } catch (err) {
            logger.debug("orientation lock skipped", err);
        }
        if (tasks.length) await Promise.allSettled(tasks);
        this.#onOrientation();
        eventBus.emit("ui:landscape-play", true);
    }

    async exit() {
        this.active = false;
        this.root.classList.remove("is-play-landscape", "is-forced-rotate");
        this.#syncChrome();
        try {
            screen.orientation?.unlock?.();
        } catch {
            /* ignore */
        }
        try {
            if (document.fullscreenElement || document.webkitFullscreenElement) {
                await (document.exitFullscreen?.() || document.webkitExitFullscreen?.());
            }
        } catch (err) {
            logger.debug("exit fullscreen skipped", err);
        }
        this.#onOrientation();
        eventBus.emit("ui:landscape-play", false);
    }

    #onOrientation() {
        const portrait = isPortrait();
        this.root.dataset.orientation = portrait ? "portrait" : "landscape";
        if (this.active && portrait) this.root.classList.add("is-forced-rotate");
        else this.root.classList.remove("is-forced-rotate");
        requestAnimationFrame(() => this.piano?.applyZoom());
    }
}
