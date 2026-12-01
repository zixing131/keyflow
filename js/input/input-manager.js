import { KeyboardInput } from "./keyboard-input.js";
import { PointerInput } from "./pointer-input.js";
import { eventBus } from "../utils/events.js";

export class InputManager {
    constructor({ router, appState, pianoRoot, pianoScroll, piano }) {
        this.keyboard = new KeyboardInput({ router, appState });
        this.pointer = new PointerInput({
            router,
            appState,
            root: pianoRoot,
            scroll: pianoScroll,
            piano,
        });
        eventBus.on("app:panic", () => this.clear());

    }

    start() {
        this.keyboard.start();
        this.pointer.start();
        window.addEventListener("blur", () => this.clear());
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) this.clear();
        });
    }

    clear() {
        this.keyboard.clear();
        this.pointer.clear();
    }
}
