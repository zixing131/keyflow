import { eventBus } from "../utils/events.js";
import { $ } from "../utils/helpers.js";
import { logger } from "../utils/logger.js";
import { isMobileDevice } from "../utils/device.js";

export class MobilePlay {
    constructor({ piano }) {
        this.root = document.documentElement;
        this.playBtn = $("#btn-landscape-play");
        this.exitBtn = $("#btn-exit-play");
        this.mobile = isMobileDevice();
        this.active = false;
        this.fullscreen = false;
        this.scrollTop = 0;

        if (this.mobile) {
            this.root.classList.add("is-mobile");
            piano.centerOnNextZoom = true;
            piano.applyZoom();
        }
        this.#syncControls();
        this.playBtn.addEventListener("click", () => this.enter());
        this.exitBtn.addEventListener("click", () => this.exit());
        document.addEventListener("fullscreenchange", () => this.#onFullscreenChange());
        document.addEventListener("webkitfullscreenchange", () => this.#onFullscreenChange());
    }

    #syncControls() {
        this.playBtn.hidden = !this.mobile || this.active;
        this.exitBtn.hidden = !this.active;
    }

    #fullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement;
    }

    #onFullscreenChange() {
        if (!this.active) return;
        if (this.#fullscreenElement() === this.root) this.fullscreen = true;
        else if (this.fullscreen) this.exit();
    }

    async enter() {
        if (this.active) return;
        this.scrollTop = window.scrollY;
        this.active = true;
        this.root.classList.add("is-play-landscape");
        this.#syncControls();
        eventBus.emit("ui:landscape-play", true);
        try {
            if (this.root.requestFullscreen) await this.root.requestFullscreen();
            else await this.root.webkitRequestFullscreen?.();

            this.fullscreen = this.#fullscreenElement() === this.root;
            if (!this.active) await this.#closeFullscreen();
            else if (this.fullscreen) await screen.orientation?.lock?.("landscape");
        } catch (err) {
            logger.debug("native fullscreen or landscape lock unavailable", err);
        }
    }

    async exit() {
        if (!this.active) return;
        this.active = false;
        this.root.classList.remove("is-play-landscape");
        this.#syncControls();
        eventBus.emit("ui:landscape-play", false);

        try {
            if (this.fullscreen) screen.orientation?.unlock?.();
            await this.#closeFullscreen();
        } catch (err) {
            logger.debug("exit fullscreen skipped", err);
        }
        this.fullscreen = false;
        requestAnimationFrame(() => {
            if (!this.active) window.scrollTo(0, this.scrollTop);
        });
    }

    async #closeFullscreen() {
        if (this.#fullscreenElement() !== this.root) return;
        if (document.exitFullscreen) await document.exitFullscreen();
        else await document.webkitExitFullscreen?.();
    }
}
