// Reconstruction d'un fond texturé (aplat bruité, dégradé grainé, fumée, éclaboussures) sous un texte effacé : le fond lisse vient de la
// diffusion harmonique, le grain vient d'un échantillonnage par pièces (exemplaires) : la haute fréquence (pixel moins sa moyenne locale)
// est copiée depuis des pièces voisines non effacées dont la couleur moyenne ressemble à celle qu'on reconstruit et dont le bord colle
// avec les pixels connus. Les pièces se recouvrent (fenêtre en sinus carré) pour qu'aucune couture ne se voie.
import { inpaintByCluster, toFloatRgb } from './pixelops.js';
/** Rayon (px) de la moyenne locale : ce qui est plus fin est « grain », ce qui est plus large est « fond ». */
const LOW_RADIUS = 3;
/** Côté (px) des pièces copiées. */
const TILE = 10;
/** Candidats essayés par pièce. */
const CANDIDATES = 36;
/** Écart-type du grain (0..255) en dessous duquel le fond est jugé lisse : la diffusion seule suffit. */
export const SMOOTH_GRAIN = 0.9;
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
/** Moyenne locale (boîte de côté 2r+1) normalisée par les pixels de poids non nul. */
function localMean(src, weight, w, h, r) {
    const n = w * h;
    // Sommes cumulées horizontales puis verticales de (valeur * poids) et de poids.
    const acc = new Float64Array((w + 1) * (h + 1) * 4);
    const stride = w + 1;
    for (let y = 0; y < h; y++) {
        let r0 = 0, r1 = 0, r2 = 0, rw = 0;
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (weight[i]) {
                r0 += src[i * 3];
                r1 += src[i * 3 + 1];
                r2 += src[i * 3 + 2];
                rw += 1;
            }
            const o = ((y + 1) * stride + x + 1) * 4;
            const up = (y * stride + x + 1) * 4;
            acc[o] = acc[up] + r0;
            acc[o + 1] = acc[up + 1] + r1;
            acc[o + 2] = acc[up + 2] + r2;
            acc[o + 3] = acc[up + 3] + rw;
        }
    }
    const mean = new Float32Array(n * 3);
    const has = new Uint8Array(n);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const x0 = Math.max(0, x - r);
            const x1 = Math.min(w, x + r + 1);
            const y0 = Math.max(0, y - r);
            const y1 = Math.min(h, y + r + 1);
            const a = (y1 * stride + x1) * 4;
            const b = (y0 * stride + x1) * 4;
            const c = (y1 * stride + x0) * 4;
            const d = (y0 * stride + x0) * 4;
            const cnt = acc[a + 3] - acc[b + 3] - acc[c + 3] + acc[d + 3];
            if (cnt < 1)
                continue;
            const i = y * w + x;
            has[i] = 1;
            for (let k = 0; k < 3; k++)
                mean[i * 3 + k] = (acc[a + k] - acc[b + k] - acc[c + k] + acc[d + k]) / cnt;
        }
    return { mean, has };
}
/**
 * Remplit `unknown` à partir des pixels de `data` (RGBA) : fond lisse par diffusion harmonique (sur la moyenne locale des pixels
 * utilisables), puis grain recopié depuis des pièces voisines. `usable` = pixels fiables (ni glyphe ni halo) : sources et références.
 * Les pixels hors `unknown` gardent leur valeur d'origine.
 */
export function inpaintTextured(data, w, h, unknown, usable, seed = 1) {
    const n = w * h;
    const raw = toFloatRgb(data, n);
    const { mean, has } = localMean(raw, usable, w, h, LOW_RADIUS);
    // Fond lisse : la moyenne locale remplace les pixels connus (le grain n'est pas propagé par la diffusion).
    const base = Float32Array.from(raw);
    const known = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        if (unknown[i])
            continue;
        known[i] = 1;
        if (has[i] && usable[i]) {
            base[i * 3] = mean[i * 3];
            base[i * 3 + 1] = mean[i * 3 + 1];
            base[i * 3 + 2] = mean[i * 3 + 2];
        }
    }
    inpaintByCluster(base, w, h, unknown, known, 150, raw);
    // Grain des pixels utilisables : résidu (pixel - moyenne locale). Son niveau est un écart-type ROBUSTE (médiane des écarts absolus) :
    // quelques traits nets (rayons, bord d'un rond) ne font pas passer un dégradé lisse pour une texture, seul un grain dense compte.
    const resid = new Float32Array(n * 3);
    const sample = [];
    for (let i = 0; i < n; i++) {
        if (!usable[i] || !has[i])
            continue;
        let m = 0;
        for (let k = 0; k < 3; k++) {
            const r = raw[i * 3 + k] - mean[i * 3 + k];
            resid[i * 3 + k] = r;
            m += Math.abs(r);
        }
        sample.push(m / 3);
    }
    sample.sort((a, b) => a - b);
    const grain = sample.length === 0 ? 0 : 1.4826 * sample[Math.floor(sample.length / 2)];
    // Grain borné à ±2,5 écarts-types : une tache isolée (poussière, trait fin) ne se recopie pas en série dans la zone remplie.
    const lim = 2.5 * grain;
    for (let i = 0; i < resid.length; i++)
        resid[i] = Math.max(-lim, Math.min(lim, resid[i]));
    const out = Float32Array.from(raw);
    for (let i = 0; i < n; i++)
        if (unknown[i])
            for (let k = 0; k < 3; k++)
                out[i * 3 + k] = base[i * 3 + k];
    if (grain < SMOOTH_GRAIN)
        return { rgb: out, grain, tiles: 0 };
    // Pièces sources entièrement utilisables : sommes cumulées du masque.
    const stride = w + 1;
    const integral = new Uint32Array(stride * (h + 1));
    for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            row += usable[i] && has[i] ? 1 : 0;
            integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
        }
    }
    const allUsable = (x, y) => integral[(y + TILE) * stride + x + TILE] - integral[y * stride + x + TILE] - integral[(y + TILE) * stride + x] + integral[y * stride + x] === TILE * TILE;
    let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
    for (let i = 0; i < n; i++) {
        if (!unknown[i])
            continue;
        const x = i % w;
        const y = (i - x) / w;
        if (x < bx0)
            bx0 = x;
        if (x > bx1)
            bx1 = x;
        if (y < by0)
            by0 = y;
        if (y > by1)
            by1 = y;
    }
    if (bx1 < 0 || w < TILE || h < TILE)
        return { rgb: out, grain, tiles: 0 };
    const win = new Float32Array(TILE);
    for (let k = 0; k < TILE; k++)
        win[k] = Math.sin((Math.PI * (k + 0.5)) / TILE) ** 2;
    const accum = new Float32Array(n * 3);
    const w1 = new Float32Array(n);
    const w2 = new Float32Array(n);
    const rand = mulberry32(seed * 2654435761 + w * 31 + h);
    const step = TILE / 2;
    // Fenêtre de recherche des sources : autour de la pièce, large devant la zone à remplir.
    const reach = Math.max(40, Math.round(1.2 * Math.max(bx1 - bx0 + 1, by1 - by0 + 1)));
    let tiles = 0;
    const first = (v) => v - (((v % step) + step) % step);
    for (let ty = first(by0 - step); ty <= by1; ty += step)
        for (let tx = first(bx0 - step); tx <= bx1; tx += step) {
            const x = Math.min(Math.max(tx, 0), w - TILE);
            const y = Math.min(Math.max(ty, 0), h - TILE);
            let any = false;
            for (let j = 0; j < TILE && !any; j++)
                for (let i = 0; i < TILE; i++)
                    if (unknown[(y + j) * w + x + i]) {
                        any = true;
                        break;
                    }
            if (!any)
                continue;
            let bestCost = Infinity;
            let bestX = -1;
            let bestY = -1;
            for (let c = 0; c < CANDIDATES; c++) {
                const sx = Math.round(x + (rand() * 2 - 1) * reach);
                const sy = Math.round(y + (rand() * 2 - 1) * reach);
                if (sx < 0 || sy < 0 || sx + TILE > w || sy + TILE > h || !allUsable(sx, sy))
                    continue;
                let cost = 0;
                for (let j = 0; j < TILE && cost < bestCost; j++)
                    for (let i = 0; i < TILE; i++) {
                        const d = (y + j) * w + x + i;
                        const s = (sy + j) * w + sx + i;
                        for (let k = 0; k < 3; k++) {
                            // Couleur moyenne : celle du fond reconstruit ici (ton de la source proche du ton cible) ; grain : bord connu qui colle.
                            const dm = base[d * 3 + k] - mean[s * 3 + k];
                            cost += 0.5 * dm * dm;
                            if (known[d] && usable[d] && has[d]) {
                                const dr = resid[d * 3 + k] - resid[s * 3 + k];
                                cost += dr * dr;
                            }
                        }
                    }
                if (cost < bestCost) {
                    bestCost = cost;
                    bestX = sx;
                    bestY = sy;
                }
            }
            if (bestX < 0)
                continue;
            tiles++;
            for (let j = 0; j < TILE; j++)
                for (let i = 0; i < TILE; i++) {
                    const d = (y + j) * w + x + i;
                    if (!unknown[d])
                        continue;
                    const s = (bestY + j) * w + bestX + i;
                    const wt = win[i] * win[j];
                    w1[d] = w1[d] + wt;
                    w2[d] = w2[d] + wt * wt;
                    for (let k = 0; k < 3; k++)
                        accum[d * 3 + k] = accum[d * 3 + k] + wt * resid[s * 3 + k];
                }
        }
    for (let i = 0; i < n; i++) {
        if (!unknown[i] || w2[i] <= 0)
            continue;
        // Somme pondérée de résidus indépendants : normalisée par sqrt(sum w^2) pour garder la variance du grain.
        const norm = 1 / Math.sqrt(w2[i]);
        for (let k = 0; k < 3; k++)
            out[i * 3 + k] = Math.min(255, Math.max(0, base[i * 3 + k] + accum[i * 3 + k] * norm));
    }
    return { rgb: out, grain, tiles };
}
//# sourceMappingURL=texture.js.map