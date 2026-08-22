export function createMasterChain(ctx) {
    const master = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -8;
    compressor.knee.value = 12;
    compressor.ratio.value = 2.4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    return { master, compressor };
}

export function midiPanToStereo(value) {
    return (value - 64) / 64;
}
