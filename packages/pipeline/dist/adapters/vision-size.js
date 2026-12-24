const HIGH_RESOLUTION = { maxEdge: 2576, maxTokens: 4784 };
const STANDARD = { maxEdge: 1568, maxTokens: 1568 };
/** Haute résolution à partir des modèles 4.7 ; résolution standard pour les plus anciens. */
export function visionLimits(model) {
    const version = /-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(model);
    if (!version)
        return HIGH_RESOLUTION;
    const value = Number(version[1]) * 100 + Number(version[2] ?? 0);
    return value >= 407 ? HIGH_RESOLUTION : STANDARD;
}
const PATCH = 28;
export function resizedSize({ width, height }, { maxEdge, maxTokens }) {
    const fits = (w, h) => {
        const cols = Math.ceil(w / PATCH);
        const rows = Math.ceil(h / PATCH);
        return cols * PATCH <= maxEdge && rows * PATCH <= maxEdge && cols * rows <= maxTokens;
    };
    if (fits(width, height))
        return { width, height };
    if (height > width) {
        const turned = resizedSize({ width: height, height: width }, { maxEdge, maxTokens });
        return { width: turned.height, height: turned.width };
    }
    // Plus grand côté long qui tient dans les limites, à proportions gardées.
    const ratio = width / height;
    const other = (w) => Math.max(1, Math.round(w / ratio));
    let lo = 1;
    let hi = width;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (fits(mid, other(mid)))
            lo = mid;
        else
            hi = mid;
    }
    return { width: lo, height: other(lo) };
}
//# sourceMappingURL=vision-size.js.map