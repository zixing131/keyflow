import { IDB_NAME, IDB_STORES, IDB_VERSION, LOCAL_PROFILE_ID } from "../config.js";
import { clone } from "../utils/helpers.js";
import { eventBus } from "../utils/events.js";
import { logger } from "../utils/logger.js";

function openDb() {
    return new Promise((resolve, reject) => {
        if (!("indexedDB" in globalThis)) {
            reject(new Error("IndexedDB unavailable"));
            return;
        }
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            Object.values(IDB_STORES).forEach((name) => {
                if (!db.objectStoreNames.contains(name)) {
                    db.createObjectStore(name, { keyPath: "id" });
                }
            });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function requestToPromise(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function withStore(mode, executor) {
    const db = await withTimeout(openDb(), 1500, "indexedDB.open");
    const tx = db.transaction(IDB_STORES.deviceProfiles, mode);
    const complete = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("aborted"));
    });
    try {
        const request = executor(tx.objectStore(IDB_STORES.deviceProfiles));
        const [result] = await withTimeout(Promise.all([request, complete]), 1500, "indexedDB.tx");
        return result;
    } finally {
        try { db.close(); } catch { /* ignore */ }
    }
}

export function deviceFingerprint(info) {
    const parts = [info.manufacturer, info.name, info.type].filter(Boolean);
    if (parts.length) return parts.join("|");
    return info.id || LOCAL_PROFILE_ID;
}

export function createProfile(partial = {}) {
    return {
        id: partial.id || LOCAL_PROFILE_ID,
        fingerprint: partial.fingerprint || partial.id || LOCAL_PROFILE_ID,
        name: partial.name || "KeyFlow",
        manufacturer: partial.manufacturer || "",
        type: partial.type || "local",
        minNote: partial.minNote ?? 36,
        maxNote: partial.maxNote ?? 96,
        transpose: partial.transpose === undefined ? null : partial.transpose,
        velocityCurve: partial.velocityCurve || "linear",
        fixedVelocity: partial.fixedVelocity ?? 100,
        pitchBendRange: partial.pitchBendRange ?? 2,
        updatedAt: Date.now(),
    };
}

const memoryFallback = new Map();

export const deviceProfiles = {
    async get(id) {
        try {
            const result = await withStore("readonly", (store) => requestToPromise(store.get(id)));
            return memoryFallback.get(id) || result || null;
        } catch (err) {
            logger.warn("IndexedDB profile get failed, using memory", err);
            return memoryFallback.get(id) || null;
        }
    },

    async getAll() {
        try {
            const result = await withStore("readonly", (store) => requestToPromise(store.getAll()));
            const profiles = new Map((result || []).map((profile) => [profile.id, profile]));
            for (const [id, profile] of memoryFallback) profiles.set(id, profile);
            return [...profiles.values()];
        } catch (err) {
            logger.warn("IndexedDB profile list failed", err);
            return [...memoryFallback.values()];
        }
    },

    async save(profile) {
        const record = createProfile(profile);
        const pending = clone(record);
        memoryFallback.set(record.id, pending);
        eventBus.emit("profile:saved", record);
        try {
            await withStore("readwrite", (store) => requestToPromise(store.put(record)));
            if (memoryFallback.get(record.id) === pending) memoryFallback.delete(record.id);
        } catch (err) {
            logger.warn("IndexedDB profile save failed, kept in memory", err);
        }
        return record;
    },

    async remove(id) {
        memoryFallback.delete(id);
        try {
            await withStore("readwrite", (store) => requestToPromise(store.delete(id)));
        } catch (err) {
            logger.warn("IndexedDB profile delete failed", err);
        }
    },

    async match(device) {
        const fp = deviceFingerprint(device);
        const all = await this.getAll();
        return all.find((p) => p.id === `midi:${device.id}` || p.id === device.id)
            || all.find((p) => p.fingerprint === fp) || null;
    },
};
