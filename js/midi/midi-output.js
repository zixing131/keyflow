import { CC, encodeCc, encodeMidiEvent } from "./midi-utils.js";
import { logger } from "../utils/logger.js";
import { eventBus } from "../utils/events.js";

export class MidiOutput {
    constructor() {
        this.output = null;
        this.outputId = "";
        this.outputName = "";
        this.outputManufacturer = "";
    }

    setOutput(output) {
        this.output = output || null;
        this.outputId = output?.id || "";
        this.outputName = (output?.name || "").trim().toLowerCase();
        this.outputManufacturer = (output?.manufacturer || "").trim().toLowerCase();
    }

    isReady() {
        return Boolean(this.output);
    }

    wouldLoop(inputDeviceId, inputInfo = null) {
        if (!this.outputId) return false;
        if (inputDeviceId && this.outputId === inputDeviceId) return true;
        const name = (inputInfo?.name || "").trim().toLowerCase();
        const manufacturer = (inputInfo?.manufacturer || "").trim().toLowerCase();
        if (this.outputName && name && this.outputName === name) {
            if (!this.outputManufacturer || !manufacturer || this.outputManufacturer === manufacturer) {
                return true;
            }
        }
        return false;
    }

    send(bytes) {
        if (!this.output) return false;
        try {
            this.output.send(bytes);
            return true;
        } catch (err) {
            logger.error("MIDIOutput.send failed", err);
            eventBus.emit("notify", { type: "error", key: "errors.outputDisconnected" });
            return false;
        }
    }

    sendEvent(event) {
        const bytes = encodeMidiEvent(event);
        if (!bytes.length) return false;
        return this.send(bytes);
    }

    panic() {
        if (!this.output) return;
        for (let ch = 0; ch < 16; ch += 1) {
            this.send(encodeCc(ch, CC.ALL_SOUND_OFF, 0));
            this.send(encodeCc(ch, CC.ALL_NOTES_OFF, 0));
        }
    }
}