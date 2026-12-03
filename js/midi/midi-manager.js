import { MidiParser } from "./midi-parser.js";
import { eventBus } from "../utils/events.js";
import { logger } from "../utils/logger.js";
import { deviceFingerprint, deviceProfiles, createProfile } from "../storage/device-profiles.js";

export class MidiManager {
    constructor({ router, midiOutput, appState }) {
        this.router = router;
        this.midiOutput = midiOutput;
        this.appState = appState;
        this.access = null;
        this.parsers = new Map();
        this.inputs = new Map();
        this.outputs = new Map();
        this.supported = typeof navigator !== "undefined" && Boolean(navigator.requestMIDIAccess);
        this.status = this.supported ? "idle" : "unsupported";
        this._onStateChange = () => this.#onStateChange();
        this._onMessage = (event) => this.#onMessage(event);
    }

    isSupported() {
        return this.supported;
    }

    getInputs() {
        return [...this.inputs.values()];
    }

    getOutputs() {
        return [...this.outputs.values()];
    }

    async autoConnectIfGranted() {
        if (!this.supported || !navigator.permissions?.query) return;
        try {
            const status = await navigator.permissions.query({ name: "midi" });
            if (status.state === "granted") await this.connect();
        } catch {
            // MIDI permission query is not available in every Chromium build.
        }
    }

    async connect({ sysex } = {}) {
        if (!this.supported) {
            this.status = "unsupported";
            eventBus.emit("midi:status", { status: this.status });
            return null;
        }
        const wantSysex = sysex ?? this.appState.settings.midi.sysex;
        try {
            this.#unbindAll();
            this.access = await navigator.requestMIDIAccess({ sysex: Boolean(wantSysex) });
            this.access.addEventListener("statechange", this._onStateChange);
            this.status = "ready";
            this.#refreshPorts();
            this.#applySelection();
            eventBus.emit("midi:status", { status: this.status, sysex: Boolean(this.access.sysexEnabled) });
            logger.info("MIDI access ready", { sysex: this.access.sysexEnabled });
            return this.access;
        } catch (err) {
            logger.error("requestMIDIAccess failed", err);
            const denied = err?.name === "SecurityError" || err?.name === "NotAllowedError";
            this.status = denied ? "denied" : "failed";
            if (wantSysex && denied) {
                eventBus.emit("notify", { type: "error", key: "notify.sysexDenied" });
            } else {
                eventBus.emit("notify", {
                    type: "error",
                    key: denied ? "errors.midiDenied" : "errors.midiFailed",
                });
            }
            eventBus.emit("midi:status", { status: this.status });
            return null;
        }
    }

    #refreshPorts() {
        if (!this.access) return;
        const previousInputs = new Map(this.inputs);
        const prevOutputIds = new Set(this.outputs.keys());
        this.inputs.clear();
        this.outputs.clear();

        this.access.inputs.forEach((input) => {
            if (input.state === "disconnected") return;
            this.inputs.set(input.id, input);
            if (!previousInputs.has(input.id)) {
                this.#ensureProfile(input);
                eventBus.emit("notify", {
                    type: "info",
                    key: "notify.midiConnected",
                    vars: { name: input.name || input.id },
                });
            }
        });
        this.access.outputs.forEach((output) => {
            if (output.state !== "disconnected") this.outputs.set(output.id, output);
        });

        for (const [id, input] of previousInputs) {
            if (!this.inputs.has(id)) {
                input.onmidimessage = null;
                this.parsers.delete(id);
                this.router.releaseSource(`midi:${id}`);
                eventBus.emit("notify", {
                    type: "warn",
                    key: "notify.midiDisconnected",
                    vars: { name: input.name || id },
                });
            }
        }
        for (const id of prevOutputIds) {
            if (!this.outputs.has(id) && this.appState.settings.midi.outputId === id) {
                this.appState.set("midi.outputId", "");
                this.midiOutput.setOutput(null);
                eventBus.emit("notify", { type: "warn", key: "errors.outputDisconnected" });
            }
        }

        eventBus.emit("midi:ports", {
            inputs: this.getInputs().map(describePort),
            outputs: this.getOutputs().map(describePort),
        });
    }

    #applySelection() {
        let inputId = this.appState.settings.midi.inputId;
        if (inputId && inputId !== "all" && inputId !== "" && !this.inputs.has(inputId)) {
            inputId = "all";
            this.appState.set("midi.inputId", "all");
        }
        this.inputs.forEach((input) => {
            const selected = inputId === "all" || input.id === inputId;
            const nextHandler = selected ? this._onMessage : null;
            if (input.onmidimessage === nextHandler) return;
            if (!selected && input.onmidimessage === this._onMessage) {
                this.router.releaseSource(`midi:${input.id}`);
            }
            input.onmidimessage = nextHandler;
        });

        const outputId = this.appState.settings.midi.outputId;
        const output = outputId ? this.outputs.get(outputId) : null;
        this.midiOutput.setOutput(output || null);
        if (outputId && !output) {
            logger.warn("Selected MIDI output is gone", outputId);
        }
    }

    setInputId(id) {
        this.appState.set("midi.inputId", id);
        this.#applySelection();
    }

    setOutputId(id) {
        this.appState.set("midi.outputId", id);
        this.#applySelection();
    }

    #onStateChange() {
        try {
            this.#refreshPorts();
            this.#applySelection();
        } catch (err) {
            logger.error("MIDI statechange handler failed", err);
        }
    }

    #onMessage(event) {
        try {
            const input = event.target;
            const sourceId = `midi:${input.id}`;
            const fingerprint = deviceFingerprint(input);
            let parser = this.parsers.get(input.id);
            if (!parser) {
                parser = new MidiParser();
                this.parsers.set(input.id, parser);
            }
            const events = parser.parse(event.data, {
                timestamp: event.timeStamp || performance.now(),
                sourceId,
            });
            events.forEach((ev) => {
                ev.sourceLabel = input.name || input.id;
                ev.deviceId = input.id;
                ev.deviceManufacturer = input.manufacturer || "";
                ev.deviceFingerprint = fingerprint;
                this.router.ingest(ev);
            });
        } catch (err) {
            logger.error("MIDI message handling failed", err);
        }
    }

    async #ensureProfile(input) {
        try {
            const existing = await deviceProfiles.match(input);
            if (existing) return existing;
            return deviceProfiles.save(createProfile({
                id: `midi:${input.id}`,
                fingerprint: deviceFingerprint(input),
                name: input.name || input.id,
                manufacturer: input.manufacturer || "",
                type: "midi-input",
                minNote: this.appState.settings.ui.minNote,
                maxNote: this.appState.settings.ui.maxNote,
                transpose: null,
                velocityCurve: this.appState.settings.midi.velocityCurve,
                pitchBendRange: this.appState.settings.midi.pitchBendRange,
            }));
        } catch (err) {
            logger.warn("Could not create device profile", err);
            return null;
        }
    }

    #unbindAll() {
        this.inputs.forEach((input) => {
            if (input.onmidimessage === this._onMessage) this.router.releaseSource(`midi:${input.id}`);
            input.onmidimessage = null;
        });
        this.parsers.clear();
        if (this.access) {
            this.access.removeEventListener("statechange", this._onStateChange);
        }
    }
}

function describePort(port) {
    return {
        id: port.id,
        name: port.name || port.id,
        manufacturer: port.manufacturer || "",
        state: port.state,
        type: port.type,
        connection: port.connection,
    };
}
