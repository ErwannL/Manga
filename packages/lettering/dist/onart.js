// Texte posé sur le dessin (onomatopées, texte libre) : masque des glyphes par couleur, test « fond uni ou dégradé doux » par densité de
// contours, effacement par reconstruction harmonique (prolonge un aplat ou un dégradé), inclinaison du texte d'origine et choix de
// l'emplacement d'une légende là où le dessin est le plus calme.
import { sampleMedianColor } from './background.js';
import { colorDistance, clampRect, growRect, intersectRect } from './mask.js';
import { dilate3, dilateDisk, distanceToZero, floodComponent, inpaintHarmonic, toFloatRgb } from './pixelops.js';
import { inpaintTextured } from './texture.js';
import { inpaintPatches } from './patchmatch.js';
/** Seuil de laplacien (plus grand écart par canal) au-delà duquel un pixel est un contour du dessin. */
const EDGE_THRESHOLD = 18;
/** Part maximale de pixels de contour pour qu'un fond soit jugé « uni ou dégradé doux ». */
export const SMOOTH_EDGE_DENSITY = 0.05;
/** Gradient (sur copie lissée) au-delà duquel un pixel est un contour structurel du dessin (visage, silhouette). */
const STRUCTURE_THRESHOLD = 16;
/** Aplat de la couleur d'une encre (écart RGB) touchant le bord de la fenêtre et couvrant au moins cette part de la fenêtre : du fond. */
const FLAT_INK_TOL = 40;
const FLAT_INK_SHARE = 0.12;
/** Profondeur minimale (px) d'un aplat (distance de son pixel le plus profond à une autre couleur). */
const FLAT_MIN_DEPTH = 16;
const FLAT_RIM_KEEP = 5;
/** Écart (RGB) à la couleur du contour en deçà duquel un pixel collé au cœur d'un glyphe fait partie de son liseré. */
const RIM_COLOR_TOL = 90;
/** Écart au fond (plus grand écart par canal) au-delà duquel un pixel collé aux glyphes est du halo (artefacts JPEG, anti-crénelage). */
const HALO_MIN = 3;
const rgbAt = (px, i) => ({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 });
/** Carte des contours (laplacien 4 voisins) : 1 = contour. Les bords de la fenêtre ne sont pas évalués. */
export function edgeMap(px) {
    const { width: w, height: h } = px;
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            let m = 0;
            for (let c = 0; c < 3; c++) {
                const v = px.data[i * 4 + c] ?? 0;
                const lap = Math.abs(4 * v - (px.data[(i - 1) * 4 + c] ?? 0) - (px.data[(i + 1) * 4 + c] ?? 0) - (px.data[(i - w) * 4 + c] ?? 0) - (px.data[(i + w) * 4 + c] ?? 0));
                if (lap > m)
                    m = lap;
            }
            if (m > EDGE_THRESHOLD)
                out[i] = 1;
        }
    return out;
}
/** Gradient (plus grand écart par canal, différences centrées) d'une copie lissée en 3x3 : le grain et les artefacts JPEG disparaissent, les contours du dessin restent. */
export function structureMap(px, threshold) {
    const { width: w, height: h } = px;
    const blur = new Float32Array(w * h * 3);
    for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++)
            for (let c = 0; c < 3; c++) {
                let sum = 0;
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++)
                        sum += px.data[((y + dy) * w + x + dx) * 4 + c] ?? 0;
                blur[(y * w + x) * 3 + c] = sum / 9;
            }
    const out = new Uint8Array(w * h);
    for (let y = 2; y < h - 2; y++)
        for (let x = 2; x < w - 2; x++) {
            const i = y * w + x;
            let m = 0;
            for (let c = 0; c < 3; c++) {
                const gx = Math.abs((blur[(i + 1) * 3 + c] ?? 0) - (blur[(i - 1) * 3 + c] ?? 0));
                const gy = Math.abs((blur[(i + w) * 3 + c] ?? 0) - (blur[(i - w) * 3 + c] ?? 0));
                m = Math.max(m, gx, gy);
            }
            if (m > threshold)
                out[i] = 1;
        }
    return out;
}
/** Deux couleurs d'encre dominantes (remplissage, contour) parmi les pixels de `use`. */
function inkColors(px, use) {
    const buckets = new Map();
    for (let i = 0; i < px.width * px.height; i++) {
        if (!use[i])
            continue;
        const c = rgbAt(px, i);
        const key = ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
        const k = buckets.get(key);
        if (k) {
            k.n++;
            k.r += c.r;
            k.g += c.g;
            k.b += c.b;
        }
        else
            buckets.set(key, { n: 1, r: c.r, g: c.g, b: c.b });
    }
    const sorted = [...buckets.values()].sort((x, y) => y.n - x.n);
    const toRgb = (k) => ({ r: Math.round(k.r / k.n), g: Math.round(k.g / k.n), b: Math.round(k.b / k.n) });
    const first = sorted[0];
    if (!first)
        return undefined;
    const a = toRgb(first);
    // Deuxième couleur : franchement différente de la première et assez représentée.
    let b;
    for (const k of sorted.slice(1)) {
        const c = toRgb(k);
        if (k.n >= 0.12 * first.n && colorDistance(a, c) > 90) {
            b = c;
            break;
        }
    }
    return b ? { a, b } : { a };
}
const lum = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
/**
 * Inclinaison (radians, sens horaire, 0 si inutile ou peu fiable) des lignes d'un texte, d'après le masque de ses glyphes. Les composantes
 * connexes sont regroupées en lignes (profil de projection à l'angle qui aligne le mieux les lignes) ; chaque ligne d'au moins 3
 * composantes donne une droite de base (régression des centres) ; l'angle est la médiane des lignes, sinon celui du profil. Plage 2..20°.
 */
export function estimateTilt(mask, w, h) {
    const xs = [];
    const ys = [];
    for (let i = 0; i < mask.length; i++)
        if (mask[i]) {
            xs.push(i % w);
            ys.push(Math.floor(i / w));
        }
    if (xs.length < 12)
        return 0;
    const deg = Math.PI / 180;
    const score = (a) => {
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const hist = new Map();
        for (let k = 0; k < xs.length; k++) {
            const v = Math.round(ys[k] * c - xs[k] * sn);
            hist.set(v, (hist.get(v) ?? 0) + 1);
        }
        let sum = 0;
        for (const n of hist.values())
            sum += n * n;
        return sum;
    };
    let best = 0;
    let bestScore = score(0);
    const flat = bestScore;
    for (let d = -20; d <= 20; d += 0.5) {
        if (d === 0)
            continue;
        const sc = score(d * deg);
        if (sc > bestScore) {
            bestScore = sc;
            best = d;
        }
    }
    for (let d = best - 0.5; d <= best + 0.5; d += 0.125) {
        const sc = score(d * deg);
        if (sc > bestScore) {
            bestScore = sc;
            best = d;
        }
    }
    const profile = bestScore >= 1.06 * flat ? best * deg : 0;
    // Droites de base par ligne.
    const joined = dilate3(mask, w, h, 1);
    const seen = new Uint8Array(w * h);
    const cents = [];
    for (let i = 0; i < joined.length; i++) {
        if (!joined[i] || seen[i])
            continue;
        const comp = floodComponent(joined, w, h, i, seen);
        let sx = 0, sy = 0, y0 = h, y1 = -1, cnt = 0;
        for (const p of comp.pixels) {
            if (!mask[p])
                continue;
            const x = p % w;
            const y = (p - x) / w;
            sx += x;
            sy += y;
            cnt++;
            if (y < y0)
                y0 = y;
            if (y > y1)
                y1 = y;
        }
        if (cnt >= 6)
            cents.push({ x: sx / cnt, y: sy / cnt, h: y1 - y0 + 1 });
    }
    const ref = profile;
    const c = Math.cos(ref);
    const sn = Math.sin(ref);
    const sorted = cents.map((p) => ({ ...p, v: p.y * c - p.x * sn })).sort((a, b) => a.v - b.v);
    const heights = cents.map((p) => p.h).sort((a, b) => a - b);
    const gap = 0.6 * (heights[Math.floor(heights.length / 2)] ?? 8);
    const lines = [];
    for (const p of sorted) {
        const last = lines[lines.length - 1];
        if (last && p.v - last[last.length - 1].v <= gap)
            last.push(p);
        else
            lines.push([p]);
    }
    const slopes = [];
    for (const line of lines) {
        if (line.length < 3)
            continue;
        const mx = line.reduce((a, p) => a + p.x, 0) / line.length;
        const my = line.reduce((a, p) => a + p.y, 0) / line.length;
        let sxx = 0;
        let sxy = 0;
        for (const p of line) {
            sxx += (p.x - mx) * (p.x - mx);
            sxy += (p.x - mx) * (p.y - my);
        }
        if (sxx < 1e-6)
            continue;
        slopes.push(Math.atan(sxy / sxx));
    }
    let angle = profile;
    if (slopes.length > 0) {
        slopes.sort((a, b) => a - b);
        const med = slopes[Math.floor(slopes.length / 2)];
        if (Math.abs(med - profile) <= 6 * deg)
            angle = med;
    }
    if (Math.abs(angle) > 20 * deg || Math.abs(angle) < 2 * deg)
        return 0;
    return angle;
}
/** Analyse un texte sur le dessin : `ext` est sa boîte (modèle ou pixels). Undefined si aucun glyphe n'est trouvé. */
export function analyzeOnArt(surface, ext) {
    const { width: SW, height: SH } = surface;
    const padX = Math.round(ext.width * 0.12) + 6;
    const padY = Math.round(ext.height * 0.25) + 6;
    const region = clampRect(growRect(ext, padX, padY), SW, SH);
    if (!region)
        return undefined;
    const px = surface.getPixels(region);
    const w = px.width;
    const h = px.height;
    const n = w * h;
    // Fond estimé : prolongement harmonique (lisse) de l'anneau de 3 px au bord de la région vers l'intérieur (aplat ou dégradé).
    let bg = toFloatRgb(px.data, n);
    const ring = new Uint8Array(n);
    const ringAt = (side, x, y) => side === 'l' ? x < 3 : side === 'r' ? x >= w - 3 : side === 't' ? y < 3 : y >= h - 3;
    {
        // Anneau de 3 px au bord de la région, côté par côté : un côté isolé (marge de la page, cadre, autre dessin) est écarté.
        const sides = [];
        const at = ringAt;
        for (const name of ['l', 'r', 't', 'b']) {
            const med = sampleMedianColor({ width: w, height: h, data: px.data }, (x, y) => at(name, x, y));
            sides.push({ name, median: med, count: 1 });
        }
        const others = (s) => sides.filter((o) => o !== s);
        const isolated = (s) => {
            const rest = others(s);
            const farAll = rest.every((o) => colorDistance(o.median, s.median) > 70);
            const restAgree = rest.every((p) => rest.every((q) => colorDistance(p.median, q.median) <= 70));
            return farAll && restAgree;
        };
        const usable = new Set(sides.filter((s) => !isolated(s)).map((s) => s.name));
        const unknownBg = new Uint8Array(n);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const i = y * w + x;
                const edge = [...usable].some((side) => at(side, x, y));
                ring[i] = edge ? 1 : 0;
                unknownBg[i] = edge ? 0 : 1;
            }
        inpaintHarmonic(bg, w, h, unknownBg, ring, 120);
    }
    const diff = new Uint8Array(n);
    const strong = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        const d = colorDistance(rgbAt(px, i), { r: bg[i * 3] ?? 0, g: bg[i * 3 + 1] ?? 0, b: bg[i * 3 + 2] ?? 0 });
        diff[i] = d > 26 ? 1 : 0;
        strong[i] = d >= 60 ? 1 : 0;
    }
    const extW = intersectRect(ext, region);
    if (!extW)
        return undefined;
    const inExt = new Uint8Array(n);
    const inExtDiff = new Uint8Array(n);
    for (let y = extW.y - region.y; y < extW.y - region.y + extW.height; y++)
        for (let x = extW.x - region.x; x < extW.x - region.x + extW.width; x++) {
            inExt[y * w + x] = 1;
            inExtDiff[y * w + x] = strong[y * w + x] ?? 0;
        }
    // Boîte du modèle approximative : un glyphe à moins d'~0,4 hauteur de ligne de la boîte en fait partie.
    const slack = Math.max(4, Math.round(Math.min(ext.height, ext.width) * 0.4));
    const wideRect = intersectRect(growRect(ext, slack, slack), region);
    const inWide = new Uint8Array(n);
    if (wideRect)
        for (let y = wideRect.y - region.y; y < wideRect.y - region.y + wideRect.height; y++)
            for (let x = wideRect.x - region.x; x < wideRect.x - region.x + wideRect.width; x++)
                inWide[y * w + x] = 1;
    const colors = inkColors(px, inExtDiff);
    if (!colors)
        return undefined;
    // Texte coupé par le bord de l'image : l'anneau de ce côté traverse les glyphes (ils continuent au-delà) ; le fond y est réestimé sans
    // les pixels de la couleur de l'encre, sinon les glyphes du bord passent pour du fond et ne sont pas effacés.
    const borderSides = ['l', 't', 'r', 'b'].filter((side) => (side === 'l' && region.x === 0) || (side === 't' && region.y === 0) || (side === 'r' && region.x + w >= SW) || (side === 'b' && region.y + h >= SH));
    if (borderSides.length > 0) {
        const inkLike = (i) => colorDistance(rgbAt(px, i), colors.a) <= 56 || (colors.b !== undefined && colorDistance(rgbAt(px, i), colors.b) <= 56);
        const known2 = new Uint8Array(n);
        const unknown2 = new Uint8Array(n);
        let dropped = 0;
        for (let i = 0; i < n; i++) {
            if (!ring[i]) {
                unknown2[i] = 1;
                continue;
            }
            const x = i % w;
            const y = (i - x) / w;
            if (borderSides.some((side) => ringAt(side, x, y)) && inkLike(i)) {
                unknown2[i] = 1;
                dropped++;
            }
            else
                known2[i] = 1;
        }
        if (dropped > 0) {
            bg = toFloatRgb(px.data, n);
            inpaintHarmonic(bg, w, h, unknown2, known2, 120);
            for (let i = 0; i < n; i++) {
                const d = colorDistance(rgbAt(px, i), { r: bg[i * 3] ?? 0, g: bg[i * 3 + 1] ?? 0, b: bg[i * 3 + 2] ?? 0 });
                diff[i] = d > 26 ? 1 : 0;
                strong[i] = d >= 60 ? 1 : 0;
                if (inExt[i])
                    inExtDiff[i] = strong[i];
            }
        }
    }
    const near = (i) => colorDistance(rgbAt(px, i), colors.a) <= 56 || (colors.b !== undefined && colorDistance(rgbAt(px, i), colors.b) <= 56);
    const fillGuess = colors.b && lum(colors.b) > lum(colors.a) ? colors.b : colors.a;
    const cand0 = new Uint8Array(n);
    // Aplat de la couleur d'une encre qui touche le bord de la fenêtre et couvre une grande part de celle-ci (cœur noir d'onomatopée sur
    // un aplat noir) : c'est du fond, pas du texte (seul le liseré s'y voit). Les côtés collés au bord de l'image (texte coupé) ne comptent pas.
    const flat = new Uint8Array(n);
    const inks = colors.b ? [colors.a, colors.b] : [colors.a];
    for (const c of inks) {
        // Les pixels de l'aplat collés (≤ FLAT_RIM_KEEP px) à l'autre encre restent candidats : c'est le liseré ou le cœur d'un glyphe posé dessus.
        const other = inks.find((o) => o !== c);
        let toOther;
        if (other) {
            const notOther = new Uint8Array(n);
            for (let i = 0; i < n; i++)
                notOther[i] = strong[i] && colorDistance(rgbAt(px, i), other) <= 56 ? 0 : 1;
            toOther = distanceToZero(notOther, w, h);
        }
        const like = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            like[i] = colorDistance(rgbAt(px, i), c) <= FLAT_INK_TOL ? 1 : 0;
        const depth = distanceToZero(like, w, h);
        // Un aplat est épais (bien plus qu'un trait de glyphe) : son pixel le plus profond est loin de tout autre couleur.
        const thick = Math.max(FLAT_MIN_DEPTH, 0.25 * Math.min(ext.width, ext.height));
        const seen = new Uint8Array(n);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const onEdge = (x === 0 && !borderSides.includes('l')) || (y === 0 && !borderSides.includes('t')) || (x === w - 1 && !borderSides.includes('r')) || (y === h - 1 && !borderSides.includes('b'));
                const i = y * w + x;
                if (!onEdge || !like[i] || seen[i])
                    continue;
                const comp = floodComponent(like, w, h, i, seen);
                if (comp.pixels.length < FLAT_INK_SHARE * n)
                    continue;
                let deepest = 0;
                for (const p of comp.pixels)
                    if (depth[p] > deepest)
                        deepest = depth[p];
                if (deepest >= thick)
                    for (const p of comp.pixels)
                        if (!toOther || toOther[p] > FLAT_RIM_KEEP)
                            flat[p] = 1;
            }
    }
    for (let i = 0; i < n; i++)
        if (strong[i] && near(i) && !flat[i])
            cand0[i] = 1;
    // Composantes (jointes par une dilatation d'1 px) qui touchent la boîte du texte ; on écarte celles qui sont démesurées (dessin).
    const joined = dilate3(cand0, w, h, 1);
    const seen = new Uint8Array(n);
    const cand = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        if (!joined[i] || seen[i])
            continue;
        const comp = floodComponent(joined, w, h, i, seen);
        let touches = false;
        let fills = 0;
        // Trait de cadre ou de case qui traverse la région d'un bord à l'autre : pas du texte.
        let cx0 = w, cy0 = h, cx1 = -1, cy1 = -1;
        for (const p of comp.pixels) {
            const x = p % w;
            const y = (p - x) / w;
            if (x < cx0)
                cx0 = x;
            if (x > cx1)
                cx1 = x;
            if (y < cy0)
                cy0 = y;
            if (y > cy1)
                cy1 = y;
        }
        const spanV = cy1 - cy0 + 1 >= 0.85 * h && cx1 - cx0 + 1 <= Math.max(8, 0.06 * w);
        const spanH = cx1 - cx0 + 1 >= 0.85 * w && cy1 - cy0 + 1 <= Math.max(8, 0.06 * h);
        if (spanV || spanH)
            continue;
        for (const p of comp.pixels) {
            if (inWide[p] && cand0[p])
                touches = true;
            if (cand0[p] && colorDistance(rgbAt(px, p), fillGuess) <= 56)
                fills++;
        }
        // Un glyphe à contour contient aussi du remplissage clair : un trait sombre isolé (tête d'un personnage, bord de case) n'en est pas un.
        if (!touches || comp.pixels.length > 2.4 * ext.width * ext.height || (colors.b !== undefined && fills < 4))
            continue;
        for (const p of comp.pixels)
            if (cand0[p])
                cand[p] = 1;
    }
    let count = 0;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < n; i++) {
        if (!cand[i])
            continue;
        count++;
        const x = i % w;
        const y = (i - x) / w;
        if (x < x0)
            x0 = x;
        if (x > x1)
            x1 = x;
        if (y < y0)
            y0 = y;
        if (y > y1)
            y1 = y;
    }
    if (count < 12)
        return undefined;
    // Inclinaison : ligne de base des lignes de texte (régression sur les centres des composantes), repli sur le profil de projection.
    const angle = estimateTilt(cand, w, h);
    // Remplissage = couleur du cœur des glyphes (la plus éloignée du bord du masque), contour = l'autre : texte blanc à contour sombre
    // comme texte noir à contour blanc.
    let fillColor = colors.a;
    let outlineColor;
    let outlineWidth = 0;
    /** Cœur des glyphes à contour (pixels de la couleur de remplissage). */
    let coreOnly;
    if (colors.b) {
        const depth = distanceToZero(cand, w, h);
        // Classe de chaque pixel de glyphe : 1 = plus proche de la couleur a, 2 = de la couleur b.
        const cls = new Uint8Array(n);
        let da = 0, na = 0, db = 0, nb = 0;
        for (let i = 0; i < n; i++) {
            if (!cand[i])
                continue;
            const c = rgbAt(px, i);
            if (colorDistance(c, colors.a) <= colorDistance(c, colors.b)) {
                da += depth[i];
                na++;
                cls[i] = 1;
            }
            else {
                db += depth[i];
                nb++;
                cls[i] = 2;
            }
        }
        const meanA = na === 0 ? 0 : da / na;
        const meanB = nb === 0 ? 0 : db / nb;
        // Le contour enveloppe le remplissage : c'est la classe qui borde l'extérieur du masque (pixels de glyphe voisins d'un pixel hors
        // glyphe) ; le remplissage est l'autre. Repli sur la profondeur moyenne quand les deux bordent autant.
        let edgeA = 0;
        let edgeB = 0;
        for (let y = 1; y < h - 1; y++)
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                if (!cand[i])
                    continue;
                if (cand[i - 1] && cand[i + 1] && cand[i - w] && cand[i + w])
                    continue;
                if (cls[i] === 1)
                    edgeA++;
                else
                    edgeB++;
            }
        const fillCls = edgeA + edgeB >= 12 && Math.abs(edgeA - edgeB) > 0.1 * (edgeA + edgeB) ? (edgeA < edgeB ? 1 : 2) : meanA >= meanB ? 1 : 2;
        if (fillCls === 1) {
            fillColor = colors.a;
            outlineColor = colors.b;
        }
        else {
            fillColor = colors.b;
            outlineColor = colors.a;
        }
        // Épaisseur du contour : pixels de contour / longueur du bord du remplissage (pixels de remplissage voisins d'un autre pixel).
        let rim = 0;
        for (let y = 1; y < h - 1; y++)
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                if (cls[i] !== fillCls)
                    continue;
                if (cls[i - 1] !== fillCls || cls[i + 1] !== fillCls || cls[i - w] !== fillCls || cls[i + w] !== fillCls)
                    rim++;
            }
        const outlinePx = fillCls === 1 ? nb : na;
        outlineWidth = rim === 0 ? 0 : outlinePx / rim;
        // Le contour d'un glyphe est un liseré fin autour du cœur : un pixel de la couleur du contour loin de toute couleur de cœur (aplat
        // clair d'un vêtement, d'un ciel, pris pour du contour) n'est pas du texte. Les pixels du fond de la couleur du cœur comptent :
        // sur un aplat de cette couleur, le cœur s'y confond et seul le liseré se voit.
        const coreColor = fillColor;
        const notCore = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            notCore[i] = colorDistance(rgbAt(px, i), coreColor) <= 56 ? 0 : 1;
        const toCore = distanceToZero(notCore, w, h);
        const reachPx = Math.max(4, 2.5 * outlineWidth + 2);
        const outlineCls = fillCls === 1 ? 2 : 1;
        // Le cœur d'un glyphe à contour est bordé par son liseré : un pixel de la couleur du cœur loin de toute couleur de contour (ombre,
        // tache de sang, trait sombre du dessin collé aux glyphes) n'est pas du texte.
        const outlineRgb = fillCls === 1 ? colors.b : colors.a;
        const notRim = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            notRim[i] = colorDistance(rgbAt(px, i), outlineRgb) <= RIM_COLOR_TOL ? 0 : 1;
        const toRim = distanceToZero(notRim, w, h);
        const coreReach = Math.max(8, 2 * outlineWidth + 2);
        let prunedCore = 0;
        for (let i = 0; i < n; i++)
            if (cand[i] && cls[i] === fillCls && toRim[i] > coreReach) {
                cand[i] = 0;
                prunedCore++;
            }
        coreOnly = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            if (cand[i] && cls[i] === fillCls)
                coreOnly[i] = 1;
        let pruned = prunedCore;
        for (let i = 0; i < n; i++)
            if (cand[i] && cls[i] === outlineCls && toCore[i] > reachPx) {
                cand[i] = 0;
                pruned++;
            }
        if (pruned > 0) {
            x0 = w;
            y0 = h;
            x1 = -1;
            y1 = -1;
            let left = 0;
            for (let i = 0; i < n; i++) {
                if (!cand[i])
                    continue;
                left++;
                const x = i % w;
                const y = (i - x) / w;
                if (x < x0)
                    x0 = x;
                if (x > x1)
                    x1 = x;
                if (y < y0)
                    y0 = y;
                if (y > y1)
                    y1 = y;
            }
            if (left < 12)
                return undefined;
        }
    }
    // Zone effacée : glyphes dilatés de 3 px + halo (pixels un peu écartés du fond, collés aux glyphes : anti-crénelage, artefacts JPEG,
    // ombre), jusqu'à 7 px de pas en pas depuis les glyphes.
    const core = dilate3(cand, w, h, 3);
    // Glyphe à contour : le liseré entoure le cœur sur toute sa longueur, même là où le fond estimé lui ressemble (liseré blanc sur un
    // vêtement clair) : tout pixel de la couleur du contour à moins d'une épaisseur de contour (+2 px) du cœur est effacé.
    if (coreOnly && outlineWidth > 0 && outlineColor) {
        const rim = dilateDisk(coreOnly, w, h, Math.min(10, outlineWidth + 2));
        const oc = outlineColor;
        for (let i = 0; i < n; i++)
            if (rim[i] && colorDistance(rgbAt(px, i), oc) <= RIM_COLOR_TOL)
                core[i] = 1;
    }
    const faint = new Uint8Array(n);
    // Halo = mélange du fond et de la couleur d'encre au bord des glyphes (le contour s'il existe) : l'écart au fond doit pointer vers
    // cette couleur. Un rond de lumière ou un reflet voisin, qui s'écarte du fond dans une autre direction, n'est pas happé.
    const edgeInk = outlineColor ?? fillColor;
    for (let i = 0; i < n; i++) {
        const p = rgbAt(px, i);
        const B = { r: bg[i * 3] ?? 0, g: bg[i * 3 + 1] ?? 0, b: bg[i * 3 + 2] ?? 0 };
        if (colorDistance(p, B) <= HALO_MIN)
            continue;
        const dx = p.r - B.r, dy = p.g - B.g, dz = p.b - B.b;
        const ex = edgeInk.r - B.r, ey = edgeInk.g - B.g, ez = edgeInk.b - B.b;
        const cos = (dx * ex + dy * ey + dz * ez) / (Math.hypot(dx, dy, dz) * Math.hypot(ex, ey, ez) || 1);
        if (cos >= 0.8)
            faint[i] = 1;
    }
    const halo = dilate3(cand, w, h, 7, faint);
    const erase = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        erase[i] = core[i] || halo[i] ? 1 : 0;
    // Densité de contours du dessin autour (hors glyphes dilatés) : fond uni ou dégradé doux si faible.
    const edges = edgeMap(px);
    const wide = dilate3(erase, w, h, 2);
    let known = 0;
    let edgeCount = 0;
    for (let i = 0; i < n; i++) {
        if (wide[i])
            continue;
        const x = i % w;
        const y = (i - x) / w;
        if (x < 1 || y < 1 || x > w - 2 || y > h - 2)
            continue;
        known++;
        if (edges[i])
            edgeCount++;
    }
    const edgeDensity = known === 0 ? 1 : edgeCount / known;
    const structure = structureMap(px, STRUCTURE_THRESHOLD);
    let structCount = 0;
    let structKnown = 0;
    for (let i = 0; i < n; i++) {
        if (wide[i])
            continue;
        const x = i % w;
        const y = (i - x) / w;
        if (x < 2 || y < 2 || x > w - 3 || y > h - 3)
            continue;
        structKnown++;
        if (structure[i])
            structCount++;
    }
    const detail = structKnown === 0 ? 1 : structCount / structKnown;
    const ink = { x: region.x + x0, y: region.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
    return {
        rect: region,
        pixels: px,
        glyph: cand,
        erase,
        fillColor,
        ...(outlineColor ? { outlineColor } : {}),
        angle,
        smooth: edgeDensity < SMOOTH_EDGE_DENSITY,
        edgeDensity,
        detail,
        ink,
        outlineWidth,
    };
}
/**
 * Efface les glyphes : reconstruction du fond à partir des pixels voisins, bord adouci de 1 px. Fond lisse (aplat, dégradé) : diffusion
 * harmonique. Fond texturé (grain, fumée, éclaboussures) : diffusion pour les basses fréquences, grain recopié depuis des pièces voisines.
 */
export function onArtPatch(an) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    // Tout le voisinage des glyphes (4 px) est reconstruit : un halo JPEG ou d'anti-crénelage plus large que la zone effacée, pris comme
    // source, redessinerait les glyphes en gris pâle (fantôme). Sources : au-delà de 5 px.
    const near = dilate3(an.erase, w, h, 4);
    const far = dilate3(an.erase, w, h, 5);
    const usable = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        usable[i] = far[i] ? 0 : 1;
    const { rgb } = inpaintTextured(an.pixels.data, w, h, near, usable, an.ink.x * 7 + an.ink.y);
    // Opacité : pleine sur les glyphes et 2 px autour, puis fondu sur les 2 px suivants vers l'image d'origine.
    const full = dilate3(an.erase, w, h, 2);
    const d3 = dilate3(an.erase, w, h, 3);
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
        const a = full[i] ? 1 : d3[i] ? 0.66 : near[i] ? 0.33 : 0;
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
 * Qualité de l'effacement : continuité au bord de la pièce (« raccord ») et énergie de gradient de l'intérieur reconstruit comparée à celle
 * du dessin voisin. Un effacement qui réussit prolonge le dessin (raccord ≈ écart naturel, énergie comparable) ; sur une zone détaillée
 * (visage, vêtement), la reconstruction produit des plaques lissées ou des blocs : raccord élevé, énergie très inférieure.
 */
export function inpaintResidual(an, patch) {
    const { width: w, height: h } = an.pixels;
    const n = w * h;
    const alpha = (i) => patch.rgba[i * 4 + 3] ?? 0;
    const painted = new Uint8Array(n);
    let area = 0;
    for (let i = 0; i < n; i++)
        if (alpha(i) >= 250) {
            painted[i] = 1;
            area++;
        }
    const any = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        any[i] = alpha(i) > 0 ? 1 : 0;
    const ringMask = dilate3(any, w, h, 12);
    const orig = (i, c) => an.pixels.data[i * 4 + c] ?? 0;
    const pat = (i, c) => patch.rgba[i * 4 + c] ?? 0;
    let seamSum = 0;
    let seamN = 0;
    let natSum = 0;
    let natN = 0;
    let inSum = 0;
    let inN = 0;
    let ringSum = 0;
    let ringN = 0;
    const diff = (a, i, b, j) => Math.max(Math.abs(a(i, 0) - b(j, 0)), Math.abs(a(i, 1) - b(j, 1)), Math.abs(a(i, 2) - b(j, 2)));
    for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            if (painted[i]) {
                for (const j of [i - 1, i + 1, i - w, i + w]) {
                    if (!painted[j]) {
                        seamSum += diff(pat, i, orig, j);
                        seamN++;
                    }
                }
                if (painted[i + 1] && painted[i + w]) {
                    inSum += diff(pat, i, pat, i + 1) + diff(pat, i, pat, i + w);
                    inN++;
                }
            }
            else if (!any[i] && ringMask[i] && !any[i + 1] && !any[i + w]) {
                const g = diff(orig, i, orig, i + 1) + diff(orig, i, orig, i + w);
                natSum += g / 2;
                natN++;
                ringSum += g;
                ringN++;
            }
        }
    const nat = natN === 0 ? 0 : natSum / natN;
    const seam = seamN === 0 ? 0 : seamSum / seamN;
    const ringEnergy = ringN === 0 ? 0 : ringSum / ringN;
    const inEnergy = inN === 0 ? 0 : inSum / inN;
    return { seamRatio: seam / (nat + 2), energyRatio: inEnergy / (ringEnergy + 1), ringEnergy, area };
}
/**
 * Emplacement d'une légende `width` x `height` autour de `ext` : le rectangle de plus faible densité de contours (le dessin y est
 * calme : ni visage ni trait fin), pas trop loin du texte, sans recouvrir `ext`. Undefined si rien ne tient dans la surface.
 */
export function pickCaptionRect(surface, ext, width, height) {
    const { width: SW, height: SH } = surface;
    if (width > SW || height > SH)
        return undefined;
    const win = clampRect(growRect(ext, width + 8, height + 8), SW, SH);
    if (!win)
        return undefined;
    const px = surface.getPixels(win);
    const w = px.width;
    const h = px.height;
    const edges = edgeMap(px);
    const integral = new Uint32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) {
            row += edges[y * w + x];
            integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
        }
    }
    const sum = (x, y, rw, rh) => integral[(y + rh) * (w + 1) + x + rw] - integral[y * (w + 1) + x + rw] - integral[(y + rh) * (w + 1) + x] + integral[y * (w + 1) + x];
    const ex = ext.x - win.x;
    const ey = ext.y - win.y;
    const cx = ex + ext.width / 2;
    const cy = ey + ext.height / 2;
    const diag = Math.hypot(width + ext.width, height + ext.height);
    let best;
    const step = Math.max(4, Math.round(Math.min(width, height) / 6));
    for (let y = 0; y + height <= h; y += step) {
        for (let x = 0; x + width <= w; x += step) {
            // Sans recouvrir le texte d'origine (marge de 2 px).
            if (x < ex + ext.width + 2 && x + width > ex - 2 && y < ey + ext.height + 2 && y + height > ey - 2)
                continue;
            const density = sum(x, y, width, height) / (width * height);
            const dist = Math.hypot(x + width / 2 - cx, y + height / 2 - cy);
            const cost = density + 0.06 * (dist / diag);
            if (!best || cost < best.cost)
                best = { rect: { x: win.x + x, y: win.y + y, width, height }, density, cost };
        }
    }
    return best ? { rect: best.rect, density: best.density } : undefined;
}
/** Pixel de trait de cadre : sombre et neutre (noir, gris foncé), pas un rouge ou un bleu sombre du dessin. */
const isFramePx = (d, o) => {
    const r = d[o] ?? 0;
    const g = d[o + 1] ?? 0;
    const b = d[o + 2] ?? 0;
    const mx = Math.max(r, g, b);
    return mx < 90 && mx - Math.min(r, g, b) < 40;
};
/** Épaisseur maximale (px) d'un trait de cadre de case. */
const MAX_FRAME_THICKNESS = 14;
/**
 * Bornes de la case qui contient `ink` : depuis chaque bord des glyphes, on cherche vers l'extérieur le premier trait de cadre (colonne ou
 * ligne sombre et neutre sur au moins 85 % de l'étendue du texte), sinon le bord de l'image. Le texte redessiné reste dedans.
 */
export function panelBounds(surface, ink) {
    const { width: W, height: H } = surface;
    const reach = Math.max(ink.width, ink.height);
    const area = clampRect(growRect(ink, reach, reach), W, H);
    const out = { left: 0, top: 0, right: W - 1, bottom: H - 1 };
    if (!area)
        return out;
    const px = surface.getPixels(area);
    const { width: w, height: h, data } = px;
    const ix0 = ink.x - area.x;
    const iy0 = ink.y - area.y;
    const ix1 = ix0 + ink.width - 1;
    const iy1 = iy0 + ink.height - 1;
    const colFrame = (x) => {
        let dark = 0;
        for (let y = iy0; y <= iy1; y++)
            if (isFramePx(data, (y * w + x) * 4))
                dark++;
        return dark >= 0.85 * ink.height;
    };
    const rowFrame = (y) => {
        let dark = 0;
        for (let x = ix0; x <= ix1; x++)
            if (isFramePx(data, (y * w + x) * 4))
                dark++;
        return dark >= 0.85 * ink.width;
    };
    // Un trait de cadre est fin (quelques pixels) : une plage sombre plus épaisse est du dessin (nuit, ombre), pas un cadre.
    const scan = (from, step, limit, isFrame) => {
        for (let v = from; step > 0 ? v < limit : v >= limit; v += step) {
            if (!isFrame(v))
                continue;
            let run = 0;
            for (let u = v; step > 0 ? u < limit : u >= limit; u += step) {
                if (!isFrame(u))
                    break;
                run++;
            }
            if (run <= MAX_FRAME_THICKNESS)
                return v;
            v += step * (run - 1);
        }
        return undefined;
    };
    const l = scan(ix0 - 1, -1, 0, colFrame);
    if (l !== undefined)
        out.left = area.x + l + 1;
    const r = scan(ix1 + 1, 1, w, colFrame);
    if (r !== undefined)
        out.right = area.x + r - 1;
    const t = scan(iy0 - 1, -1, 0, rowFrame);
    if (t !== undefined)
        out.top = area.y + t + 1;
    const b = scan(iy1 + 1, 1, h, rowFrame);
    if (b !== undefined)
        out.bottom = area.y + b - 1;
    return out;
}
/**
 * Boîte droite (avant rotation) d'un texte incliné de `angle` dont la boîte englobante vaut `ink` : on inverse
 * W = w·cos + h·sin, H = w·sin + h·cos. Repli sur la hauteur la plus plausible quand l'inversion dégénère (angle proche de 45°, ligne fine).
 */
export function unrotatedSize(ink, angle) {
    const c = Math.cos(Math.abs(angle));
    const s = Math.sin(Math.abs(angle));
    const det = c * c - s * s;
    if (s < 1e-3 || det < 0.2)
        return { width: ink.width, height: ink.height };
    const width = (ink.width * c - ink.height * s) / det;
    const height = (ink.height * c - ink.width * s) / det;
    if (width <= 0 || height < 0.25 * ink.height)
        return { width: ink.width, height: Math.max(0.25 * ink.height, ink.height - ink.width * s) };
    return { width, height };
}
/**
 * Effacement d'une onomatopée dessinée sur le dessin : le masque des glyphes (cœur et contour, halo compris, élargi de 2 px) est
 * reconstruit par exemplaires (`inpaintPatches`) à partir d'une fenêtre élargie autour du texte : le dessin voisin (vêtement, visage,
 * aplat, décor) est prolongé par de vrais morceaux de lui-même. `exclude` : zones de texte des autres régions, jamais prises comme source.
 */
export function sfxArtPatch(surface, an, exclude = []) {
    const pad = Math.round(0.35 * Math.max(an.ink.width, an.ink.height)) + 16;
    const win = clampRect(growRect(an.rect, pad, pad), surface.width, surface.height) ?? an.rect;
    const px = surface.getPixels(win);
    const w = px.width;
    const h = px.height;
    const n = w * h;
    const ox = an.rect.x - win.x;
    const oy = an.rect.y - win.y;
    const aw = an.pixels.width;
    const erase = new Uint8Array(n);
    for (let y = 0; y < an.pixels.height; y++)
        for (let x = 0; x < aw; x++)
            if (an.erase[y * aw + x])
                erase[(y + oy) * w + x + ox] = 1;
    const hole = dilate3(erase, w, h, 2);
    // Sources : loin du trou (le halo JPEG au bord des glyphes n'est pas recopié) et hors du texte des autres régions.
    const far = dilate3(erase, w, h, 5);
    const source = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        source[i] = far[i] ? 0 : 1;
    for (const r of exclude) {
        const c = intersectRect(r, win);
        if (!c)
            continue;
        for (let y = c.y - win.y; y < c.y - win.y + c.height; y++)
            for (let x = c.x - win.x; x < c.x - win.x + c.width; x++)
                source[y * w + x] = 0;
    }
    const rgb = inpaintPatches(px.data, w, h, hole, source, an.ink.x * 7 + an.ink.y);
    // Pixels hors du trou inchangés : seule la zone reconstruite est peinte (ses bords prolongent déjà le dessin voisin).
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
        if (!hole[i])
            continue;
        out[i * 4] = rgb[i * 3];
        out[i * 4 + 1] = rgb[i * 3 + 1];
        out[i * 4 + 2] = rgb[i * 3 + 2];
        out[i * 4 + 3] = 255;
    }
    return { rect: win, rgba: out };
}
//# sourceMappingURL=onart.js.map