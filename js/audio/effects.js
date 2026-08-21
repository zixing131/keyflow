export function createMasterChain(ctx) {
    const master = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 8;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.12;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    return { master, compressor };
}

export function midiPanToStereo(value) {
    return (value - 64) / 64;
}
