// Reconstruction par exemplaires (PatchMatch multi-échelle, à la Wexler et al.) : chaque pixel à reconstruire reçoit la moyenne
// pondérée des pixels correspondants des pièces sources les plus ressemblantes (pièces 7x7 entièrement hors de la zone effacée). Les
// correspondances sont cherchées par propagation et recherche aléatoire (PatchMatch), d'abord sur une copie réduite (la structure :
// bords de vêtement, aplat sombre, ombre), puis affinées à chaque échelle (le détail : grain, traits fins). Le dessin effacé sous une
// onomatopée est ainsi prolongé par de vrais morceaux du dessin voisin, pas par une plaque lissée.
import { distanceToZero, inpaintHarmonic } from './pixelops.js';
/** Rayon des pièces (côté 2R+1 = 9 px : assez de contexte pour suivre un bord de vêtement sans recopier une autre matière). */
const R = 4;
const MAX_LEVELS = 5;
function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
/** Réduction 2x : moyenne des pixels connus de chaque bloc 2x2 ; trou si un pixel du bloc est un trou ; source si les 4 le sont. */
function downsample(l) {
    const w = Math.max(1, l.w >> 1);
    const h = Math.max(1, l.h >> 1);
    const rgb = new Float32Array(w * h * 3);
    const hole = new Uint8Array(w * h);
    const src = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            let r = 0, g = 0, b = 0, c = 0, holes = 0, srcs = 0;
            for (let dy = 0; dy < 2; dy++)
                for (let dx = 0; dx < 2; dx++) {
                    const xx = Math.min(l.w - 1, 2 * x + dx);
                    const yy = Math.min(l.h - 1, 2 * y + dy);
                    const j = yy * l.w + xx;
                    if (l.hole[j])
                        holes++;
                    else {
                        r += l.rgb[j * 3];
                        g += l.rgb[j * 3 + 1];
                        b += l.rgb[j * 3 + 2];
                        c++;
                    }
                    if (l.src[j])
                        srcs++;
                }
            const i = y * w + x;
            if (c > 0) {
                rgb[i * 3] = r / c;
                rgb[i * 3 + 1] = g / c;
                rgb[i * 3 + 2] = b / c;
            }
            hole[i] = holes > 0 ? 1 : 0;
            src[i] = srcs === 4 ? 1 : 0;
        }
    return { w, h, rgb, hole, src };
}
/**
 * Remplit les pixels `hole` de `data` (RGBA, w x h) à partir de pièces prises dans `source` (pixels fiables, hors trou). Renvoie 3 canaux
 * flottants par pixel (les pixels hors trou gardent leur valeur). Repli sur la diffusion harmonique quand il n'y a pas de pièce source.
 */
export function inpaintPatches(data, w, h, hole, source, seed = 1) {
    const n = w * h;
    const base = { w, h, rgb: new Float32Array(n * 3), hole: Uint8Array.from(hole), src: new Uint8Array(n) };
    let any = false;
    for (let i = 0; i < n; i++) {
        base.rgb[i * 3] = data[i * 4] ?? 0;
        base.rgb[i * 3 + 1] = data[i * 4 + 1] ?? 0;
        base.rgb[i * 3 + 2] = data[i * 4 + 2] ?? 0;
        base.src[i] = source[i] && !hole[i] ? 1 : 0;
        if (hole[i])
            any = true;
    }
    if (!any)
        return base.rgb;
    const levels = [base];
    // Profondeur de la pyramide : on réduit tant que le trou est « épais » (rayon inscrit > 2R) : un trou fin (traits de glyphes) se
    // reconstruit avec son voisinage immédiat ; le réduire davantage le ferait fondre en une tache où le décor dominant déborderait.
    const depth = distanceToZero(hole, w, h);
    let radius = 0;
    for (let i = 0; i < n; i++)
        if (depth[i] > radius)
            radius = depth[i];
    while (levels.length < MAX_LEVELS && radius > 2 * R) {
        const top = levels[levels.length - 1];
        if (top.w < 8 * R || top.h < 8 * R)
            break;
        levels.push(downsample(top));
        radius /= 2;
    }
    const rand = mulberry32(seed * 2654435761 + w * 131 + h);
    // Échelle la plus grossière : diffusion harmonique comme première estimée.
    const coarse = levels[levels.length - 1];
    {
        const known = new Uint8Array(coarse.w * coarse.h);
        for (let i = 0; i < known.length; i++)
            known[i] = coarse.hole[i] ? 0 : 1;
        inpaintHarmonic(coarse.rgb, coarse.w, coarse.h, coarse.hole, known, 60);
    }
    let prevNnf;
    let prevW = 0;
    for (let li = levels.length - 1; li >= 0; li--) {
        const L = levels[li];
        const { w: lw, h: lh, rgb, hole: lhole, src } = L;
        const ln = lw * lh;
        // Centres de pièces sources : la pièce entière est source et dans l'image.
        const valid = new Uint8Array(ln);
        const validList = [];
        {
            // Somme cumulée des sources pour tester une pièce en O(1).
            const stride = lw + 1;
            const integ = new Int32Array(stride * (lh + 1));
            for (let y = 0; y < lh; y++) {
                let row = 0;
                for (let x = 0; x < lw; x++) {
                    row += src[y * lw + x];
                    integ[(y + 1) * stride + x + 1] = integ[y * stride + x + 1] + row;
                }
            }
            const side2 = (2 * R + 1) * (2 * R + 1);
            for (let y = R; y < lh - R; y++)
                for (let x = R; x < lw - R; x++) {
                    const s = integ[(y + R + 1) * stride + x + R + 1] - integ[(y - R) * stride + x + R + 1] - integ[(y + R + 1) * stride + x - R] + integ[(y - R) * stride + x - R];
                    if (s === side2) {
                        valid[y * lw + x] = 1;
                        validList.push(y * lw + x);
                    }
                }
        }
        if (validList.length === 0) {
            // Aucune pièce source à cette échelle : diffusion depuis les pixels connus.
            if (li < levels.length - 1)
                upsampleInto(levels[li + 1], L);
            const known = new Uint8Array(ln);
            for (let i = 0; i < ln; i++)
                known[i] = lhole[i] ? 0 : 1;
            inpaintHarmonic(rgb, lw, lh, lhole, known, 80);
            prevNnf = undefined;
            continue;
        }
        // Pixels cibles : centres des pièces qui touchent le trou (trou dilaté de R), clampés pour que la pièce reste dans l'image.
        const targets = [];
        const isTarget = new Int32Array(ln).fill(-1);
        for (let y = 0; y < lh; y++)
            for (let x = 0; x < lw; x++) {
                let touch = false;
                for (let dy = -R; dy <= R && !touch; dy++) {
                    const yy = y + dy;
                    if (yy < 0 || yy >= lh)
                        continue;
                    for (let dx = -R; dx <= R; dx++) {
                        const xx = x + dx;
                        if (xx >= 0 && xx < lw && lhole[yy * lw + xx]) {
                            touch = true;
                            break;
                        }
                    }
                }
                if (touch) {
                    isTarget[y * lw + x] = targets.length;
                    targets.push(y * lw + x);
                }
            }
        // Estimée de départ du trou à cette échelle : celle de l'échelle grossière agrandie.
        if (li < levels.length - 1)
            upsampleInto(levels[li + 1], L);
        const nt = targets.length;
        const nnf = new Int32Array(nt);
        const cost = new Float64Array(nt);
        const randomValid = () => validList[Math.floor(rand() * validList.length)];
        for (let k = 0; k < nt; k++) {
            let s = -1;
            if (prevNnf) {
                const t = targets[k];
                const tx = t % lw;
                const ty = (t - tx) / lw;
                const pw = prevW;
                const px = Math.min(pw - 1, tx >> 1);
                const py = ty >> 1;
                const pm = prevNnf[py * pw + px] ?? -1;
                if (pm >= 0) {
                    const sx = 2 * (pm % pw) + (tx & 1);
                    const sy = 2 * Math.floor(pm / pw) + (ty & 1);
                    if (sx >= 0 && sy >= 0 && sx < lw && sy < lh && valid[sy * lw + sx])
                        s = sy * lw + sx;
                }
            }
            nnf[k] = s >= 0 ? s : randomValid();
        }
        // Distance entre la pièce cible (estimée courante) et une pièce source, coupée au-delà de `best`. Les pixels hors image comptent 0.
        const dist = (t, s, best) => {
            const tx = t % lw;
            const ty = (t - tx) / lw;
            let d = 0;
            for (let dy = -R; dy <= R; dy++) {
                const yy = ty + dy;
                if (yy < 0 || yy >= lh)
                    continue;
                const rowT = yy * lw;
                const rowS = s + dy * lw;
                for (let dx = -R; dx <= R; dx++) {
                    const xx = tx + dx;
                    if (xx < 0 || xx >= lw)
                        continue;
                    const a = (rowT + xx) * 3;
                    const b = (rowS + dx) * 3;
                    const e0 = rgb[a] - rgb[b];
                    const e1 = rgb[a + 1] - rgb[b + 1];
                    const e2 = rgb[a + 2] - rgb[b + 2];
                    d += e0 * e0 + e1 * e1 + e2 * e2;
                }
                if (d >= best)
                    return d;
            }
            return d;
        };
        // Première passe à l'échelle grossière : seuls les pixels connus comptent (l'estimée du trou n'est qu'une diffusion floue ; s'y fier
        // ferait recopier sa teinte, celle du liseré des glyphes, dans tout le trou).
        const full2 = (2 * R + 1) * (2 * R + 1);
        const distKnown = (t, s) => {
            const tx = t % lw;
            const ty = (t - tx) / lw;
            let d = 0;
            let k = 0;
            for (let dy = -R; dy <= R; dy++) {
                const yy = ty + dy;
                if (yy < 0 || yy >= lh)
                    continue;
                for (let dx = -R; dx <= R; dx++) {
                    const xx = tx + dx;
                    if (xx < 0 || xx >= lw || lhole[yy * lw + xx])
                        continue;
                    const a = (yy * lw + xx) * 3;
                    const b = (s + dy * lw + dx) * 3;
                    const e0 = rgb[a] - rgb[b];
                    const e1 = rgb[a + 1] - rgb[b + 1];
                    const e2 = rgb[a + 2] - rgb[b + 2];
                    d += e0 * e0 + e1 * e1 + e2 * e2;
                    k++;
                }
            }
            return k < 4 ? Infinity : (d * full2) / k;
        };
        const emIters = li === 0 ? 3 : li === levels.length - 1 ? 6 : 4;
        const searchRadius = Math.max(lw, lh);
        const accum = new Float64Array(ln * 3);
        const wsum = new Float64Array(ln);
        for (let em = 0; em < emIters; em++) {
            const masked = em === 0 && li === levels.length - 1;
            const D = masked ? (t, s2) => distKnown(t, s2) : dist;
            for (let k = 0; k < nt; k++)
                cost[k] = D(targets[k], nnf[k], Infinity);
            for (let pass = 0; pass < 2; pass++) {
                const fwd = (em + pass) % 2 === 0;
                for (let q = 0; q < nt; q++) {
                    const k = fwd ? q : nt - 1 - q;
                    const t = targets[k];
                    const tx = t % lw;
                    let best = cost[k];
                    let bestS = nnf[k];
                    // Propagation : la correspondance du voisin, décalée d'un pixel.
                    const dir = fwd ? -1 : 1;
                    const ty = (t - tx) / lw;
                    for (let side = 0; side < 2; side++) {
                        const nx = side === 0 ? tx + dir : tx;
                        const ny = side === 0 ? ty : ty + dir;
                        if (nx < 0 || ny < 0 || nx >= lw || ny >= lh)
                            continue;
                        const kn = isTarget[ny * lw + nx];
                        if (kn < 0)
                            continue;
                        const m = nnf[kn];
                        const sx = (m % lw) + (tx - nx);
                        const sy = Math.floor(m / lw) + (ty - ny);
                        if (sx < 0 || sy < 0 || sx >= lw || sy >= lh)
                            continue;
                        const cand = sy * lw + sx;
                        if (!valid[cand] || cand === bestS)
                            continue;
                        const d = D(t, cand, best);
                        if (d < best) {
                            best = d;
                            bestS = cand;
                        }
                    }
                    // Recherche aléatoire autour de la meilleure, rayon divisé par deux à chaque essai.
                    const bx = bestS % lw;
                    const by = (bestS - bx) / lw;
                    for (let rad = searchRadius; rad >= 1; rad >>= 1) {
                        const sx = Math.round(bx + (rand() * 2 - 1) * rad);
                        const sy = Math.round(by + (rand() * 2 - 1) * rad);
                        if (sx < 0 || sy < 0 || sx >= lw || sy >= lh)
                            continue;
                        const cand = sy * lw + sx;
                        if (!valid[cand])
                            continue;
                        const d = D(t, cand, best);
                        if (d < best) {
                            best = d;
                            bestS = cand;
                        }
                    }
                    // Un essai entièrement aléatoire : évite de rester coincé dans une région de sources.
                    const far = randomValid();
                    const dfar = D(t, far, best);
                    if (dfar < best) {
                        best = dfar;
                        bestS = far;
                    }
                    nnf[k] = bestS;
                    cost[k] = best;
                }
            }
            // Vote : chaque pixel du trou = moyenne des pixels que lui proposent les pièces qui le recouvrent, pondérée par leur ressemblance.
            accum.fill(0);
            wsum.fill(0);
            let sigma = 0;
            let finite = 0;
            for (let k = 0; k < nt; k++)
                if (Number.isFinite(cost[k])) {
                    sigma += cost[k];
                    finite++;
                }
            sigma = Math.max(1, sigma / Math.max(1, finite));
            for (let k = 0; k < nt; k++) {
                const t = targets[k];
                const s = nnf[k];
                const tx = t % lw;
                const ty = (t - tx) / lw;
                const wt = Math.exp(-cost[k] / (2 * sigma)) + 1e-6;
                for (let dy = -R; dy <= R; dy++) {
                    const yy = ty + dy;
                    if (yy < 0 || yy >= lh)
                        continue;
                    for (let dx = -R; dx <= R; dx++) {
                        const xx = tx + dx;
                        if (xx < 0 || xx >= lw)
                            continue;
                        const p = yy * lw + xx;
                        if (!lhole[p])
                            continue;
                        const sp = s + dy * lw + dx;
                        accum[p * 3] = accum[p * 3] + wt * rgb[sp * 3];
                        accum[p * 3 + 1] = accum[p * 3 + 1] + wt * rgb[sp * 3 + 1];
                        accum[p * 3 + 2] = accum[p * 3 + 2] + wt * rgb[sp * 3 + 2];
                        wsum[p] = wsum[p] + wt;
                    }
                }
            }
            for (let p = 0; p < ln; p++) {
                if (!lhole[p] || wsum[p] <= 0)
                    continue;
                rgb[p * 3] = accum[p * 3] / wsum[p];
                rgb[p * 3 + 1] = accum[p * 3 + 1] / wsum[p];
                rgb[p * 3 + 2] = accum[p * 3 + 2] / wsum[p];
            }
        }
        // Correspondances par pixel (pour l'échelle suivante).
        const full = new Int32Array(ln).fill(-1);
        for (let k = 0; k < nt; k++)
            full[targets[k]] = nnf[k];
        prevNnf = full;
        prevW = lw;
    }
    return base.rgb;
}
/** Estimée du trou de `fine` = pixels de `coarse` agrandis (bilinéaire). */
function upsampleInto(coarse, fine) {
    const { w, h } = fine;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (!fine.hole[i])
                continue;
            const fx = Math.min(coarse.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
            const fy = Math.min(coarse.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
            const x0 = Math.floor(fx);
            const y0 = Math.floor(fy);
            const x1 = Math.min(coarse.w - 1, x0 + 1);
            const y1 = Math.min(coarse.h - 1, y0 + 1);
            const ax = fx - x0;
            const ay = fy - y0;
            for (let c = 0; c < 3; c++) {
                const v00 = coarse.rgb[(y0 * coarse.w + x0) * 3 + c];
                const v10 = coarse.rgb[(y0 * coarse.w + x1) * 3 + c];
                const v01 = coarse.rgb[(y1 * coarse.w + x0) * 3 + c];
                const v11 = coarse.rgb[(y1 * coarse.w + x1) * 3 + c];
                fine.rgb[i * 3 + c] = (v00 * (1 - ax) + v10 * ax) * (1 - ay) + (v01 * (1 - ax) + v11 * ax) * ay;
            }
        }
}
//# sourceMappingURL=patchmatch.js.map