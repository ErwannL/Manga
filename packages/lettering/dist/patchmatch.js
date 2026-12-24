// Reconstruction par exemplaires (PatchMatch multi-échelle, à la Wexler et al.) : chaque pixel à reconstruire reçoit la moyenne
// pondérée des pixels correspondants des pièces sources les plus ressemblantes (pièces 7x7 entièrement hors de la zone effacée). Les
// correspondances sont cherchées par propagation et recherche aléatoire (PatchMatch), d'abord sur une copie réduite (la structure :
// bords de vêtement, aplat sombre, ombre), puis affinées à chaque échelle (le détail : grain, traits fins). Le dessin effacé sous une
// onomatopée est ainsi prolongé par de vrais morceaux du dessin voisin, pas par une plaque lissée.
import { dilate3, distanceToZero, floodComponent, inpaintHarmonic } from './pixelops.js';
/** Rayon des pièces (côté 2R+1 = 9 px : assez de contexte pour suivre un bord de vêtement sans recopier une autre matière). */
const R = 4;
const MAX_LEVELS = 5;
/** Pièces sources entières en deçà desquelles une échelle réduite n'est pas utilisée. */
const MIN_SOURCES = 150;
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
/** Trou dont le pourtour est un aplat (gouttière, nuit, papier) : part des pixels du pourtour proches de sa médiane, et écart toléré. */
const FLAT_SHARE = 0.97;
const FLAT_TOL = 12;
/** Pourtour lu (px) autour d'un trou pour savoir s'il est posé sur un aplat. */
const FLAT_RING = 5;
/**
 * Parties du trou posées sur un aplat : prolongées directement (exact et immédiat). Renvoie le trou restant, à reconstruire par
 * exemplaires : les lettres qui chevauchent un vrai dessin.
 */
function fillFlatParts(rgb, w, h, hole) {
    const rest = new Uint8Array(hole);
    const seen = new Uint8Array(w * h);
    const mark = new Int32Array(w * h);
    let id = 0;
    for (let i = 0; i < hole.length; i++) {
        if (!hole[i] || seen[i])
            continue;
        const { pixels } = floodComponent(hole, w, h, i, seen);
        id++;
        // Pourtour : pixels connus à moins de `FLAT_RING` px, de proche en proche.
        const ring = [];
        let front = pixels;
        for (const p of pixels)
            mark[p] = id;
        for (let step = 0; step < FLAT_RING; step++) {
            const next = [];
            for (const p of front) {
                const x = p % w;
                for (const j of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
                    if (j < 0 || j >= mark.length || mark[j] === id || hole[j])
                        continue;
                    mark[j] = id;
                    next.push(j);
                    ring.push(j);
                }
            }
            front = next;
        }
        if (ring.length < 8)
            continue;
        const med = [0, 1, 2].map((c) => {
            const v = Float32Array.from(ring, (p) => rgb[p * 3 + c]).sort();
            return v[v.length >> 1];
        });
        let close = 0;
        for (const p of ring)
            if (Math.abs(rgb[p * 3] - med[0]) <= FLAT_TOL && Math.abs(rgb[p * 3 + 1] - med[1]) <= FLAT_TOL && Math.abs(rgb[p * 3 + 2] - med[2]) <= FLAT_TOL)
                close++;
        if (close < FLAT_SHARE * ring.length)
            continue;
        for (const p of pixels) {
            rest[p] = 0;
            rgb[p * 3] = med[0];
            rgb[p * 3 + 1] = med[1];
            rgb[p * 3 + 2] = med[2];
        }
    }
    return rest;
}
/** Bord de case : nombre minimal de points alignés, points essayés au plus, tours de recherche, largeur (px) de la bande vérifiée de part et d'autre. */
const EDGE_MIN_POINTS = 28;
const EDGE_MAX_POINTS = 900;
const EDGE_TRIES = 120;
const EDGE_BAND = 10;
/** Part minimale de l'aplat du côté gouttière, et maximale du côté du dessin. */
const GUTTER_SIDE = 0.93;
const ART_SIDE = 0.45;
/** Colonnes [début, fin] où `a * x` peut tomber entre `lo` et `hi` (marge de 2 px : l'appelant refait le test exact). */
function rowSpan(a, lo, hi, w) {
    if (Math.abs(a) < 1e-6)
        return lo - 1 <= 0 && hi + 1 >= 0 ? [0, w - 1] : [0, -1];
    const p = lo / a;
    const q = hi / a;
    return [Math.max(0, Math.floor(Math.min(p, q)) - 2), Math.min(w - 1, Math.ceil(Math.max(p, q)) + 2)];
}
/**
 * Gouttière : quand des lettres chevauchent le bord droit d'une case, la partie du trou située du côté de l'aplat (noir, blanc) est
 * remplie de sa couleur, exactement jusqu'au bord prolongé en ligne droite. Le reste du trou est le dessin de la case. `hole` est modifié.
 * Renvoie tous les pixels situés hors de la case (undefined si aucun bord droit n'est sûr).
 */
function fillGutter(rgb, w, h, hole, rand) {
    let beyond;
    const n = w * h;
    const near = dilate3(hole, w, h, 2);
    // Couleurs dominantes : une case par tranche de 16 niveaux et par canal (12 bits), dans l'ordre d'apparition.
    const slots = new Int32Array(4096).fill(-1);
    const bins = [];
    let known = 0;
    for (let i = 0; i < n; i++) {
        if (near[i])
            continue;
        known++;
        const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const e = bins[slots[key]];
        if (e) {
            e.n++;
            e.r += r;
            e.g += g;
            e.b += b;
        }
        else
            slots[key] = bins.push({ n: 1, r, g, b }) - 1;
    }
    const ring = dilate3(hole, w, h, EDGE_BAND);
    for (const e of [...bins].sort((a, b) => b.n - a.n).slice(0, 2)) {
        if (e.n < 0.08 * known)
            break;
        const c = [e.r / e.n, e.g / e.n, e.b / e.n];
        const flatMask = new Uint8Array(n);
        for (let i = 0, o = 0; i < n; i++, o += 3)
            if (Math.abs(rgb[o] - c[0]) <= FLAT_TOL && Math.abs(rgb[o + 1] - c[1]) <= FLAT_TOL && Math.abs(rgb[o + 2] - c[2]) <= FLAT_TOL)
                flatMask[i] = 1;
        const like = (i) => flatMask[i] === 1;
        // Points du bord de l'aplat, parmi les pixels connus.
        let pts = [];
        for (let y = 1; y < h - 1; y++)
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                if (near[i] || !like(i))
                    continue;
                if ((!near[i + 1] && !like(i + 1)) || (!near[i - 1] && !like(i - 1)) || (!near[i + w] && !like(i + w)) || (!near[i - w] && !like(i - w)))
                    pts.push([x, y]);
            }
        // Un point sur `every` suffit à trouver les droites ; les seuils sont ramenés à l'échelle.
        const every = Math.max(1, Math.floor(pts.length / EDGE_MAX_POINTS));
        if (every > 1)
            pts = pts.filter((_, k) => k % every === 0);
        const lines = [];
        while (lines.length < 4 && pts.length >= EDGE_MIN_POINTS / every) {
            let best;
            for (let t = 0; t < EDGE_TRIES; t++) {
                const a = pts[Math.floor(rand() * pts.length)];
                const b = pts[Math.floor(rand() * pts.length)];
                const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (len < 16)
                    continue;
                const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
                const line = { nx, ny, c: nx * a[0] + ny * a[1] };
                let count = 0;
                for (const p of pts)
                    if (Math.abs(nx * p[0] + ny * p[1] - line.c) <= 1)
                        count++;
                if (!best || count > best.count)
                    best = { line, count };
            }
            if (!best || best.count < EDGE_MIN_POINTS / every)
                break;
            const { nx, ny, c: k } = best.line;
            // Portion de la droite où le bord se voit vraiment : au-delà (coin de la case), les deux côtés sont de la gouttière.
            let from = Infinity;
            let to = -Infinity;
            for (const p of pts) {
                if (Math.abs(nx * p[0] + ny * p[1] - k) > 1)
                    continue;
                const along = ny * p[0] - nx * p[1];
                if (along < from)
                    from = along;
                if (along > to)
                    to = along;
            }
            pts = pts.filter((p) => Math.abs(nx * p[0] + ny * p[1] - k) > 2.5);
            // De quel côté est l'aplat ? Vérifié sur les pixels connus voisins du trou et de la ligne.
            const side = [0, 0, 0, 0];
            for (let y = 0; y < h; y++) {
                // Seuls les pixels de la bande autour de la droite comptent : la ligne est réduite (avec une marge) à ce qui peut y tomber.
                const [bx0, bx1] = rowSpan(nx, k - ny * y - EDGE_BAND, k - ny * y + EDGE_BAND, w);
                const [ax0, ax1] = rowSpan(ny, from + nx * y, to + nx * y, w);
                for (let x = Math.max(bx0, ax0), end = Math.min(bx1, ax1); x <= end; x++) {
                    const i = y * w + x;
                    const d = nx * x + ny * y - k;
                    const along = ny * x - nx * y;
                    if (near[i] || Math.abs(d) < 1.5 || Math.abs(d) > EDGE_BAND || along < from || along > to)
                        continue;
                    const o = d > 0 ? 0 : 2;
                    side[o]++;
                    if (like(i))
                        side[o + 1]++;
                }
            }
            const plus = side[1] / Math.max(1, side[0]);
            const minus = side[3] / Math.max(1, side[2]);
            if (plus >= GUTTER_SIDE && minus <= ART_SIDE)
                lines.push(best.line);
            else if (minus >= GUTTER_SIDE && plus <= ART_SIDE)
                lines.push({ nx: -nx, ny: -ny, c: -k });
        }
        if (lines.length === 0)
            continue;
        const gutter = new Uint8Array(n);
        for (const { nx, ny, c: k } of lines)
            for (let y = 0, i = 0; y < h; y++)
                for (let x = 0; x < w; x++, i++)
                    if (nx * x + ny * y - k > -0.5)
                        gutter[i] = 1;
        // La case est l'intersection des demi-plans : autour du trou, tout ce qui tombe dehors doit bien être l'aplat.
        let out = 0;
        let flat = 0;
        for (let i = 0; i < n; i++) {
            if (!ring[i] || near[i] || !gutter[i])
                continue;
            out++;
            if (like(i))
                flat++;
        }
        if (out < 20 || flat < GUTTER_SIDE * out)
            continue;
        beyond ??= new Uint8Array(n);
        for (let i = 0; i < n; i++) {
            if (!gutter[i])
                continue;
            beyond[i] = 1;
            if (!hole[i])
                continue;
            hole[i] = 0;
            rgb[i * 3] = c[0];
            rgb[i * 3 + 1] = c[1];
            rgb[i * 3 + 2] = c[2];
        }
    }
    return beyond;
}
/** Pièces cherchées, au plus, à une échelle : au-delà, on cherche sur une copie réduite et l'échelle fine ne fait qu'ajuster. */
const MAX_SEARCH_TARGETS = 14_000;
/** Écart moyen (par canal) que « coûte » une source éloignée d'une taille de trou : à ressemblance égale, le dessin voisin l'emporte. */
const FAR_COST = 16;
/**
 * Remplit les pixels `hole` de `data` (RGBA, w x h) à partir de pièces prises dans `source` (pixels fiables, hors trou). Renvoie 3 canaux
 * flottants par pixel (les pixels hors trou gardent leur valeur). Les parties du trou posées sur un aplat le prolongent directement. Repli
 * sur la diffusion harmonique quand il n'y a pas de pièce source.
 */
export function inpaintPatches(data, w, h, hole, source, seed = 1) {
    const n = w * h;
    const rgb0 = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        rgb0[i * 3] = data[i * 4] ?? 0;
        rgb0[i * 3 + 1] = data[i * 4 + 1] ?? 0;
        rgb0[i * 3 + 2] = data[i * 4 + 2] ?? 0;
    }
    const rand = mulberry32(seed * 2654435761 + w * 131 + h);
    const todo = fillFlatParts(rgb0, w, h, hole);
    const beyond = todo.some((v) => v === 1) ? fillGutter(rgb0, w, h, todo, rand) : undefined;
    // Bord de case connu : le dessin est prolongé un peu au-delà du bord, à partir du seul dessin, puis la gouttière est remise par-dessus.
    // Sans cela, l'aplat noir voisin « bave » dans la case.
    const kept = beyond && new Float32Array(rgb0);
    if (beyond) {
        const near = dilate3(todo, w, h, 2 * R);
        for (let i = 0; i < n; i++)
            if (beyond[i] && near[i])
                todo[i] = 1;
    }
    const base = { w, h, rgb: rgb0, hole: todo, src: new Uint8Array(n) };
    let hx0 = w, hy0 = h, hx1 = -1, hy1 = -1;
    for (let i = 0; i < n; i++) {
        base.src[i] = source[i] && !hole[i] && !beyond?.[i] ? 1 : 0;
        if (!todo[i])
            continue;
        const x = i % w;
        const y = (i - x) / w;
        if (x < hx0)
            hx0 = x;
        if (x > hx1)
            hx1 = x;
        if (y < hy0)
            hy0 = y;
        if (y > hy1)
            hy1 = y;
    }
    if (hx1 < 0)
        return base.rgb;
    const span = Math.max(48, 0.5 * Math.max(hx1 - hx0, hy1 - hy0));
    const levels = [base];
    // Profondeur de la pyramide : on réduit tant que le trou est « épais » (rayon inscrit > 2R) : un trou fin (traits de glyphes) se
    // reconstruit avec son voisinage immédiat ; le réduire davantage le ferait fondre en une tache où le décor dominant déborderait.
    const depth = distanceToZero(todo, w, h);
    let radius = 0;
    for (let i = 0; i < n; i++)
        if (depth[i] > radius)
            radius = depth[i];
    while (levels.length < MAX_LEVELS && radius > 2 * R) {
        const top = levels[levels.length - 1];
        if (top.w < 8 * R || top.h < 8 * R)
            break;
        const next = downsample(top);
        // Trop réduit, le dessin autour du trou ne contient presque plus de pièces entières : la structure serait choisie au hasard.
        if (validCentres(next.src, next.w, next.h).list.length < MIN_SOURCES)
            break;
        levels.push(next);
        radius /= 2;
    }
    // Échelle la plus grossière : première estimée construite couche par couche depuis le bord du trou, avec de vrais morceaux du dessin.
    let prevNnf;
    let prevW = 0;
    const start = peel(levels[levels.length - 1], rand);
    for (let li = levels.length - 1; li >= 0; li--) {
        const L = levels[li];
        const { w: lw, h: lh, rgb, hole: lhole, src } = L;
        const ln = lw * lh;
        const { valid, list: validList } = validCentres(src, lw, lh);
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
        const { targets, index: isTarget } = targetCentres(lhole, lw, lh);
        // Estimée de départ du trou à cette échelle : celle de l'échelle grossière agrandie.
        if (li < levels.length - 1)
            upsampleInto(levels[li + 1], L);
        const nt = targets.length;
        const nnf = new Int32Array(nt);
        const cost = new Float64Array(nt);
        const randomValid = () => validList[Math.floor(rand() * validList.length)];
        let inherited = 0;
        for (let k = 0; k < nt; k++) {
            let s = li === levels.length - 1 ? start[targets[k]] : -1;
            if (prevNnf) {
                const t = targets[k];
                const tx = t % lw;
                const ty = (t - tx) / lw;
                const pm = prevNnf[(ty >> 1) * prevW + Math.min(prevW - 1, tx >> 1)] ?? -1;
                if (pm >= 0) {
                    const sx = 2 * (pm % prevW) + (tx & 1);
                    const sy = 2 * Math.floor(pm / prevW) + (ty & 1);
                    if (sx < lw && sy < lh && valid[sy * lw + sx])
                        s = sy * lw + sx;
                }
            }
            if (s >= 0)
                inherited++;
            nnf[k] = s >= 0 ? s : randomValid();
        }
        // Coût d'éloignement : par pixel de pièce, au carré de la distance rapportée à la taille du trou (à cette échelle).
        const lspan = span / 2 ** li;
        const farK = ((2 * R + 1) * (2 * R + 1) * 3 * FAR_COST * FAR_COST) / (lspan * lspan);
        // Distance entre la pièce cible (estimée courante) et une pièce source, coupée au-delà de `best`. Les pixels hors image comptent 0.
        const dist = (t, s, best) => {
            const tx = t % lw;
            const ty = (t - tx) / lw;
            const sx = s % lw;
            const sy = (s - sx) / lw;
            let d = farK * ((sx - tx) * (sx - tx) + (sy - ty) * (sy - ty));
            if (d >= best)
                return d;
            const x0 = tx < R ? -tx : -R;
            const x1 = tx > lw - 1 - R ? lw - 1 - tx : R;
            const y0 = ty < R ? -ty : -R;
            const y1 = ty > lh - 1 - R ? lh - 1 - ty : R;
            for (let dy = y0; dy <= y1; dy++) {
                let a = (t + dy * lw + x0) * 3;
                let b = (s + dy * lw + x0) * 3;
                for (let dx = x0; dx <= x1; dx++, a += 3, b += 3) {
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
        const coarsest = li === levels.length - 1;
        // Grande échelle fine dont les correspondances viennent de l'échelle réduite : un seul ajustement local suffit.
        const refineOnly = !coarsest && nt > MAX_SEARCH_TARGETS && inherited > 0.5 * nt;
        const emIters = coarsest ? 6 : refineOnly ? 1 : li === 0 ? 2 : 3;
        const passes = refineOnly ? 1 : 2;
        const searchRadius = refineOnly ? 4 : Math.max(8, Math.min(Math.max(lw, lh), Math.round(2 * lspan)));
        const accum = new Float32Array(ln * 3);
        const wsum = new Float32Array(ln);
        for (let em = 0; em < emIters; em++) {
            for (let k = 0; k < nt; k++)
                cost[k] = dist(targets[k], nnf[k], Infinity);
            for (let pass = 0; pass < passes; pass++) {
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
                        const cand = nnf[kn] + (side === 0 ? -dir : -dir * lw);
                        if (cand < 0 || cand >= ln || !valid[cand] || cand === bestS)
                            continue;
                        const d = dist(t, cand, best);
                        if (d < best) {
                            best = d;
                            bestS = cand;
                        }
                    }
                    // Recherche aléatoire autour de la meilleure, rayon divisé par deux à chaque essai.
                    for (let rad = searchRadius; rad >= 1; rad >>= 1) {
                        const bx = bestS % lw;
                        const by = (bestS - bx) / lw;
                        const sx = Math.round(bx + (rand() * 2 - 1) * rad);
                        const sy = Math.round(by + (rand() * 2 - 1) * rad);
                        if (sx < 0 || sy < 0 || sx >= lw || sy >= lh)
                            continue;
                        const cand = sy * lw + sx;
                        if (!valid[cand] || cand === bestS)
                            continue;
                        const d = dist(t, cand, best);
                        if (d < best) {
                            best = d;
                            bestS = cand;
                        }
                    }
                    // Un essai entièrement aléatoire : évite de rester coincé dans une région de sources.
                    if (!refineOnly && pass === 0) {
                        const far = randomValid();
                        const dfar = dist(t, far, best);
                        if (dfar < best) {
                            best = dfar;
                            bestS = far;
                        }
                    }
                    nnf[k] = bestS;
                    cost[k] = best;
                }
            }
            // Vote : chaque pixel du trou = moyenne des pixels que lui proposent les pièces qui le recouvrent, pondérée par leur ressemblance. Au
            // tout dernier tour, seules les pièces centrées tout près votent : le grain et les traits copiés restent nets.
            accum.fill(0);
            wsum.fill(0);
            let sigma = 0;
            for (let k = 0; k < nt; k++)
                sigma += cost[k];
            sigma = Math.max(1, sigma / Math.max(1, nt));
            const reach = li === 0 && em === emIters - 1 ? 1 : R;
            for (let k = 0; k < nt; k++) {
                const t = targets[k];
                const s = nnf[k];
                const tx = t % lw;
                const ty = (t - tx) / lw;
                const wt = Math.exp(-cost[k] / (2 * sigma)) + 1e-6;
                for (let dy = Math.max(-reach, -ty); dy <= reach && ty + dy < lh; dy++) {
                    for (let dx = Math.max(-reach, -tx); dx <= reach && tx + dx < lw; dx++) {
                        const p = t + dy * lw + dx;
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
    if (beyond && kept)
        for (let i = 0; i < n; i++)
            if (beyond[i])
                for (let c = 0; c < 3; c++)
                    base.rgb[i * 3 + c] = kept[i * 3 + c];
    return base.rgb;
}
/** Essais au hasard par pièce, dans l'épluchage : autour d'elle, puis partout (au moins). */
const PEEL_LOCAL = 28;
const PEEL_ANY = 14;
/** Comparaisons de pièces, en tout, dans l'épluchage : un petit trou est comparé à toutes les sources (une rayure garde son pas). */
const PEEL_BUDGET = 150_000;
/**
 * Première estimée du trou à l'échelle grossière : couche par couche depuis le bord, chaque pixel reçoit le centre de la pièce source qui
 * ressemble le plus à ce qui est déjà connu autour de lui (ses voisins proposent la suite de leur propre pièce). Une diffusion mélangerait
 * les teintes des deux rives (noir et bleu donnent un bleu sombre) et le mélange se propagerait à toutes les échelles. Renvoie la
 * correspondance choisie pour chaque pixel du trou (-1 ailleurs).
 */
function peel(l, rand) {
    const { w, h, rgb, hole } = l;
    const { valid, list } = validCentres(l.src, w, h);
    const from = new Int32Array(w * h).fill(-1);
    const known = new Uint8Array(w * h);
    for (let i = 0; i < known.length; i++)
        known[i] = hole[i] ? 0 : 1;
    if (list.length === 0) {
        inpaintHarmonic(rgb, w, h, hole, known, 60);
        return from;
    }
    const area = (2 * R + 1) * (2 * R + 1);
    const cost = (t, s, best) => {
        const tx = t % w;
        const ty = (t - tx) / w;
        const sx = s % w;
        const sy = (s - sx) / w;
        const far = (3 * FAR_COST * FAR_COST * ((sx - tx) * (sx - tx) + (sy - ty) * (sy - ty))) / Math.max(400, 0.25 * w * h);
        if (far >= best)
            return best;
        let d = 0;
        let k = 0;
        for (let dy = Math.max(-R, -ty); dy <= R && ty + dy < h; dy++) {
            for (let dx = Math.max(-R, -tx); dx <= R && tx + dx < w; dx++) {
                const p = t + dy * w + dx;
                if (!known[p])
                    continue;
                const q = s + dy * w + dx;
                const e0 = rgb[p * 3] - rgb[q * 3];
                const e1 = rgb[p * 3 + 1] - rgb[q * 3 + 1];
                const e2 = rgb[p * 3 + 2] - rgb[q * 3 + 2];
                d += e0 * e0 + e1 * e1 + e2 * e2;
                k++;
            }
            // Déjà pire, même si tous les pixels restants étaient identiques.
            if (d > (best - far) * area)
                return best;
        }
        const c = k === 0 ? Infinity : d / k + far;
        return c < best ? c : best;
    };
    let layer = [];
    const next = (i) => {
        const x = i % w;
        return [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < w * (h - 1) ? i + w : -1].filter((j) => j >= 0);
    };
    const queued = new Uint8Array(w * h);
    for (let i = 0; i < hole.length; i++)
        if (hole[i] && next(i).some((j) => known[j])) {
            layer.push(i);
            queued[i] = 1;
        }
    let holes = 0;
    for (let i = 0; i < hole.length; i++)
        holes += hole[i];
    const tries = Math.max(PEEL_ANY, Math.floor(PEEL_BUDGET / Math.max(1, holes)));
    const all = tries >= list.length;
    while (layer.length > 0) {
        for (const t of layer) {
            let best = Infinity;
            let bestS = -1;
            const attempt = (s) => {
                if (s < 0 || s >= valid.length || !valid[s])
                    return;
                const c = cost(t, s, best);
                if (c < best) {
                    best = c;
                    bestS = s;
                }
            };
            const tx = t % w;
            const ty = (t - tx) / w;
            for (const j of next(t))
                if (from[j] >= 0)
                    attempt(from[j] + (t - j));
            if (all)
                for (const s of list)
                    attempt(s);
            for (let k = 0; !all && k < PEEL_LOCAL; k++) {
                const rad = 6 + (k / PEEL_LOCAL) * 0.4 * Math.max(w, h);
                const sx = Math.round(tx + (rand() * 2 - 1) * rad);
                const sy = Math.round(ty + (rand() * 2 - 1) * rad);
                if (sx >= 0 && sy >= 0 && sx < w && sy < h)
                    attempt(sy * w + sx);
            }
            for (let k = 0; !all && k < tries; k++)
                attempt(list[Math.floor(rand() * list.length)]);
            if (bestS < 0)
                bestS = list[Math.floor(rand() * list.length)];
            from[t] = bestS;
        }
        for (const t of layer) {
            const s = from[t];
            rgb[t * 3] = rgb[s * 3];
            rgb[t * 3 + 1] = rgb[s * 3 + 1];
            rgb[t * 3 + 2] = rgb[s * 3 + 2];
        }
        const following = [];
        for (const t of layer)
            known[t] = 1;
        for (const t of layer)
            for (const j of next(t))
                if (hole[j] && !known[j] && !queued[j]) {
                    queued[j] = 1;
                    following.push(j);
                }
        layer = following;
    }
    return from;
}
/** Centres de pièces sources : la pièce entière est faite de pixels sources et tient dans l'image. */
function validCentres(src, w, h) {
    const stride = w + 1;
    const integ = new Int32Array(stride * (h + 1));
    for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) {
            row += src[y * w + x];
            integ[(y + 1) * stride + x + 1] = integ[y * stride + x + 1] + row;
        }
    }
    const valid = new Uint8Array(w * h);
    const list = [];
    const area = (2 * R + 1) * (2 * R + 1);
    for (let y = R; y < h - R; y++)
        for (let x = R; x < w - R; x++) {
            const s = integ[(y + R + 1) * stride + x + R + 1] - integ[(y - R) * stride + x + R + 1] - integ[(y + R + 1) * stride + x - R] + integ[(y - R) * stride + x - R];
            if (s === area) {
                valid[y * w + x] = 1;
                list.push(y * w + x);
            }
        }
    return { valid, list };
}
/** Pixels cibles : centres des pièces qui touchent le trou (trou dilaté de R). `index` : rang dans `targets`, -1 sinon. */
function targetCentres(hole, w, h) {
    const near = dilate3(hole, w, h, R);
    const index = new Int32Array(w * h).fill(-1);
    const targets = [];
    for (let i = 0; i < near.length; i++)
        if (near[i]) {
            index[i] = targets.length;
            targets.push(i);
        }
    return { targets, index };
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