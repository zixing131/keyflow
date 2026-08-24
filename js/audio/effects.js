export function createMasterChain(ctx) {
    const master = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 14;
    compressor.ratio.value = 2.2;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.18;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    return { master, compressor };
}

/**
 * Builds a stereo impulse response for a small concert-hall style reverb.
 * Exponentially decaying noise with a denser early-reflection region.
 */
function buildImpulseResponse(ctx, seconds = 2.1, decayPower = 2.4) {
    const rate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * seconds));
    const impulse = ctx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel += 1) {
        const data = impulse.getChannelData(channel);
        let seed = channel === 0 ? 22222 : 44444;
        const rand = () => {
            // Deterministic LCG so both channels differ but stays stable.
            seed = (seed * 1664525 + 1013904223) % 4294967296;
            return seed / 4294967296;
        };
        for (let i = 0; i < length; i += 1) {
            const t = i / length;
            const timeSec = i / rate;
            let env = (1 - t) ** decayPower;
            // Boost early reflections (first ~90ms) for a sense of space.
            if (timeSec < 0.09) env *= 1.35;
            data[i] = (rand() * 2 - 1) * env;
        }
    }
    return impulse;
}

/**
 * Reverb send bus: voices/master feed `input`; `output` mixes into the
 * compressor alongside the dry signal. `setWet` controls the amount.
 */
export function createReverbBus(ctx, wetLevel = 0.16) {
    const input = ctx.createGain();
    const convolver = ctx.createConvolver();
    convolver.buffer = buildImpulseResponse(ctx);
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 4600;
    tone.Q.value = 0.4;
    const wet = ctx.createGain();
    wet.gain.value = wetLevel;
    input.connect(convolver);
    convolver.connect(tone);
    tone.connect(wet);
    return {
        input,
        output: wet,
        setWet(value, time = ctx.currentTime) {
            const v = Math.max(0, Math.min(1, Number(value) || 0));
            wet.gain.setTargetAtTime(v, time, 0.05);
        },
    };
}

export function midiPanToStereo(value) {
    return (value - 64) / 64;
}
