let debugEnabled = false;

export const logger = {
    setDebug(value) {
        debugEnabled = Boolean(value);
    },

    debug(...args) {
        if (debugEnabled) console.debug("[KeyFlow]", ...args);
    },

    info(...args) {
        console.info("[KeyFlow]", ...args);
    },

    warn(...args) {
        console.warn("[KeyFlow]", ...args);
    },

    error(...args) {
        console.error("[KeyFlow]", ...args);
    },
};
