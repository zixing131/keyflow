import { clone } from "../utils/helpers.js";
import { storage } from "../storage/storage.js";

export function loadMidiMapping() {
    return storage.loadMidiMapping();
}

export function saveMidiMapping(list) {
    storage.saveMidiMapping(clone(list));
    return list;
}
