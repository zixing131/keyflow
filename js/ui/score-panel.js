import { getBuiltinScores, getScoreById } from "../score/scores.js";
import { ScorePlayer, MODE_PLAY, MODE_FOLLOW, MODE_TEACH } from "../score/score-player.js";
import { eventBus } from "../utils/events.js";
import { $ } from "../utils/helpers.js";
import { i18n } from "../i18n/i18n.js";

export class ScorePanel {
    constructor({ audio, router, pianoView, appState }) {
        this.player = new ScorePlayer({ audio, router, pianoView, appState });
        this.appState = appState;
        this.scores = getBuiltinScores();
        this.currentId = null;
        this.#bind();
        eventBus.on("i18n:change", () => this.#renderList());
        eventBus.on("score:state", (s) => this.#updateButtons(s));
        eventBus.on("score:progress", (p) => this.#updateProgress(p));
    }

    #bind() {
        const root = $("#score-panel");
        if (!root) return;
        root.addEventListener("click", (e) => {
            const card = e.target.closest("[data-score-id]");
            if (card) {
                const id = card.dataset.scoreId;
                if (this.currentId !== id) {
                    this.currentId = id;
                    this.#select(id);
                }
            }
            if (e.target.id === "score-play") {
                const mode = this.#modeSelect();
                this.player.play(mode);
            }
            if (e.target.id === "score-pause") this.player.pause();
            if (e.target.id === "score-stop") this.player.stop();
            if (e.target.id === "score-prev") this.#prev();
            if (e.target.id === "score-next") this.#next();
        });
        this.#renderList();
        if (this.scores.length) this.#select(this.scores[0].id);
    }

    #renderList() {
        const list = $("#score-list");
        if (!list) return;
        list.innerHTML = "";
        this.scores.forEach((sc) => {
            const card = document.createElement("div");
            card.className = "score-card";
            card.dataset.scoreId = sc.id;
            if (sc.id === this.currentId) card.classList.add("is-selected");
            const diff = sc.difficulty || 1;
            const stars = "★".repeat(diff) + "☆".repeat(3 - diff);
            card.innerHTML = `
                <div class="score-card-title">${sc.title}</div>
                <div class="score-card-sub">${sc.subtitle || ""}</div>
                <div class="score-card-composer">${sc.composer || ""}</div>
                <span class="score-card-diff">${stars}</span>
            `;
            list.appendChild(card);
        });
    }

    #select(id) {
        const sc = getScoreById(id);
        if (!sc) return;
        this.currentId = id;
        this.player.load(sc);
        // highlight selected
        $$("#score-list .score-card").forEach((c) => c.classList.toggle("is-selected", c.dataset.scoreId === id));
        const info = $("#score-info");
        if (info) info.innerHTML = `<strong>${sc.title}</strong><br>${sc.subtitle || ""} — ${sc.composer || ""}<br>♩=${sc.bpm}  · ${sc.events.length} 个音符`;
        this.#updateButtons({ state: "stop" });
    }

    #modeSelect() {
        const sel = $("#score-mode");
        return sel ? sel.value : MODE_PLAY;
    }

    #prev() {
        const idx = this.scores.findIndex((s) => s.id === this.currentId);
        if (idx > 0) this.#select(this.scores[idx - 1].id);
    }

    #next() {
        const idx = this.scores.findIndex((s) => s.id === this.currentId);
        if (idx < this.scores.length - 1) this.#select(this.scores[idx + 1].id);
    }

    #updateButtons(state) {
        const playBtn = $("#score-play");
        const pauseBtn = $("#score-pause");
        const stopBtn = $("#score-stop");
        if (!playBtn) return;
        playBtn.disabled = state.state === "play";
        pauseBtn.disabled = state.state !== "play";
        stopBtn.disabled = state.state === "stop";
        if (state.state === "complete") {
            playBtn.disabled = false;
            pauseBtn.disabled = true;
            stopBtn.disabled = true;
        }
    }

    #updateProgress(p) {
        const bar = $("#score-progress-bar");
        if (bar) bar.style.width = `${(p.progress * 100).toFixed(1)}%`;
    }
}

function $$(sel, root = document) { return [...root.querySelectorAll(sel)]; }