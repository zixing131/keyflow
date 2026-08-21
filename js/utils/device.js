export function isMobileDevice() {
    if (typeof navigator === "undefined") return false;
    if (typeof navigator.userAgentData?.mobile === "boolean") {
        return navigator.userAgentData.mobile;
    }
    const ua = navigator.userAgent || "";
    const mobileUa = /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const iPadOs = navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1;
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const compact = typeof matchMedia === "function" && matchMedia("(max-width: 900px), (max-height: 500px)").matches;
    return Boolean(mobileUa || iPadOs || (coarse && compact));
}

export function isPortrait() {
    if (screen.orientation?.type) return screen.orientation.type.startsWith("portrait");
    return window.innerHeight >= window.innerWidth;
}

export function isLandscape() {
    return !isPortrait();
}
