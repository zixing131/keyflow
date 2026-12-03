import { getBuiltinScores, getScoreById } from "../score/scores.js";
import { ScorePlayer, MODE_PLAY } from "../score/score-player.js";
import { eventBus } from "../utils/events.js";
import { clamp, $ } from "../utils/helpers.js";
import { i18n } from "../i18n/i18n.js";

function searchText(text) {
    return text.normalize("NFD").replace(/\p{Diacritic}|['’]/gu, "").toLowerCase();
}

function addText(root, className, text) {
    if (!text) return;
    const line = document.createElement("span");
    line.className = className;
    line.textContent = text;
    root.append(line);
}

export class ScorePanel {
    constructor({ audio, router, pianoView }) {
        this.player = new ScorePlayer({ audio, router, pianoView });
        this.scores = getBuiltinScores();
        this.visibleScores = this.scores;
        this.currentId = null;
        this.progressRatio = 0;
        this._seeking = false;
        this._seekRatio = 0;
        this.#bind();
        eventBus.on("i18n:change", () => {
            this.#renderList();
            this.#renderInfo();
        });
        eventBus.on("score:state", ({ state }) => this.#updateButtons(state));
        eventBus.on("score:progress", (progress) => this.#updateProgress(progress));
        eventBus.on("score:stats", () => this.#renderInfo());
        eventBus.on("action:play", () => this.player.play($("#score-mode").value || MODE_PLAY));
        eventBus.on("action:pause", () => this.player.pause());
        eventBus.on("action:stop", () => this.player.stop());
        eventBus.on("action:previous", () => this.#navigate(-1));
        eventBus.on("action:next", () => this.#navigate(1));
        eventBus.on("action:loop", () => {
            const el = $("#score-loop");
            if (!el) return;
            el.checked = !el.checked;
            this.player.setLoop(el.checked);
        });
        this.#renderList();
        if (this.scores.length) this.#select(this.scores[0].id);
    }

    #bind() {
        $("#score-list").addEventListener("click", (event) => {
            const id = event.target.closest("[data-score-id]")?.dataset.scoreId;
            if (id && id !== this.currentId) this.#select(id);
        });
        $("#score-show-piano").addEventListener("click", () => $("#piano-section").scrollIntoView({ block: "start" }));
        $("#score-search").addEventListener("input", () => this.#renderList());
        $("#score-play").addEventListener("click", () => this.player.play($("#score-mode").value || MODE_PLAY));
        $("#score-pause").addEventListener("click", () => this.player.pause());
        $("#score-stop").addEventListener("click", () => this.player.stop());
        $("#score-prev").addEventListener("click", () => this.#navigate(-1));
        $("#score-next").addEventListener("click", () => this.#navigate(1));
        $("#score-mode").addEventListener("change", (e) => {
            this.player.setMode(e.target.value);
            this.#syncModeControls();
        });
        this.#syncModeControls();
        $("#score-speed")?.addEventListener("change", (e) => {
            this.player.setSpeed(Number(e.target.value));
            this.#renderInfo();
        });
        $("#score-rh")?.addEventListener("change", (e) => this.player.setHands({ rh: e.target.checked }));
        $("#score-lh")?.addEventListener("change", (e) => this.player.setHands({ lh: e.target.checked }));
        $("#score-loop")?.addEventListener("change", (e) => this.player.setLoop(e.target.checked));

        const bar = $("#score-progress");
        const ratioFromEvent = (e) => {
            const rect = bar.getBoundingClientRect();
            return clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
        };
        bar.addEventListener("pointerdown", (e) => {
            if (e.button != null && e.button !== 0) return;
            e.preventDefault();
            this._seeking = true;
            this._seekRatio = ratioFromEvent(e);
            try { bar.setPointerCapture(e.pointerId); } catch { /* optional */ }
            this.#renderProgress(this._seekRatio);
        });
        bar.addEventListener("pointermove", (e) => {
            if (!this._seeking) return;
            this._seekRatio = ratioFromEvent(e);
            this.#renderProgress(this._seekRatio);
        });
        bar.addEventListener("pointerup", () => {
            if (!this._seeking) return;
            this._seeking = false;
            this.player.seek(this._seekRatio);
        });
        bar.addEventListener("pointercancel", () => {
            if (!this._seeking) return;
            this._seeking = false;
            this.#renderProgress(this.progressRatio);
        });
        bar.addEventListener("keydown", (e) => {
            if (e.key === "ArrowLeft") {
                e.preventDefault();
                this.player.seek(this.progressRatio - 0.05);
            } else if (e.key === "ArrowRight") {
                e.preventDefault();
                this.player.seek(this.progressRatio + 0.05);
            }
        });
    }

    #renderList() {
        const query = searchText($("#score-search").value.trim()).split(/\s+/);
        this.visibleScores = this.scores.filter((score) => {
            const text = searchText([
                score.title, score.originalTitle, score.subtitle,
                score.composer, score.originalComposer, score.opus,
            ].filter(Boolean).join(" "));
            return query.every((word) => text.includes(word));
        });

        const list = $("#score-list");
        const fragment = document.createDocumentFragment();
        const chinese = i18n.getLanguage() === "zh-CN";
        for (const score of this.visibleScores) {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "score-card";
            card.dataset.scoreId = score.id;
            const title = chinese ? score.title : score.originalTitle || score.subtitle || score.title;
            const secondary = chinese ? [score.originalTitle || score.subtitle, score.opus] : [score.opus];
            addText(card, "score-card-title", title);
            addText(card, "score-card-sub", secondary.filter(Boolean).join(" · "));
            addText(card, "score-card-composer", chinese ? score.composer : score.originalComposer || score.composer);
            const difficulty = score.difficulty ?? 1;
            addText(card, "score-card-diff", "★".repeat(difficulty) + "☆".repeat(3 - difficulty));
            fragment.append(card);
        }
        list.replaceChildren(fragment);
        $("#score-search-empty").hidden = this.visibleScores.length > 0;
        this.#updateSelection();
    }

    #select(id) {
        const score = getScoreById(id);
        if (!score) return;
        this.currentId = id;
        this.player.load(score);
        this.#updateSelection();
        this.#renderInfo();
    }

    #updateSelection() {
        for (const card of $("#score-list").children) {
            const selected = card.dataset.scoreId === this.currentId;
            card.classList.toggle("is-selected", selected);
            card.setAttribute("aria-pressed", selected);
        }
        $("#score-prev").disabled = !this.#adjacentScore(-1);
        $("#score-next").disabled = !this.#adjacentScore(1);
    }

    #renderInfo() {
        const score = this.player.score;
        if (!score) return;
        const info = $("#score-info");
        const chinese = i18n.getLanguage() === "zh-CN";
        const title = document.createElement("strong");
        title.textContent = chinese ? score.title : score.originalTitle || score.subtitle || score.title;
        const { hits, misses } = this.player.stats;
        const totalTries = hits + misses;
        const accuracy = totalTries > 0
            ? i18n.t("score.accuracy", { pct: Math.round((hits / totalTries) * 100) })
            : null;
        const details = [
            chinese ? score.composer : score.originalComposer || score.composer,
            score.opus,
            `♩=${Math.round(score.bpm * this.player.speed)}`,
            i18n.t("score.notes", { count: score.events.length }),
            accuracy,
        ].filter(Boolean).join(" · ");
        info.replaceChildren(title, document.createElement("br"), details);
        const reference = score.sourceUrl || score.referenceUrl;
        if (reference) {
            const source = document.createElement("a");
            source.href = reference;
            source.target = "_blank";
            source.rel = "noopener";
            source.textContent = i18n.t(score.sourceUrl ? "score.source" : "score.reference");
            info.append(" · ", source);
        }
    }

    #adjacentScore(direction) {
        const index = this.visibleScores.findIndex((score) => score.id === this.currentId);
        if (index === -1) return this.visibleScores.at(direction > 0 ? 0 : -1);
        return this.visibleScores[index + direction];
    }

    #navigate(direction) {
        const score = this.#adjacentScore(direction);
        if (score) {
            this.#select(score.id);
            $("#score-list").querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
        }
    }

    #updateButtons(state) {
        $("#score-play").disabled = state === "play";
        $("#score-pause").disabled = state !== "play";
        $("#score-stop").disabled = state === "stop" || state === "complete";
        $("#score-mode").disabled = state === "play";
        this.#syncModeControls();
    }

    #syncModeControls() {
        const rh = $("#score-rh");
        if (rh) rh.disabled = $("#score-mode")?.value === "teach";
    }

    #updateProgress({ progress }) {
        this.progressRatio = progress;
        if (!this._seeking) this.#renderProgress(progress);
    }

    #renderProgress(ratio) {
        $("#score-progress-bar").style.width = `${(ratio * 100).toFixed(1)}%`;
        $("#score-progress").setAttribute("aria-valuenow", Math.round(ratio * 100));
    }
}
