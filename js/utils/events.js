/**
 * Lightweight internal event bus. MIDI/audio path must not depend on DOM.
 */
export class EventBus {
    constructor() {
        this.listeners = new Map();
    }

    on(type, handler) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(handler);
        return () => this.off(type, handler);
    }

    off(type, handler) {
        const set = this.listeners.get(type);
        if (!set) return;
        set.delete(handler);
        if (!set.size) this.listeners.delete(type);
    }

    emit(type, payload) {
        const set = this.listeners.get(type);
        if (!set) return;
        for (const handler of [...set]) {
            try {
                handler(payload);
            } catch (err) {
                console.error("[KeyFlow] event handler error", type, err);
            }
        }
    }
}

export const eventBus = new EventBus();
