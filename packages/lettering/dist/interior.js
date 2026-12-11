// Intérieur réel d'une bulle, calculé sur les pixels : diffusion depuis le texte sur les pixels proches de la couleur de la bulle,
// bornée par le trait du contour (fermeture des petites brèches par érosion du fond), puis masque des glyphes, couleur de fond (mode
// des pixels sans glyphe), zone de texte inscrite (transformée en distance) et pièce de peinture (glyphes dilatés, bord adouci,
// jamais hors de l'intérieur).
import { clampRect, colorDistance, growRect, intersectRect, unionRect } from './mask.js';
import { refineGlyphs } from './glyph-refine.js';
import { inpaintPatches } from './patchmatch.js';
import { dilate3, dilateDisk, distanceToZero, erodeDisk, fillHoles, floodComponent, inpaintByCluster, inpaintHarmonic, modeColor, softMask, toFloatRgb } from './pixelops.js';
/** Écart de couleur (plus grand écart par canal) au-delà duquel un pixel n'est plus « du fond de la bulle ». */
export const FILL_TOLERANCE = 40;
/** Contour ouvert : marge (px) dont on élargit la boîte du texte quand elle s'ajoute à l'ellipse de la bulle. */
const BOUNDED_SEED_MARGIN = 14;
/** Recherche décalée : échelle de la forme de la boîte à laquelle le fond débordant est rogné. */
const CLIP_LEAK_SCALE = 1.15;
const inEllipse = (box, x, y, scale) => {
    const dx = (x - (box.x + box.width / 2)) / ((box.width / 2) * scale);
    const dy = (y - (box.y + box.height / 2)) / ((box.height / 2) * scale);
    return dx * dx + dy * dy <= 1;
};
/** Seaux de couleur les plus fréquents (16 niveaux par canal) d'une zone : couleurs candidates du fond. */
function candidateColors(px, inRegion, max) {
    const buckets = new Map();
    let total = 0;
    for (let i = 0; i < px.width * px.height; i++) {
        if (!inRegion[i])
            continue;
        const o = i * 4;
        if ((px.data[o + 3] ?? 255) < 128)
            continue;
        const r = px.data[o] ?? 0;
        const g = px.data[o + 1] ?? 0;
        const b = px.data[o + 2] ?? 0;
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const k = buckets.get(key);
        if (k) {
            k.n++;
            k.r += r;
            k.g += g;
            k.b += b;
        }
        else
            buckets.set(key, { n: 1, r, g, b });
        total++;
    }
    const sorted = [...buckets.values()].sort((a, b) => b.n - a.n);
    const out = [];
    for (const b of sorted) {
        if (out.length >= max)
            break;
        if (out.length > 0 && b.n < 0.08 * total)
            break;
        const c = { r: Math.round(b.r / b.n), g: Math.round(b.g / b.n), b: Math.round(b.b / b.n) };
        if (out.every((o) => colorDistance(o, c) > 24))
            out.push(c);
    }
    return out;
}
/**
 * Tente de trouver l'intérieur de la bulle autour de `input.seed`. Pour chaque couleur candidate du fond : pixels proches de la
 * couleur, érodés de k px (k = 1, 2, 3 : ferme les brèches du trait de moins de 2k px), composante qui recouvre le plus la zone de
 * recherche, rendue à sa taille (dilatation géodésique), trous remplis (les glyphes). Meilleur score = le plus de glyphes enfermés.
 * Contour ouvert (la diffusion déborde de la fenêtre) : on borne par la forme de la boîte du modèle. Undefined si rien de plausible.
 */
export function analyzeInterior(surface, input) {
    const { width: SW, height: SH } = surface;
    let tol = input.tol ?? FILL_TOLERANCE;
    const gx = Math.max(10, Math.round(input.bbox.width * 0.45));
    const gy = Math.max(10, Math.round(input.bbox.height * 0.45));
    const win = clampRect(unionRect(growRect(input.bbox, gx, gy), growRect(input.seed, 4, 4)), SW, SH);
    if (!win)
        return undefined;
    const px = surface.getPixels(win);
    const w = px.width;
    const h = px.height;
    const n = w * h;
    const margin = Math.max(8, Math.round(0.5 * Math.min(input.seed.width, input.seed.height)));
    const sr = intersectRect(growRect(input.seed, margin, margin), win);
    if (!sr)
        return undefined;
    const inSeed = new Uint8Array(n);
    let seedCount = 0;
    for (let y = sr.y - win.y; y < sr.y - win.y + sr.height; y++)
        for (let x = sr.x - win.x; x < sr.x - win.x + sr.width; x++) {
            inSeed[y * w + x] = 1;
            seedCount++;
        }
    if (seedCount < 9)
        return undefined;
    const cands = candidateColors(px, inSeed, 3);
    if (input.hint && cands.every((c) => colorDistance(c, input.hint) > 24))
        cands.push(input.hint);
    if (cands.length === 0)
        return undefined;
    const bboxW = { x: input.bbox.x - win.x, y: input.bbox.y - win.y, width: input.bbox.width, height: input.bbox.height };
    const dist = (i, c) => colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, c);
    const edgeOk = (x0, y0, x1, y1) => !((x0 <= 0 && win.x > 0) || (y0 <= 0 && win.y > 0) || (x1 >= w - 1 && win.x + w < SW) || (y1 >= h - 1 && win.y + h < SH));
    const seedBox = {
        x0: input.seed.x - win.x - BOUNDED_SEED_MARGIN,
        y0: input.seed.y - win.y - BOUNDED_SEED_MARGIN,
        x1: input.seed.x - win.x + input.seed.width + BOUNDED_SEED_MARGIN,
        y1: input.seed.y - win.y + input.seed.height + BOUNDED_SEED_MARGIN,
    };
    // Masques « dans la forme de la boîte » mémorisés par échelle : testés pixel à pixel des dizaines de fois par analyse.
    const boxMasks = new Map();
    const boxMask = (scale) => {
        let m = boxMasks.get(scale);
        if (m)
            return m;
        m = new Uint8Array(n);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const cx = x + 0.5;
                const cy = y + 0.5;
                const inside = input.barrier === 'ellipse' ? inEllipse(bboxW, cx, cy, scale) : cx >= bboxW.x - 3 && cx <= bboxW.x + bboxW.width + 3 && cy >= bboxW.y - 3 && cy <= bboxW.y + bboxW.height + 3;
                m[y * w + x] = inside ? 1 : 0;
            }
        boxMasks.set(scale, m);
        return m;
    };
    const insideBox = (p, scale) => boxMask(scale)[p] === 1;
    // Un trait qui traverse la bulle (cadre de case vu par transparence) la coupe en deux parts de fond : une part franche, entièrement
    // dans l'ellipse de la boîte du modèle et assez grande, est une partie de la bulle (la ligne de texte du dessous), pas du décor.
    const splitPart = (pixels) => {
        if (input.barrier !== 'ellipse' || pixels.length < 0.03 * ((Math.PI / 4) * input.bbox.width * input.bbox.height))
            return false;
        let inside = 0;
        for (const p of pixels)
            if (insideBox(p, 1.0))
                inside++;
        return inside >= 0.9 * pixels.length;
    };
    const tryCandidate = (c, bounded) => {
        const passable = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
            if (dist(i, c) > tol)
                continue;
            if (bounded) {
                const x = (i % w) + 0.5;
                const y = Math.floor(i / w) + 0.5;
                const inside = input.barrier === 'ellipse' ? inEllipse(bboxW, x, y, 1.03) : x >= bboxW.x - 1 && x <= bboxW.x + bboxW.width + 1 && y >= bboxW.y - 1 && y <= bboxW.y + bboxW.height + 1;
                // Les lignes de texte débordent souvent de l'ellipse inscrite (coins) : la boîte du texte, un peu élargie, fait aussi partie de l'intérieur.
                if (!inside && !(x >= seedBox.x0 && x <= seedBox.x1 && y >= seedBox.y0 && y <= seedBox.y1))
                    continue;
            }
            passable[i] = 1;
        }
        const attemptK = (k) => {
            const eroded = k === 0 ? passable : erodeDisk(passable, w, h, k - 0.01, true);
            // Composantes de fond qui recouvrent la zone de recherche : la plus recouvrante ne doit pas déborder ; les autres, si elles ne
            // débordent pas non plus, lui sont réunies (une ombre du dessin, un détail sous une bulle translucide coupent le fond en morceaux).
            const seen = new Uint8Array(n);
            const comps = [];
            for (let i = 0; i < n; i++) {
                if (!inSeed[i] || !eroded[i] || seen[i])
                    continue;
                const flooded = floodComponent(eroded, w, h, i, seen);
                const comp = input.clipLeak
                    ? { ...flooded, pixels: flooded.pixels.filter((p) => insideBox(p, CLIP_LEAK_SCALE)) }
                    : flooded;
                if (comp.pixels.length === 0)
                    continue;
                let x0 = w;
                let y0 = h;
                let x1 = -1;
                let y1 = -1;
                let overlap = 0;
                for (const p of comp.pixels) {
                    const x = p % w;
                    const y = (p - x) / w;
                    if (x < x0)
                        x0 = x;
                    if (x > x1)
                        x1 = x;
                    if (y < y0)
                        y0 = y;
                    if (y > y1)
                        y1 = y;
                    if (inSeed[p])
                        overlap++;
                }
                comps.push({ pixels: comp.pixels, overlap, leak: !edgeOk(x0, y0, x1, y1) });
            }
            if (comps.length === 0)
                return undefined;
            comps.sort((a, b) => b.overlap - a.overlap);
            const best = comps[0];
            if (best.leak)
                return undefined;
            const core = new Uint8Array(n);
            for (const comp of comps) {
                if (comp.leak)
                    continue;
                if (comp !== best && comp.overlap < Math.max(20, 0.02 * seedCount) && !splitPart(comp.pixels))
                    continue;
                for (const p of comp.pixels)
                    core[p] = 1;
            }
            // Rendu à sa taille : dilatation géodésique dans le fond.
            const grown = k === 0 ? core : dilate3(core, w, h, k, passable);
            const filled = fillHoles(grown, w, h);
            // Intérieur démesuré (deux bulles sans trait entre elles, fuite par une brèche large) : borné à la forme de la boîte du modèle.
            let total = 0;
            for (let i = 0; i < n; i++)
                total += filled[i] ?? 0;
            const boxArea = input.barrier === 'ellipse' ? (Math.PI / 4) * input.bbox.width * input.bbox.height : input.bbox.width * input.bbox.height;
            if (total > 1.35 * boxArea) {
                const big = boxMask(1.25);
                for (let i = 0; i < n; i++)
                    if (filled[i] && !big[i])
                        filled[i] = 0;
            }
            let holes = 0;
            let area = 0;
            let solid = 0;
            for (let i = 0; i < n; i++) {
                if (!filled[i])
                    continue;
                area++;
                if (grown[i])
                    solid++;
                if (!grown[i] && inSeed[i])
                    holes++;
            }
            // Le fond de la bulle en est la majeure partie : un anneau fin (le trait du contour, glyphes collés compris) qui enferme la bulle
            // n'est pas « le fond ».
            if (solid < 0.35 * area)
                return undefined;
            // Les glyphes sont une minorité de l'intérieur : sinon c'est un anneau de fond autour d'autre chose (une bulle, un personnage).
            if (holes < 6 || holes > 0.5 * area)
                return undefined;
            if (area > 2.6 * input.bbox.width * input.bbox.height || area < 0.25 * seedCount)
                return undefined;
            const fill = modeColor(px.data, n, (i) => grown[i] === 1) ?? c;
            return { interior: filled, grown, score: holes, area, fill, closure: bounded ? 'bounded' : 'closed' };
        };
        if (bounded)
            return attemptK(0) ?? attemptK(1);
        // Fuite par une brèche étroite du trait : l'intérieur à k = 0 est bien plus grand que celui à k = 2 (qui ferme les brèches de 4 px).
        const a0 = attemptK(0);
        const a2 = attemptK(2);
        if (a0 && a2)
            return a0.area > 1.2 * a2.area ? a2 : a0;
        return a0 ?? a2 ?? attemptK(1) ?? attemptK(3);
    };
    const search = (bounded) => {
        let found;
        for (const c of cands) {
            const a = tryCandidate(c, bounded);
            if (a && (!found || a.score > found.score))
                found = a;
        }
        return found;
    };
    const ellipseArea = (Math.PI / 4) * input.bbox.width * input.bbox.height;
    let chosen = search(false);
    // Bulle translucide ou à fond nuancé : l'intérieur trouvé est trop petit, on réessaie avec une tolérance plus large.
    if (!chosen || chosen.area < 0.4 * ellipseArea) {
        tol = tol * 1.6;
        const wide = search(false);
        if (wide && (!chosen || wide.area > chosen.area))
            chosen = wide;
        else
            tol = input.tol ?? FILL_TOLERANCE;
    }
    if (!chosen && !input.closedOnly)
        chosen = search(true);
    if (!chosen)
        return undefined;
    // Fuite par un col étroit (contour interrompu, queue) : on coupe les cols plus étroits que ~2 r et on garde le corps de la bulle.
    sealNecks(chosen.interior, inSeed, w, h, Math.max(4, Math.round(Math.min(input.bbox.width, input.bbox.height) * 0.05)));
    // Contour ouvert : l'intérieur n'est que la forme de la boîte du modèle ; les caractères qui en dépassent (bord de ligne, ligne
    // en dessous) sont repris par proximité des glyphes déjà trouvés.
    adoptNearbyInk(px, w, h, chosen.interior, chosen.fill, tol, (i, scale) => insideBox(i, scale), chosen.closure === 'bounded' ? 1.2 : 0.93);
    // Glyphes : pixels de l'intérieur qui s'écartent du fond, puis affinage (ponctuation, glyphes collés au contour, halo).
    const glyph0 = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        if (chosen.interior[i] && dist(i, chosen.fill) > tol)
            glyph0[i] = 1;
    const seedW = { x: input.seed.x - win.x, y: input.seed.y - win.y, width: input.seed.width, height: input.seed.height };
    const refined = refineGlyphs({ pixels: px, interior: chosen.interior, glyph: glyph0, fill: chosen.fill, seed: seedW });
    const glyph = refined.glyph;
    trimUnsealedGlyphs({ pixels: px, interior: chosen.interior, glyph, fill: chosen.fill }, w, h);
    let gx0 = w;
    let gy0 = h;
    let gx1 = -1;
    let gy1 = -1;
    const rows = new Uint32Array(h);
    const cols = new Uint32Array(w);
    for (let i = 0; i < n; i++) {
        if (!glyph[i])
            continue;
        const x = i % w;
        const y = (i - x) / w;
        rows[y] = (rows[y] ?? 0) + 1;
        cols[x] = (cols[x] ?? 0) + 1;
    }
    for (let y = 0; y < h; y++)
        if ((rows[y] ?? 0) >= 2) {
            gy0 = Math.min(gy0, y);
            gy1 = Math.max(gy1, y);
        }
    for (let x = 0; x < w; x++)
        if ((cols[x] ?? 0) >= 2) {
            gx0 = Math.min(gx0, x);
            gx1 = Math.max(gx1, x);
        }
    if (gx1 < 0 || gy1 < 0)
        return undefined;
    const ink = { x: win.x + gx0, y: win.y + gy0, width: gx1 - gx0 + 1, height: gy1 - gy0 + 1 };
    return { rect: win, pixels: px, interior: chosen.interior, glyph, halo: refined.halo, reach: refined.reach, fill: chosen.fill, ink, closure: chosen.closure };
}
/**
 * Retire des glyphes ceux des lignes où l'intérieur n'est pas fermé par un trait sombre. Une bulle dont le contour se confond avec
 * un bord de case laisse l'intérieur déborder, borné seulement par l'ellipse de la boîte du modèle : les traits du décor qu'il recouvre
 * ne sont pas du texte. Une ligne est « scellée » quand chaque plage de l'intérieur a un pixel sombre (écart au fond > 90) à ses deux bouts.
 * On garde la plus grande étendue de lignes scellées (trous ≤ 8 lignes) ; les glyphes au-delà ne sont retirés que s'ils pèsent au plus 40 %.
 */
/**
 * Ouverture morphologique de l'intérieur : le corps de la bulle (le plus gros morceau qui recouvre la graine après érosion de `r`)
 * est gardé, et ce qui n'y tient que par un col de moins de 2 r px (fuite par une brèche du trait) est retiré. Sans effet quand l'érosion
 * vide le corps (bandeau très fin) ou ne le recouvre pas à moitié au moins.
 */
export function sealNecks(interior, inSeed, w, h, r) {
    const n = w * h;
    const eroded = erodeDisk(interior, w, h, r, true);
    const seen = new Uint8Array(n);
    let seedCount = 0;
    for (let i = 0; i < n; i++)
        if (inSeed[i] && interior[i])
            seedCount++;
    let best;
    let bestOverlap = 0;
    for (let i = 0; i < n; i++) {
        if (!eroded[i] || seen[i])
            continue;
        const comp = floodComponent(eroded, w, h, i, seen);
        let overlap = 0;
        for (const p of comp.pixels)
            if (inSeed[p])
                overlap++;
        if (overlap > bestOverlap) {
            bestOverlap = overlap;
            best = comp.pixels;
        }
    }
    if (!best || bestOverlap < 0.5 * seedCount)
        return;
    const body = new Uint8Array(n);
    for (const p of best)
        body[p] = 1;
    const grown = dilateDisk(body, w, h, r + 2);
    for (let i = 0; i < n; i++)
        if (interior[i] && !grown[i])
            interior[i] = 0;
}
const SEAL_MARGIN = 14;
const SEAL_MIN_LEAK = 25;
/**
 * Retire des glyphes ceux des lignes où l'intérieur n'est pas fermé par un trait sombre. Une bulle dont le contour se confond avec
 * un bord de case laisse l'intérieur déborder, borné seulement par l'ellipse de la boîte du modèle : les traits du décor qu'il recouvre
 * ne sont pas du texte. Une ligne est « scellée » quand chaque plage de l'intérieur a un pixel sombre (écart au fond > 90) à ses deux bouts.
 * On garde la plus grande étendue de lignes scellées (trous ≤ 8 lignes, marge d'une ligne de texte) ; les lignes de glyphes clairsemées au-delà ne sont retirées
 * que s'il y a un vrai débordement (≥ SEAL_MIN_LEAK lignes non scellées de ce côté).
 */
export function trimUnsealedGlyphs(an, w, h) {
    const fillY = 0.299 * an.fill.r + 0.587 * an.fill.g + 0.114 * an.fill.b;
    const dark = (x, y) => {
        if (x < 0 || y < 0 || x >= w || y >= h)
            return true;
        const o = (y * w + x) * 4;
        return fillY - (0.299 * (an.pixels.data[o] ?? 0) + 0.587 * (an.pixels.data[o + 1] ?? 0) + 0.114 * (an.pixels.data[o + 2] ?? 0)) > 90;
    };
    const sealed = new Uint8Array(h);
    const present = new Uint8Array(h);
    const mass = new Uint32Array(h);
    let total = 0;
    for (let y = 0; y < h; y++) {
        let ok = true;
        let x = 0;
        while (x < w) {
            if (an.glyph[y * w + x]) {
                mass[y]++;
                total++;
            }
            if (!an.interior[y * w + x]) {
                x++;
                continue;
            }
            present[y] = 1;
            let e = x;
            while (e < w && an.interior[y * w + e]) {
                if (an.glyph[y * w + e]) {
                    mass[y]++;
                    total++;
                }
                e++;
            }
            const left = dark(x - 1, y) || dark(x - 2, y) || dark(x - 3, y);
            const right = dark(e, y) || dark(e + 1, y) || dark(e + 2, y);
            if (!left || !right)
                ok = false;
            x = e;
        }
        sealed[y] = present[y] && ok ? 1 : 0;
    }
    let best = { a: 0, b: -1, m: 0 };
    let y = 0;
    while (y < h) {
        if (!sealed[y]) {
            y++;
            continue;
        }
        const start = y;
        let end = y;
        let gap = 0;
        let m = 0;
        while (y < h && gap <= 8) {
            if (sealed[y]) {
                end = y;
                gap = 0;
            }
            else
                gap++;
            m += mass[y] ?? 0;
            y++;
        }
        if (m > best.m)
            best = { a: start, b: end, m };
    }
    if (best.b < 0 || total === 0)
        return;
    let above = 0;
    let below = 0;
    for (let r = 0; r < h; r++) {
        if (sealed[r] || !present[r])
            continue;
        if (r < best.a)
            above++;
        else if (r > best.b)
            below++;
    }
    const lo = above >= SEAL_MIN_LEAK ? best.a - SEAL_MARGIN : -1;
    const hi = below >= SEAL_MIN_LEAK ? best.b + SEAL_MARGIN : h;
    // Seules les lignes clairsemées sont retirées : une ligne de texte pèse autant que les lignes de texte de l'étendue scellée.
    const inside = [];
    for (let r = best.a; r <= best.b; r++)
        if ((mass[r] ?? 0) > 0)
            inside.push(mass[r]);
    inside.sort((a, b) => a - b);
    const median = inside[inside.length >> 1] ?? 0;
    for (let r = 0; r < h; r++) {
        if (r >= lo && r <= hi)
            continue;
        if ((mass[r] ?? 0) > 0.4 * median)
            continue;
        for (let x = 0; x < w; x++)
            an.glyph[r * w + x] = 0;
    }
}
/** Longueur minimale (px) d'une plage sombre continue pour être un trait de cadre (et non le trait d'un glyphe). */
const FRAME_RUN = 70;
/**
 * Pixels des longs traits droits (cadre de case, bord de bulle rectiligne) : plages continues, horizontales ou verticales, d'au moins
 * `FRAME_RUN` px de pixels `dark` (écartés du fond). Un trait de glyphe est bien plus court. Sert à séparer les glyphes d'un trait qui les touche.
 */
export function frameLineMask(w, h, dark) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < w) {
            if (!dark[y * w + x]) {
                x++;
                continue;
            }
            let e = x;
            while (e < w && dark[y * w + e])
                e++;
            if (e - x >= FRAME_RUN)
                for (let k = x; k < e; k++)
                    out[y * w + k] = 1;
            x = e;
        }
    }
    for (let x = 0; x < w; x++) {
        let y = 0;
        while (y < h) {
            if (!dark[y * w + x]) {
                y++;
                continue;
            }
            let e = y;
            while (e < h && dark[e * w + x])
                e++;
            if (e - y >= FRAME_RUN)
                for (let k = y; k < e; k++)
                    out[k * w + x] = 1;
            y = e;
        }
    }
    return out;
}
/**
 * Reprend dans `interior` les caractères voisins du texte trouvé qui dépassent de la forme bornée : amas d'encre petits (taille d'un
 * caractère, au plus 2,2 fois la taille de référence), proches (à moins de deux caractères) du texte, entourés de fond. Le trait du
 * contour, un cadre de case ou un morceau du dessin sont de grands amas ou n'ont pas de fond autour : ils ne sont jamais repris.
 * Deux passes : une ligne reprise permet de reprendre la suivante.
 */
export function adoptNearbyInk(px, w, h, interior, fill, tol, within, centerScale = 1.2) {
    const n = w * h;
    const near = (i) => colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, fill) <= tol;
    const ink = new Uint8Array(n);
    const nonFill = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        if (!near(i))
            nonFill[i] = 1;
    const lines = frameLineMask(w, h, nonFill);
    // Les traits de cadre sont ôtés de l'encre : un glyphe qui les touche redevient un amas isolé de la taille d'un caractère.
    for (let i = 0; i < n; i++)
        if (!near(i) && !lines[i])
            ink[i] = 1;
    const joined = dilate3(ink, w, h, 1);
    const seen = new Uint8Array(n);
    const fillY = 0.299 * fill.r + 0.587 * fill.g + 0.114 * fill.b;
    const lumAt = (i) => 0.299 * (px.data[i * 4] ?? 0) + 0.587 * (px.data[i * 4 + 1] ?? 0) + 0.114 * (px.data[i * 4 + 2] ?? 0);
    const comps = [];
    for (let i = 0; i < n; i++) {
        if (!joined[i] || seen[i])
            continue;
        const fc = floodComponent(joined, w, h, i, seen);
        const c = { pixels: [], x0: w, y0: h, x1: -1, y1: -1, inside: 0, depth: 0 };
        for (const p of fc.pixels) {
            if (!ink[p])
                continue;
            const x = p % w;
            const y = (p - x) / w;
            c.pixels.push(p);
            if (x < c.x0)
                c.x0 = x;
            if (x > c.x1)
                c.x1 = x;
            if (y < c.y0)
                c.y0 = y;
            if (y > c.y1)
                c.y1 = y;
            if (interior[p])
                c.inside++;
            c.depth = Math.max(c.depth, Math.abs(fillY - lumAt(p)));
        }
        if (c.pixels.length >= 4)
            comps.push(c);
    }
    // Taille de référence d'un caractère : médiane de la plus grande dimension des amas du texte déjà dans l'intérieur.
    const sizes = comps.filter((c) => c.inside >= 0.6 * c.pixels.length && c.pixels.length >= 12).map((c) => Math.max(c.x1 - c.x0 + 1, c.y1 - c.y0 + 1)).sort((a, b) => a - b);
    if (sizes.length < 3)
        return;
    const ref = Math.max(8, sizes[sizes.length >> 1]);
    // Contraste de l'encre du texte : un amas bien plus pâle (rideau, ombre du décor) n'est pas du texte.
    const depths = comps.filter((c) => c.inside >= 0.6 * c.pixels.length && c.pixels.length >= 12).map((c) => c.depth).sort((a, b) => a - b);
    const refDepth = depths[depths.length >> 1];
    let tx0 = w, ty0 = h, tx1 = -1, ty1 = -1;
    for (const c of comps) {
        if (c.inside < 0.6 * c.pixels.length || c.pixels.length < 12)
            continue;
        tx0 = Math.min(tx0, c.x0);
        ty0 = Math.min(ty0, c.y0);
        tx1 = Math.max(tx1, c.x1);
        ty1 = Math.max(ty1, c.y1);
    }
    const adopted = new Set();
    const adoptedPx = new Uint8Array(n);
    for (let pass = 0; pass < 3; pass++) {
        for (const c of comps) {
            if (adopted.has(c) || c.inside >= 0.6 * c.pixels.length)
                continue;
            if (within && !within(Math.round((c.y0 + c.y1) / 2) * w + Math.round((c.x0 + c.x1) / 2), centerScale))
                continue;
            const cw = c.x1 - c.x0 + 1;
            const ch = c.y1 - c.y0 + 1;
            // Un amas large mais bas est une ligne de caractères reliés par un trait de cadre vu par transparence.
            if ((cw > 2.2 * ref && !(ch <= 1.7 * ref && cw <= 12 * ref)) || ch > 2.2 * ref || c.depth < 0.75 * refDepth)
                continue;
            if (c.x1 < tx0 - 1.5 * ref || c.x0 > tx1 + 1.5 * ref || c.y1 < ty0 - 1.4 * ref || c.y0 > ty1 + 1.4 * ref)
                continue;
            // Entouré de fond : anneau de 4 px autour de la boîte de l'amas, hors encre. Un morceau de glyphe coupé par un trait (cadre, bord) a
            // pour voisin le texte déjà retenu : il compte aussi.
            let ringN = 0;
            let ringFill = 0;
            let ringText = 0;
            for (let y = Math.max(0, c.y0 - 4); y <= Math.min(h - 1, c.y1 + 4); y++)
                for (let x = Math.max(0, c.x0 - 4); x <= Math.min(w - 1, c.x1 + 4); x++) {
                    if (x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1)
                        continue;
                    if (lines[y * w + x])
                        continue;
                    ringN++;
                    if (near(y * w + x))
                        ringFill++;
                    if (ink[y * w + x] && (interior[y * w + x] || adoptedPx[y * w + x]))
                        ringText++;
                }
            if (ringN === 0 || (ringFill < 0.5 * ringN && !(ringText >= 6 && c.depth >= 0.9 * refDepth)))
                continue;
            adopted.add(c);
            for (const p of c.pixels)
                adoptedPx[p] = 1;
            tx0 = Math.min(tx0, c.x0);
            ty0 = Math.min(ty0, c.y0);
            tx1 = Math.max(tx1, c.x1);
            ty1 = Math.max(ty1, c.y1);
        }
    }
    // Pixels réellement repris (un amas large : seulement ses traits foncés dans la forme de la bulle) ; jamais le contour voisin.
    const taken = new Uint8Array(n);
    for (const c of adopted) {
        const wide = c.x1 - c.x0 + 1 > 2.2 * ref;
        for (const p of c.pixels) {
            // Un amas large (ligne reliée par un trait) : seuls les traits foncés, dans la forme de la bulle, sont du texte.
            if (wide && ((within && !within(p, 1.0)) || Math.abs(fillY - lumAt(p)) < 0.6 * refDepth))
                continue;
            taken[p] = 1;
        }
    }
    for (let i = 0; i < n; i++) {
        if (!taken[i])
            continue;
        const px0 = i % w;
        const py0 = (i - px0) / w;
        for (let y = Math.max(0, py0 - 3); y <= Math.min(h - 1, py0 + 3); y++)
            for (let x = Math.max(0, px0 - 3); x <= Math.min(w - 1, px0 + 3); x++) {
                const j = y * w + x;
                if (near(j) || taken[j])
                    interior[j] = 1;
            }
    }
}
/** Écart de luminance (0..255) à la médiane locale au-delà duquel un pixel du bord de la zone effacée est un trait fin, pas le fond. */
const THIN_STROKE_LUMA = 10;
/**
 * Zone à reconstruire élargie aux traits fins qui la bordent : dans une bulle translucide, le décor vu par transparence (traits clairs ou
 * gris) touche les glyphes ; pris comme source, il serait étalé en tache grise (fantôme en « › »). Ces pixels (à moins de 4 px de la zone,
 * luminance à plus de `THIN_STROKE_LUMA` de la médiane locale des pixels connus) ne servent pas de source ; ils ne sont pas repeints.
 */
function withThinStrokes(data, soft, known, w, h) {
    const n = w * h;
    const luma = new Float32Array(n);
    for (let i = 0; i < n; i++)
        luma[i] = 0.299 * (data[i * 4] ?? 0) + 0.587 * (data[i * 4 + 1] ?? 0) + 0.114 * (data[i * 4 + 2] ?? 0);
    const ring = dilate3(soft, w, h, 4);
    const unknown = Uint8Array.from(soft);
    const R = 4;
    const win = [];
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (!ring[i] || soft[i] || !known[i])
                continue;
            win.length = 0;
            for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++)
                for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
                    const j = yy * w + xx;
                    if (known[j] && !soft[j])
                        win.push(luma[j]);
                }
            if (win.length < 8)
                continue;
            win.sort((a, b) => a - b);
            if (Math.abs(luma[i] - win[win.length >> 1]) > THIN_STROKE_LUMA)
                unknown[i] = 1;
        }
    return unknown;
}
/**
 * Un trait de cadre de case vu à travers une bulle translucide traverse parfois les glyphes : leur effacement le coupe (tirets). Pour
 * chaque ligne, chaque tronçon effacé encadré de deux pixels de trait non effacés est refermé par interpolation linéaire de ces deux
 * pixels (au plus 160 px), pour les seuls pixels du trait.
 */
function restoreFrameLines(an, erase, rgb) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    const nonFill = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        const c = { r: an.pixels.data[i * 4] ?? 0, g: an.pixels.data[i * 4 + 1] ?? 0, b: an.pixels.data[i * 4 + 2] ?? 0 };
        if (colorDistance(c, an.fill) > FILL_TOLERANCE)
            nonFill[i] = 1;
    }
    const lines = frameLineMask(w, h, nonFill);
    for (let y = 0; y < h; y++) {
        let lineCount = 0;
        for (let x = 0; x < w; x++)
            if (lines[y * w + x] && !erase[y * w + x])
                lineCount++;
        // Pas de trait long sur cette ligne (hors zone effacée) : rien à refermer.
        if (lineCount < 40)
            continue;
        let x = 0;
        while (x < w) {
            const i = y * w + x;
            if (!erase[i]) {
                x++;
                continue;
            }
            let e = x;
            while (e < w && erase[y * w + e])
                e++;
            const l = x - 1;
            const r = e;
            if (l >= 0 && r < w && r - l <= 160 && nonFill[y * w + l] && nonFill[y * w + r]) {
                for (let k = x; k < e; k++) {
                    if (!nonFill[y * w + k])
                        continue;
                    const t = (k - l) / (r - l);
                    for (let c = 0; c < 3; c++)
                        rgb[(y * w + k) * 3 + c] = (an.pixels.data[(y * w + l) * 4 + c] ?? 0) * (1 - t) + (an.pixels.data[(y * w + r) * 4 + c] ?? 0) * t;
                }
            }
            x = e;
        }
    }
}
/**
 * Peinture de l'intérieur d'une bulle : les glyphes dilatés (`dilation` px, 3 par défaut) sont reconstruits à partir des pixels de fond
 * voisins (aplat, ou dégradé de la bulle), bord adouci de 1 px, le tout borné à l'intérieur : aucun pixel hors de l'intérieur n'est touché.
 */
export function interiorPatch(an, dilation = 3) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    const reach = an.reach;
    const grown = dilate3(an.glyph, w, h, dilation, reach);
    const erase = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        erase[i] = grown[i] || (an.halo[i] && reach[i]) ? 1 : 0;
    const soft = dilate3(erase, w, h, 1, reach);
    const rgb = toFloatRgb(an.pixels.data, n);
    const known = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        if (soft[i]) {
            rgb[i * 3] = an.fill.r;
            rgb[i * 3 + 1] = an.fill.g;
            rgb[i * 3 + 2] = an.fill.b;
        }
        else
            known[i] = reach[i] ?? 0;
    }
    inpaintByCluster(rgb, w, h, withThinStrokes(an.pixels.data, soft, known, w, h), known, 40);
    restoreFrameLines(an, erase, rgb);
    const alpha = softMask(erase, w, h);
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
        if (!reach[i])
            continue;
        const a = erase[i] ? 1 : Math.min(1, alpha[i] * 1.5);
        if (a <= 0)
            continue;
        out[i * 4] = rgb[i * 3];
        out[i * 4 + 1] = rgb[i * 3 + 1];
        out[i * 4 + 2] = rgb[i * 3 + 2];
        out[i * 4 + 3] = Math.round(a * 255);
    }
    return { rect: an.rect, rgba: out };
}
/**
 * Zone où le texte peut être lettré : l'intérieur éloigné du trait de `margin` px, débarrassé des pointes étroites (queue de la bulle)
 * par ouverture d'un disque de 45 % du rayon inscrit ; `pivotX` = colonne du centre inscrit. Undefined si l'intérieur est trop petit.
 */
export function interiorTextShape(interior, rect, marginPx) {
    const w = rect.width;
    const h = rect.height;
    const d = distanceToZero(interior, w, h);
    let dmax = 0;
    for (const v of d)
        if (v > dmax)
            dmax = v;
    if (dmax < 4)
        return undefined;
    const margin = marginPx ?? Math.max(3, Math.round(0.08 * dmax));
    const eroded = new Uint8Array(w * h);
    for (let i = 0; i < eroded.length; i++)
        eroded[i] = interior[i] && d[i] > margin ? 1 : 0;
    const d2 = distanceToZero(eroded, w, h);
    let d2max = 0;
    for (const v of d2)
        if (v > d2max)
            d2max = v;
    if (d2max < 2)
        return undefined;
    const r = 0.45 * d2max;
    const seeds = new Uint8Array(w * h);
    for (let i = 0; i < seeds.length; i++)
        seeds[i] = d2[i] >= r ? 1 : 0;
    const reach = dilateDisk(seeds, w, h, r);
    const data = new Uint8Array(w * h);
    let sx = 0;
    let sn = 0;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (!eroded[i] || !reach[i])
                continue;
            data[i] = 1;
            if (x < x0)
                x0 = x;
            if (x > x1)
                x1 = x;
            if (y < y0)
                y0 = y;
            if (y > y1)
                y1 = y;
            if (d2[i] >= 0.85 * d2max) {
                sx += x;
                sn++;
            }
        }
    if (x1 < 0 || sn === 0)
        return undefined;
    // Rogne la fenêtre à la boîte utile.
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const cropped = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++)
            cropped[y * bw + x] = data[(y + y0) * w + x + x0];
    return { kind: 'mask', x: rect.x + x0, y: rect.y + y0, width: bw, height: bh, data: cropped, pivotX: rect.x + sx / sn + 0.5 };
}
/**
 * Pas d'intérieur fermé : couleur du fond = mode des pixels du cœur de la bulle (ellipse ou rectangle de la boîte réduite à 85 %),
 * glyphes = pixels éloignés de cette couleur dans la boîte du texte (un peu élargie pour les boîtes mal calées). Undefined si plus de
 * 55 % de la zone s'écarte du fond : c'est du dessin, pas du texte.
 */
export function glyphFallback(surface, input) {
    const { width: SW, height: SH } = surface;
    const tol = input.tol ?? FILL_TOLERANCE;
    const win = clampRect(unionRect(growRect(input.bbox, 4, 4), growRect(input.seed, 6, 6)), SW, SH);
    if (!win)
        return undefined;
    const px = surface.getPixels(win);
    const w = px.width;
    const h = px.height;
    const n = w * h;
    const bboxW = { x: input.bbox.x - win.x, y: input.bbox.y - win.y, width: input.bbox.width, height: input.bbox.height };
    const insideBox = (i, scale) => {
        const x = (i % w) + 0.5;
        const y = Math.floor(i / w) + 0.5;
        return input.barrier === 'ellipse'
            ? inEllipse(bboxW, x, y, scale)
            : Math.abs(x - (bboxW.x + bboxW.width / 2)) <= (bboxW.width / 2) * scale && Math.abs(y - (bboxW.y + bboxW.height / 2)) <= (bboxW.height / 2) * scale;
    };
    const fill = modeColor(px.data, n, (i) => insideBox(i, 0.85)) ?? input.hint;
    if (!fill)
        return undefined;
    const margin = Math.max(3, Math.round(0.15 * Math.min(input.seed.width, input.seed.height)));
    const sr = intersectRect(growRect(input.seed, margin, margin), win);
    if (!sr)
        return undefined;
    const glyph = new Uint8Array(n);
    let count = 0;
    let area = 0;
    for (let y = sr.y - win.y; y < sr.y - win.y + sr.height; y++)
        for (let x = sr.x - win.x; x < sr.x - win.x + sr.width; x++) {
            const i = y * w + x;
            area++;
            if (!insideBox(i, 1) || colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, fill) <= tol)
                continue;
            glyph[i] = 1;
            count++;
        }
    if (count < 6 || count > 0.55 * area)
        return undefined;
    // Pixels isolés (poussière) ignorés pour la boîte d'encre.
    const rows = new Uint32Array(h);
    const cols = new Uint32Array(w);
    for (let i = 0; i < n; i++)
        if (glyph[i]) {
            rows[Math.floor(i / w)]++;
            cols[i % w]++;
        }
    let y0 = h, y1 = -1, x0 = w, x1 = -1;
    for (let y = 0; y < h; y++)
        if (rows[y] >= 2) {
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
        }
    for (let x = 0; x < w; x++)
        if (cols[x] >= 2) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
        }
    if (y1 < 0 || x1 < 0)
        return undefined;
    const free = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        if (!insideBox(i, 0.96))
            continue;
        const near = colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, fill) <= tol;
        if (near || glyph[i])
            free[i] = 1;
    }
    return { rect: win, pixels: px, fill, glyph, free, ink: { x: win.x + x0, y: win.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}
/** Peinture du repli : glyphes dilatés de 2 px reconstruits à partir des pixels de fond voisins (pas de rectangle). */
export function glyphFallbackPatch(fb, dilation = 2) {
    const { width: w, height: h } = fb.pixels;
    const n = w * h;
    const near = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        near[i] = colorDistance({ r: fb.pixels.data[i * 4] ?? 0, g: fb.pixels.data[i * 4 + 1] ?? 0, b: fb.pixels.data[i * 4 + 2] ?? 0 }, fb.fill) <= FILL_TOLERANCE ? 1 : 0;
    const erase = dilate3(fb.glyph, w, h, dilation);
    const soft = dilate3(erase, w, h, 1);
    const rgb = toFloatRgb(fb.pixels.data, n);
    const known = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        if (soft[i]) {
            rgb[i * 3] = fb.fill.r;
            rgb[i * 3 + 1] = fb.fill.g;
            rgb[i * 3 + 2] = fb.fill.b;
        }
        else
            known[i] = near[i] ?? 0;
    }
    inpaintHarmonic(rgb, w, h, soft, known, 40);
    const alpha = softMask(erase, w, h);
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
        const a = erase[i] ? 1 : Math.min(1, alpha[i] * 1.5);
        if (a <= 0 || !soft[i])
            continue;
        out[i * 4] = rgb[i * 3];
        out[i * 4 + 1] = rgb[i * 3 + 1];
        out[i * 4 + 2] = rgb[i * 3 + 2];
        out[i * 4 + 3] = Math.round(a * 255);
    }
    return { rect: fb.rect, rgba: out };
}
/** Marge (part de la hauteur de la boîte) entre l'encre et les bords haut et bas de la boîte pour qu'elle soit jugée bien calée. */
const INK_EDGE_MARGIN = 0.12;
/** Idem sur les côtés : une encre qui touche les côtés de la boîte comprend souvent des morceaux du trait (intérieur qui fuit). */
const INK_SIDE_MARGIN = 0.05;
const shiftRect = (r, dy) => ({ x: r.x, y: r.y + dy, width: r.width, height: r.height });
/** Nombre d'amas d'encre (composantes jointes par 1 px) des glyphes d'une analyse. */
function glyphClusters(an) {
    const w = an.rect.width;
    const h = an.rect.height;
    const joined = dilate3(an.glyph, w, h, 1);
    const seen = new Uint8Array(w * h);
    let count = 0;
    for (let i = 0; i < w * h; i++) {
        if (!joined[i] || seen[i])
            continue;
        const comp = floodComponent(joined, w, h, i, seen);
        if (comp.pixels.length >= 6)
            count++;
    }
    return count;
}
/**
 * Part (0..1) du pourtour de l'intérieur (anneau de 2 px autour) formée de pixels nettement plus sombres que le fond : le trait du
 * contour d'une bulle. Une queue ou une brèche en retire un peu ; une plage claire du dessin n'en a presque pas.
 */
export function contourDarkness(an) {
    const { width: w, height: h } = an.pixels;
    const ring = dilate3(an.interior, w, h, 3);
    const fillY = 0.299 * an.fill.r + 0.587 * an.fill.g + 0.114 * an.fill.b;
    let total = 0;
    let dark = 0;
    for (let i = 0; i < w * h; i++) {
        if (!ring[i] || an.interior[i])
            continue;
        const x = i % w;
        const y = (i - x) / w;
        // Le bord de la fenêtre n'est pas un contour.
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1)
            continue;
        total++;
        const o = i * 4;
        const lum = 0.299 * (an.pixels.data[o] ?? 0) + 0.587 * (an.pixels.data[o + 1] ?? 0) + 0.114 * (an.pixels.data[o + 2] ?? 0);
        if (fillY - lum > 90)
            dark++;
    }
    return total === 0 ? 0 : dark / total;
}
const glyphCount = (an) => {
    let n = 0;
    for (const v of an.glyph)
        n += v;
    return n;
};
/** Vrai si la fenêtre contient des pixels nettement plus sombres que son pixel le plus clair (traits, glyphes), au moins 0,2 %. */
function hasInk(surface, r) {
    const clipped = clampRect(r, surface.width, surface.height);
    if (!clipped)
        return false;
    const { data } = surface.getPixels(clipped);
    const n = data.length / 4;
    let maxY = 0;
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        lum[i] = 0.299 * (data[i * 4] ?? 0) + 0.587 * (data[i * 4 + 1] ?? 0) + 0.114 * (data[i * 4 + 2] ?? 0);
        if (lum[i] > maxY)
            maxY = lum[i];
    }
    let dark = 0;
    for (let i = 0; i < n; i++)
        if (maxY - lum[i] > 80)
            dark++;
    return dark >= 0.002 * n;
}
const boxArea = (r) => r.width * r.height;
const overlapArea = (a, b) => {
    const i = intersectRect(a, b);
    return i ? boxArea(i) : 0;
};
/**
 * Retire de l'analyse ce qui tombe dans le cœur (70 % centraux) d'une AUTRE bulle : deux bulles qui se touchent ne sont pas séparées par le
 * remplissage, et le texte de la voisine ne doit pas être effacé (ni lettré) par celle-ci. L'étendue de l'encre est recalculée.
 */
export function excludeOtherBubbles(an, others) {
    const { rect } = an;
    const w = rect.width;
    const h = rect.height;
    let changed = false;
    for (const o of others) {
        const x0 = Math.max(0, Math.round(o.x - rect.x));
        const x1 = Math.min(w, Math.round(o.x + o.width - rect.x));
        const y0 = Math.max(0, Math.round(o.y - rect.y));
        const y1 = Math.min(h, Math.round(o.y + o.height - rect.y));
        for (let y = y0; y < y1; y++)
            for (let x = x0; x < x1; x++) {
                const i = y * w + x;
                if (an.interior[i] || an.glyph[i] || an.reach[i]) {
                    an.interior[i] = 0;
                    an.glyph[i] = 0;
                    an.halo[i] = 0;
                    an.reach[i] = 0;
                    changed = true;
                }
            }
    }
    if (!changed)
        return an;
    let gx0 = w;
    let gy0 = h;
    let gx1 = -1;
    let gy1 = -1;
    const rows = new Uint32Array(h);
    const cols = new Uint32Array(w);
    for (let i = 0; i < w * h; i++) {
        if (!an.glyph[i])
            continue;
        const x = i % w;
        rows[(i - x) / w]++;
        cols[x]++;
    }
    for (let y = 0; y < h; y++)
        if ((rows[y] ?? 0) >= 2) {
            gy0 = Math.min(gy0, y);
            gy1 = Math.max(gy1, y);
        }
    for (let x = 0; x < w; x++)
        if ((cols[x] ?? 0) >= 2) {
            gx0 = Math.min(gx0, x);
            gx1 = Math.max(gx1, x);
        }
    if (gx1 < 0 || gy1 < 0)
        return an;
    return { ...an, ink: { x: rect.x + gx0, y: rect.y + gy0, width: gx1 - gx0 + 1, height: gy1 - gy0 + 1 } };
}
/**
 * Intérieur de la bulle, avec recherche autour de la boîte du modèle quand elle est mal calée. L'analyse à la boîte donnée est gardée
 * si le contour est fermé ; sinon (introuvable, ou contour « ouvert » parce que la fenêtre d'analyse coupait la bulle) on rejoue
 * l'analyse avec la boîte et le point de départ décalés verticalement (± jusqu'à une hauteur de bulle). Un candidat n'est retenu que s'il
 * est fermé, si son amas de glyphes a la taille attendue du texte d'origine (nombre d'amas ≈ nombre de caractères), s'il recouvre
 * assez la boîte du modèle et s'il n'est pas l'intérieur d'une autre bulle ; le moins décalé l'emporte à qualité égale.
 */
export function locateInterior(surface, input, options = {}) {
    const first = analyzeInterior(surface, input);
    const chars = options.chars ?? 0;
    const others = options.others ?? [];
    const exclude = options.exclude ?? [];
    const step = Math.max(12, Math.round(input.bbox.height * 0.2));
    /** Écart de logarithme au nombre de caractères attendu, ou undefined si l'analyse n'est pas plausible (pas du texte de cette bulle). */
    const plausible = (an, countChars = true) => {
        // Le fond a la couleur annoncée par le modèle (une zone de peau ou de décor claire n'est pas une bulle blanche).
        if (input.hint && colorDistance(an.fill, input.hint) > 45)
            return undefined;
        // Entourée d'un trait sombre : une zone claire du dessin (peau, mur) n'a pas de contour.
        if (colorDistance(an.fill, input.hint ?? an.fill) > 22 && contourDarkness(an) < 0.5)
            return undefined;
        // L'amas de glyphes a une taille qui compte face à la bulle.
        if (boxArea(an.ink) < 0.05 * boxArea(input.bbox))
            return undefined;
        if (chars > 0 && countChars) {
            const r = glyphClusters(an) / chars;
            if (r < 0.25 || r > 8)
                return undefined;
            return 0.3 * Math.abs(Math.log(r));
        }
        return 0;
    };
    if (first && first.closure === 'closed' && plausible(first) !== undefined)
        return { analysis: excludeOtherBubbles(first, exclude), input, dy: 0 };
    // Contour ouvert mais texte plausible bien à l'intérieur de la boîte du modèle (à distance de ses bords) : la boîte est bien
    // calée, la recherche décalée (une dizaine d'analyses complètes, l'essentiel du temps de rendu) ne trouverait rien de mieux.
    if (first && plausible(first, false) !== undefined) {
        const m = INK_EDGE_MARGIN * input.bbox.height;
        const mx = INK_SIDE_MARGIN * input.bbox.width;
        const centred = first.ink.y >= input.bbox.y + m &&
            first.ink.y + first.ink.height <= input.bbox.y + input.bbox.height - m &&
            first.ink.x >= input.bbox.x + mx &&
            first.ink.x + first.ink.width <= input.bbox.x + input.bbox.width - mx;
        if (centred)
            return { analysis: excludeOtherBubbles(first, exclude), input, dy: 0 };
    }
    let best;
    // À battre : l'analyse à la boîte du modèle (contour ouvert ou implausible), 15 % d'encre de plus au moins.
    const density = (an) => Math.min(1, glyphCount(an) / Math.max(1, 0.25 * boxArea(an.ink)));
    const floor = first ? 1.15 * glyphCount(first) * density(first) : 0;
    for (const k of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
        const dy = k * step;
        const shifted = { ...input, clipLeak: true, closedOnly: true, bbox: shiftRect(input.bbox, dy), seed: shiftRect(input.seed, dy) };
        if (shifted.bbox.y < 0 || shifted.bbox.y + shifted.bbox.height > surface.height)
            continue;
        // Rien à trouver dans une fenêtre sans encre (aplat) : on évite l'analyse complète.
        if (!hasInk(surface, shifted.bbox))
            continue;
        const an = analyzeInterior(surface, shifted);
        if (!an || an.closure !== 'closed')
            continue;
        // Doit recouvrir la boîte du modèle (le vrai contour la croise) et ne pas être une autre bulle.
        if (overlapArea(an.ink, input.bbox) + overlapArea(an.rect, input.bbox) < 0.25 * boxArea(input.bbox))
            continue;
        const cx = an.ink.x + an.ink.width / 2;
        const cy = an.ink.y + an.ink.height / 2;
        if (others.some((o) => cx > o.x + 0.15 * o.width && cx < o.x + 0.85 * o.width && cy > o.y + 0.15 * o.height && cy < o.y + 0.85 * o.height))
            continue;
        const p = plausible(an);
        if (p === undefined)
            continue;
        // Le vrai intérieur enferme TOUT le texte : le candidat qui contient le plus d'encre l'emporte (un décalage trop court n'en voit qu'une partie).
        const score = glyphCount(an) * density(an) * (1 - 0.02 * Math.abs(k)) - 40 * p;
        if (score > floor && (!best || score > best.score))
            best = { located: { analysis: an, input: shifted, dy }, score };
    }
    if (best)
        return { ...best.located, analysis: excludeOtherBubbles(best.located.analysis, exclude) };
    return first ? { analysis: excludeOtherBubbles(first, exclude), input, dy: 0 } : undefined;
}
/**
 * Bulle translucide (le dessin se voit à travers) : les glyphes (sombres sur le voile clair) sont reconstruits par exemplaires à partir
 * des seuls pixels de l'intérieur hors glyphes : le voile et le dessin qu'il laisse voir sont prolongés, jamais repeints en aplat.
 * Le contour n'est pas touché (hors de l'intérieur). Undefined si l'intérieur n'offre pas de pièce source.
 */
export function translucentPatch(an, dilation = 4) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    const reach = an.reach;
    const grown = dilate3(an.glyph, w, h, dilation, reach);
    const hole = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        hole[i] = grown[i] || (an.halo[i] && reach[i]) ? 1 : 0;
    const far = dilate3(hole, w, h, 2);
    const source = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        source[i] = reach[i] && !far[i] ? 1 : 0;
    const rgb = inpaintPatches(an.pixels.data, w, h, hole, source, an.ink.x * 5 + an.ink.y);
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
        if (!hole[i])
            continue;
        out[i * 4] = rgb[i * 3];
        out[i * 4 + 1] = rgb[i * 3 + 1];
        out[i * 4 + 2] = rgb[i * 3 + 2];
        out[i * 4 + 3] = 255;
    }
    return { rect: an.rect, rgba: out };
}
/** Repli d'une bulle translucide : tout l'intérieur (contour exclu) repeint en aplat de la couleur claire dominante de la bulle. */
export function opaqueInteriorPatch(an) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    const paint = dilate3(an.interior, w, h, 1, an.reach);
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
        if (!paint[i] && !an.interior[i])
            continue;
        out[i * 4] = an.fill.r;
        out[i * 4 + 1] = an.fill.g;
        out[i * 4 + 2] = an.fill.b;
        out[i * 4 + 3] = 255;
    }
    return { rect: an.rect, rgba: out };
}
/**
 * Nombre de pixels peints qui ressemblent encore à de l'encre : nettement plus sombres (écart de luminance > `margin`) que le 2e centile
 * des pixels de l'intérieur hors glyphes (le plus sombre du voile ou du dessin vu au travers). 0 = plus aucun reste de glyphe.
 */
export function inkResidue(an, patch, margin = 25) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    const lum = (d, i) => 0.299 * (d[i * 4] ?? 0) + 0.587 * (d[i * 4 + 1] ?? 0) + 0.114 * (d[i * 4 + 2] ?? 0);
    const near = dilate3(an.glyph, w, h, 4);
    const hist = new Uint32Array(256);
    let total = 0;
    for (let i = 0; i < n; i++) {
        if (!an.interior[i] || near[i])
            continue;
        hist[Math.round(lum(an.pixels.data, i))]++;
        total++;
    }
    if (total === 0)
        return 0;
    let acc = 0;
    let floor = 0;
    for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= 0.02 * total) {
            floor = v;
            break;
        }
    }
    let residue = 0;
    for (let i = 0; i < n; i++)
        if ((patch.rgba[i * 4 + 3] ?? 0) >= 128 && lum(patch.rgba, i) < floor - margin)
            residue++;
    return residue;
}
//# sourceMappingURL=interior.js.map