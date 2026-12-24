// Texte dessiné à contour (onomatopée, titre) sur un dessin chargé : quels pixels sont des lettres ? La couleur seule ne suffit pas : le
// cœur noir d'une onomatopée a la couleur des cheveux ou de la gouttière voisine. Ce qui distingue une lettre est sa CONSTRUCTION : un cœur
// entièrement cerné par un liseré fin, d'une seule couleur et d'épaisseur régulière. On essaie donc chaque couleur présente dans la boîte
// comme liseré, on garde les zones qu'il enferme, et on ne retient que les lettres qui remplissent bien la boîte annoncée. Les cheveux, un
// aplat noir ou un vêtement ne sont pas cernés par ce liseré : ils ne sont jamais effacés. Texte plein (sans liseré) : mêmes exigences de
// taille, de netteté et de contenance dans la boîte.
import { colorDistance } from './mask.js';
import { distanceToZero, floodComponent } from './pixelops.js';
/** Écart (plus grand écart par canal) en deçà duquel un pixel est de la couleur du liseré ; l'anti-crénelage en fait encore partie. */
const OUTLINE_TOL = 64;
/** Écart en deçà duquel deux zones cernées ont le même remplissage. */
const FILL_TOL = 60;
/** Couleurs essayées comme liseré. */
const MAX_COLORS = 10;
/** Part minimale du bord d'une zone cernée où l'épaisseur du liseré est proche de sa valeur médiane. */
const REGULAR_RIM = 0.6;
/** Le cœur d'une lettre à contour est au moins aussi étendu que cette part du liseré (sinon : creux des lettres d'un texte plein). */
const MIN_CORE_RATIO = 0.32;
/** Recouvrement minimal avec la boîte annoncée. */
const MIN_SCORE = 0.3;
/** Écart maximal d'un vrai liseré à sa couleur, au cœur du trait : un trait du dessin d'une teinte voisine s'en écarte davantage. */
const PURE_TOL = 26;
/** Part minimale du bord d'une lettre où le liseré atteint sa couleur pure. */
const PURE_RIM = 0.7;
/**
 * Part minimale des traits de la couleur du liseré expliquée par les cœurs trouvés, quand ceux-ci ont la couleur du dehors. En dessous, le
 * texte est lu comme plein : sur un tel fond, effacer les seuls liserés suffit de toute façon.
 */
const MIN_EXPLAINED = 0.85;
/** Zone cernée plus petite (px) : bruit. */
const MIN_CORE_PX = 6;
/** Fenêtre plus grande (px) : la couleur du liseré est d'abord cherchée sur une copie réduite. */
const COARSE_PIXELS = 40_000;
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const at = (px, i) => ({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 });
/** Couleurs dominantes des pixels de `box` (histogramme grossier, pics espacés). */
export function dominantColors(px, box, max = MAX_COLORS) {
    const buckets = new Map();
    let total = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((box.width * box.height) / 40_000)));
    for (let y = box.y; y < box.y + box.height; y += step)
        for (let x = box.x; x < box.x + box.width; x += step) {
            const c = at(px, y * px.width + x);
            const key = ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
            const k = buckets.get(key);
            total++;
            if (k) {
                k.n++;
                k.r += c.r;
                k.g += c.g;
                k.b += c.b;
            }
            else
                buckets.set(key, { n: 1, r: c.r, g: c.g, b: c.b });
        }
    const sorted = [...buckets.values()].sort((a, b) => b.n - a.n);
    const out = [];
    for (const k of sorted) {
        if (out.length >= max || k.n < 0.003 * total)
            break;
        const c = { r: Math.round(k.r / k.n), g: Math.round(k.g / k.n), b: Math.round(k.b / k.n) };
        if (out.every((o) => colorDistance(o, c) > 40))
            out.push(c);
    }
    return out;
}
const median = (v) => {
    if (v.length === 0)
        return 0;
    v.sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
};
/** Le point est dans la boîte d'un autre texte de la page (et pas dans celle-ci) : ses lettres ne sont pas les nôtres. */
const inOther = (x, y, box, others) => {
    const inside = (r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
    return !inside(box) && others.some(inside);
};
/** Part du bord de la zone `pixels` derrière laquelle, à moins de `reach` px, le liseré atteint sa couleur pure. */
function pureRim(px, pixels, barrier, outline, reach) {
    const { width: w, height: h } = px;
    let pure = 0;
    let total = 0;
    for (const p of pixels) {
        const x = p % w;
        const y = (p - x) / w;
        for (const [dx, dy] of NEIGHBOURS) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || !barrier[ny * w + nx])
                continue;
            total++;
            for (let k = 1; k <= reach; k++) {
                const qx = x + k * dx, qy = y + k * dy;
                if (qx < 0 || qy < 0 || qx >= w || qy >= h)
                    break;
                if (colorDistance(at(px, qy * w + qx), outline) <= PURE_TOL) {
                    pure++;
                    break;
                }
            }
        }
    }
    return total === 0 ? 0 : pure / total;
}
/** Creux d'une zone : pixels de sa boîte qu'on n'atteint pas depuis le dehors sans la traverser. */
function hollows(pixels, w, box) {
    const bw = box.x1 - box.x0 + 3;
    const bh = box.y1 - box.y0 + 3;
    // 1 = zone, 2 = dehors ; la marge d'un pixel autour de la boîte relie tout le dehors.
    const mark = new Uint8Array(bw * bh);
    const local = (i) => (Math.floor(i / w) - box.y0 + 1) * bw + (i % w) - box.x0 + 1;
    for (const p of pixels)
        mark[local(p)] = 1;
    const stack = [0];
    mark[0] = 2;
    while (stack.length > 0) {
        const i = stack.pop();
        const x = i % bw;
        for (const j of [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw])
            if (j >= 0 && j < mark.length && mark[j] === 0) {
                mark[j] = 2;
                stack.push(j);
            }
    }
    return (i) => mark[local(i)] === 0;
}
/** Zones cernées par un liseré de couleur `outline` : leur couleur, l'épaisseur du liseré autour d'elles. */
function enclosedCores(px, outline, box, maxRim, imageSides, others) {
    const { width: w, height: h } = px;
    const n = w * h;
    const barrier = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        barrier[i] = colorDistance(at(px, i), outline) <= OUTLINE_TOL ? 1 : 0;
    // Dehors : tout ce qu'on atteint depuis le bord de la fenêtre sans traverser le liseré.
    const outside = new Uint8Array(n);
    const stack = [];
    const push = (i) => {
        if (!outside[i] && !barrier[i]) {
            outside[i] = 1;
            stack.push(i);
        }
    };
    for (let x = 0; x < w; x++) {
        if (!imageSides.top)
            push(x);
        if (!imageSides.bottom)
            push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
        if (!imageSides.left)
            push(y * w);
        if (!imageSides.right)
            push(y * w + w - 1);
    }
    while (stack.length > 0) {
        const i = stack.pop();
        const x = i % w;
        if (x > 0)
            push(i - 1);
        if (x < w - 1)
            push(i + 1);
        if (i >= w)
            push(i - w);
        if (i < n - w)
            push(i + w);
    }
    const notOutside = new Uint8Array(n);
    const inner = new Uint8Array(n);
    let enclosed = 0;
    for (let i = 0; i < n; i++) {
        notOutside[i] = outside[i] ? 0 : 1;
        inner[i] = notOutside[i] && !barrier[i] ? 1 : 0;
        enclosed += inner[i];
    }
    if (enclosed < 0.02 * box.width * box.height)
        return { cores: [], barrier, toOutside: new Float32Array(0) };
    const toOutside = distanceFrom(outside, notOutside, w, h);
    const seen = new Uint8Array(n);
    const cores = [];
    const maxArea = 0.6 * box.width * box.height;
    for (let i = 0; i < n; i++) {
        if (!inner[i] || seen[i])
            continue;
        const { pixels } = floodComponent(inner, w, h, i, seen);
        if (pixels.length < MIN_CORE_PX || pixels.length > maxArea)
            continue;
        let sx = 0, sy = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
        const rims = [];
        /** Pixel de liseré de chaque mesure de `rims`. */
        const rimAt = [];
        const rs = [], gs = [], bs = [];
        const stride = Math.max(1, Math.floor(pixels.length / 400));
        for (let k = 0; k < pixels.length; k++) {
            const p = pixels[k];
            const x = p % w;
            const y = (p - x) / w;
            sx += x;
            sy += y;
            if (x < x0)
                x0 = x;
            if (x > x1)
                x1 = x;
            if (y < y0)
                y0 = y;
            if (y > y1)
                y1 = y;
            // Épaisseur du liseré vue du cœur : distance au dehors depuis chaque pixel de liseré voisin.
            if (x > 0 && barrier[p - 1])
                rimAt.push(p - 1);
            if (x < w - 1 && barrier[p + 1])
                rimAt.push(p + 1);
            if (y > 0 && barrier[p - w])
                rimAt.push(p - w);
            if (y < h - 1 && barrier[p + w])
                rimAt.push(p + w);
            if (k % stride === 0) {
                rs.push(px.data[p * 4]);
                gs.push(px.data[p * 4 + 1]);
                bs.push(px.data[p * 4 + 2]);
            }
        }
        const mx = sx / pixels.length;
        const my = sy / pixels.length;
        // Centre hors de la boîte annoncée (élargie d'un quart) : ce n'est pas ce texte.
        if (mx < box.x - 0.25 * box.width || mx > box.x + 1.25 * box.width || my < box.y - 0.25 * box.height || my > box.y + 1.25 * box.height)
            continue;
        if (inOther(mx, my, box, others) || rimAt.length === 0)
            continue;
        // Le creux d'une lettre (O, ㅇ, の) est bordé du même liseré, mais loin du dehors : il ne dit rien de l'épaisseur.
        const hollow = hollows(pixels, w, { x0, y0, x1, y1 });
        for (const q of rimAt)
            if (!hollow(q))
                rims.push(toOutside[q]);
        if (rims.length === 0)
            continue;
        const rim = median(rims);
        if (rim > maxRim)
            continue;
        let regular = 0;
        for (const r of rims)
            if (r >= 0.4 * rim - 0.5 && r <= 1.9 * rim + 1)
                regular++;
        if (regular < REGULAR_RIM * rims.length)
            continue;
        if (pureRim(px, pixels, barrier, outline, Math.max(2, Math.ceil(rim))) < PURE_RIM)
            continue;
        cores.push({ pixels, color: { r: median(rs), g: median(gs), b: median(bs) }, rim, box: { x0, y0, x1, y1 } });
    }
    return { cores, barrier, toOutside };
}
const CLOSED = { left: false, top: false, right: false, bottom: false };
/** Copie réduite d'un facteur entier (un pixel sur `s`, sans mélange : les couleurs restent exactes). */
function decimate(px, s) {
    const w = Math.floor(px.width / s);
    const h = Math.floor(px.height / s);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const o = (y * s * px.width + x * s) * 4;
            const d = (y * w + x) * 4;
            data[d] = px.data[o];
            data[d + 1] = px.data[o + 1];
            data[d + 2] = px.data[o + 2];
            data[d + 3] = 255;
        }
    return { width: w, height: h, data };
}
/**
 * Lettres à contour de `px` pour la boîte `box` (coordonnées de `px`). Undefined si aucune construction « cœur cerné d'un liseré fin »
 * ne remplit assez la boîte : texte plein, ou boîte posée à côté du texte. Grande fenêtre : la couleur du liseré est choisie sur une copie
 * réduite, seule la couleur retenue est ensuite analysée à pleine résolution. `inks` : couleurs possibles du liseré (celles de `px` par
 * défaut) ; sur une copie détramée, les gris de mélange au bord des lettres ne sont pas des encres.
 */
export function findOutlinedText(px, box, imageSides = CLOSED, others = [], inks) {
    const colors = inks ?? dominantColors(px, box);
    const s = Math.min(3, Math.floor(Math.sqrt((px.width * px.height) / COARSE_PIXELS)));
    const small = { x: Math.floor(box.x / s), y: Math.floor(box.y / s), width: Math.max(1, Math.floor(box.width / s)), height: Math.max(1, Math.floor(box.height / s)) };
    const smallOthers = others.map((o) => ({ x: o.x / s, y: o.y / s, width: o.width / s, height: o.height / s }));
    const first = s < 2 ? bestOutlined(px, box, colors, imageSides, others) : bestOutlined(decimate(px, s), small, colors, imageSides, smallOthers);
    // Couleur du liseré : celle de ses propres pixels, plus sûre que le pic de couleur de départ (teinte du dessin voisine du liseré).
    const best = first && (bestOutlined(px, box, [first.outlineColor], imageSides, others) ?? (s < 2 ? first : undefined));
    if (best)
        addSiblings(px, box, best, imageSides, others);
    return best;
}
/** Part minimale du bord d'une lettre où l'on trouve le liseré, quand celui-ci est ouvert quelque part. */
const SIBLING_RIM = 0.7;
/**
 * Lettres sœurs : même remplissage, dans la boîte, bordées presque partout du même liseré, mais que ce liseré n'enferme pas tout à fait (il
 * se fond dans un trait du dessin). Sans elles, une partie du mot resterait en place. Complète `text` sur place.
 */
function addSiblings(px, box, text, imageSides, others) {
    const { width: w, height: h } = px;
    const n = w * h;
    const like = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        like[i] = !text.glyph[i] && colorDistance(at(px, i), text.fillColor) <= FILL_TOL ? 1 : 0;
    const letters = largestComponent(text.core, w, h);
    const seen = new Uint8Array(n);
    const added = new Uint8Array(n);
    const reach = Math.max(2, Math.ceil(text.outlineWidth));
    let count = 0;
    for (let y0 = Math.max(0, box.y); y0 < Math.min(h, box.y + box.height); y0++)
        for (let x0 = Math.max(0, box.x); x0 < Math.min(w, box.x + box.width); x0++) {
            const i = y0 * w + x0;
            if (!like[i] || seen[i])
                continue;
            const { pixels } = floodComponent(like, w, h, i, seen);
            if (pixels.length < STRAY_SHARE * letters || pixels.length > 2.5 * letters)
                continue;
            let inside = 0;
            let sx = 0;
            let sy = 0;
            let cut = false;
            for (const p of pixels) {
                const x = p % w;
                const y = (p - x) / w;
                sx += x;
                sy += y;
                if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)
                    inside++;
                if ((x === 0 && !imageSides.left) || (y === 0 && !imageSides.top) || (x === w - 1 && !imageSides.right) || (y === h - 1 && !imageSides.bottom))
                    cut = true;
            }
            if (cut || inside < MIN_INSIDE * pixels.length || inOther(sx / pixels.length, sy / pixels.length, box, others))
                continue;
            let rim = 0;
            let edge = 0;
            for (const p of pixels) {
                const x = p % w;
                const y = (p - x) / w;
                for (const [dx, dy] of NEIGHBOURS) {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h || like[ny * w + nx])
                        continue;
                    edge++;
                    for (let k = 1; k <= reach; k++) {
                        const qx = x + k * dx, qy = y + k * dy;
                        if (qx < 0 || qy < 0 || qx >= w || qy >= h)
                            break;
                        if (colorDistance(at(px, qy * w + qx), text.outlineColor) <= PURE_TOL) {
                            rim++;
                            break;
                        }
                    }
                }
            }
            if (rim < SIBLING_RIM * edge)
                continue;
            for (const p of pixels)
                added[p] = 1;
            count += pixels.length;
        }
    if (count === 0)
        return;
    const notAdded = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        notAdded[i] = added[i] ? 0 : 1;
    const dist = distanceFrom(added, notAdded, w, h);
    for (let i = 0; i < n; i++) {
        if (added[i])
            text.core[i] = text.glyph[i] = 1;
        else if (dist[i] <= text.outlineWidth + 1.5 && colorDistance(at(px, i), text.outlineColor) <= OUTLINE_TOL)
            text.glyph[i] = 1;
    }
}
/** Taille (px) de la plus grande composante de `mask`. */
function largestComponent(mask, w, h) {
    const seen = new Uint8Array(mask.length);
    let pixels = 0;
    for (let i = 0; i < mask.length; i++)
        if (mask[i] && !seen[i])
            pixels = Math.max(pixels, floodComponent(mask, w, h, i, seen).pixels.length);
    return pixels;
}
/** Couleur médiane du liseré (pixels de lettre hors du cœur et de son bord anti-crénelé). */
function rimColor(px, glyph, core) {
    const { width: w, height: h } = px;
    const rs = [], gs = [], bs = [];
    for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            if (!glyph[i] || core[i] || core[i - 1] || core[i + 1] || core[i - w] || core[i + w] || !glyph[i - 1] || !glyph[i + 1] || !glyph[i - w] || !glyph[i + w])
                continue;
            const c = at(px, i);
            rs.push(c.r);
            gs.push(c.g);
            bs.push(c.b);
        }
    return rs.length < 8 ? undefined : { r: median(rs), g: median(gs), b: median(bs) };
}
/** Lettre hors de la boîte annoncée : gardée si elle est d'une taille comparable (part de la plus grande) aux autres. */
const STRAY_SHARE = 0.12;
/**
 * Retire de `glyph` (et de `core`) les miettes hors de la boîte : éclats et reflets du dessin cernés par hasard. Renvoie l'étendue des
 * lettres restantes, undefined s'il n'en reste pas.
 */
function dropCrumbs(glyph, core, w, h, box, imageSides) {
    const seen = new Uint8Array(glyph.length);
    const comps = [];
    let largest = 0;
    for (let i = 0; i < glyph.length; i++) {
        if (!glyph[i] || seen[i])
            continue;
        const { pixels } = floodComponent(glyph, w, h, i, seen);
        const c = { pixels, x0: w, y0: h, x1: -1, y1: -1, inside: false };
        for (const p of pixels) {
            const x = p % w;
            const y = (p - x) / w;
            if (x < c.x0)
                c.x0 = x;
            if (x > c.x1)
                c.x1 = x;
            if (y < c.y0)
                c.y0 = y;
            if (y > c.y1)
                c.y1 = y;
        }
        const cx = (c.x0 + c.x1) / 2;
        const cy = (c.y0 + c.y1) / 2;
        c.inside = cx >= box.x && cx <= box.x + box.width && cy >= box.y && cy <= box.y + box.height;
        comps.push(c);
        if (pixels.length > largest)
            largest = pixels.length;
    }
    const own = comps.filter((c) => c.inside && c.pixels.length >= STRAY_SHARE * largest);
    const sides = own.map((c) => Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1);
    const letter = median(sides);
    // Une lettre hors de la boîte suit les autres : à moins d'une lettre d'une lettre sûre, et de taille voisine.
    const follows = (c) => Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1 <= 2 * letter &&
        own.some((o) => Math.max(c.x0 - o.x1, o.x0 - c.x1, c.y0 - o.y1, o.y0 - c.y1) <= letter);
    const out = { x0: w, y0: h, x1: -1, y1: -1 };
    for (const c of comps) {
        // Coupé par le bord de la fenêtre (pas par celui de l'image) : un morceau du dessin qui continue au-delà.
        const cut = (c.x0 === 0 && !imageSides.left) || (c.y0 === 0 && !imageSides.top) || (c.x1 === w - 1 && !imageSides.right) || (c.y1 === h - 1 && !imageSides.bottom);
        if (!c.inside && (cut || c.pixels.length < STRAY_SHARE * largest || !follows(c))) {
            for (const p of c.pixels) {
                glyph[p] = 0;
                core[p] = 0;
            }
            continue;
        }
        out.x0 = Math.min(out.x0, c.x0);
        out.y0 = Math.min(out.y0, c.y0);
        out.x1 = Math.max(out.x1, c.x1);
        out.y1 = Math.max(out.y1, c.y1);
    }
    return out.x1 < 0 ? undefined : out;
}
/** Le dehors, juste derrière les lettres `glyph`, est-il de la couleur `fill` de leur cœur ? */
function outsideLike(px, glyph, barrier, fill) {
    const { width: w, height: h } = px;
    let like = 0;
    let total = 0;
    for (let y = 2; y < h - 2; y++)
        for (let x = 2; x < w - 2; x++) {
            const i = y * w + x;
            if (!glyph[i] || !barrier[i])
                continue;
            for (const j of [i - 2, i + 2, i - 2 * w, i + 2 * w]) {
                if (glyph[j] || barrier[j])
                    continue;
                total++;
                if (colorDistance(at(px, j), fill) <= FILL_TOL)
                    like++;
            }
        }
    return total > 0 && like > 0.5 * total;
}
function bestOutlined(px, box, colors, imageSides, others) {
    const { width: w, height: h } = px;
    const n = w * h;
    const maxRim = Math.min(24, Math.max(4, 0.1 * Math.min(box.width, box.height)));
    let best;
    let bestRank = 0;
    for (const outline of colors) {
        const { cores, barrier, toOutside } = enclosedCores(px, outline, box, maxRim, imageSides, others);
        if (cores.length === 0)
            continue;
        // Même remplissage pour toutes les lettres : on garde la famille de couleur la plus étendue (les creux des lettres, qui laissent voir
        // le dessin, et les zones du dessin cernées par hasard ont une autre couleur).
        const groups = [];
        for (const c of [...cores].sort((a, b) => b.pixels.length - a.pixels.length)) {
            const g = groups.find((q) => colorDistance(q.color, c.color) <= FILL_TOL);
            if (g) {
                g.cores.push(c);
                g.area += c.pixels.length;
            }
            else
                groups.push({ color: c.color, area: c.pixels.length, cores: [c] });
        }
        for (const g of groups) {
            const rim = median(g.cores.map((c) => c.rim));
            const kept = g.cores.filter((c) => c.rim <= 2 * rim + 1 && c.rim >= 0.4 * rim - 0.5);
            const core = new Uint8Array(n);
            const notCore = new Uint8Array(n).fill(1);
            let area = 0;
            let x0 = w, y0 = h, x1 = -1, y1 = -1;
            for (const c of kept) {
                for (const p of c.pixels) {
                    core[p] = 1;
                    notCore[p] = 0;
                }
                area += c.pixels.length;
                x0 = Math.min(x0, c.box.x0);
                y0 = Math.min(y0, c.box.y0);
                x1 = Math.max(x1, c.box.x1);
                y1 = Math.max(y1, c.box.y1);
            }
            if (area < 12)
                continue;
            // Liseré : pixels de sa couleur à moins d'une épaisseur et demie d'un cœur, prolongés de proche en proche dans les pointes où le cœur
            // disparaît (traits fins de la même couleur, jamais un aplat).
            const toCore = distanceToZero(notCore, w, h);
            const glyph = new Uint8Array(core);
            const reach = 1.5 * rim + 2;
            const tail = 4 * rim + 4;
            const front = [];
            let rimArea = 0;
            for (let i = 0; i < n; i++)
                if (barrier[i] && toCore[i] <= reach) {
                    glyph[i] = 1;
                    rimArea++;
                    front.push(i);
                }
            while (front.length > 0) {
                const i = front.pop();
                const x = i % w;
                for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
                    if (j < 0 || j >= n || glyph[j] || !barrier[j] || toCore[j] > tail || toOutside[j] > 1.3 * rim + 1)
                        continue;
                    glyph[j] = 1;
                    rimArea++;
                    front.push(j);
                }
            }
            if (area < MIN_CORE_RATIO * rimArea)
                continue;
            // Cœurs de la couleur du dehors : lettres creuses sur un aplat (noir sur gouttière noire), ou simples creux des lettres d'un texte
            // plein (ㅇ, O). Dans ce cas les « liserés » n'expliquent qu'une petite part des traits de leur couleur présents dans la boîte.
            if (outsideLike(px, glyph, barrier, g.color)) {
                let strokes = 0;
                let explained = 0;
                for (let y = Math.max(0, box.y); y < Math.min(h, box.y + box.height); y++)
                    for (let x = Math.max(0, box.x); x < Math.min(w, box.x + box.width); x++) {
                        const i = y * w + x;
                        if (!barrier[i] || toOutside[i] > 1.9 * rim + 1)
                            continue;
                        strokes++;
                        if (glyph[i])
                            explained++;
                    }
                if (explained < MIN_EXPLAINED * strokes)
                    continue;
            }
            const crumbs = dropCrumbs(glyph, core, w, h, box, imageSides);
            if (!crumbs)
                continue;
            ({ x0, y0, x1, y1 } = crumbs);
            const gx0 = x0, gy0 = y0, gx1 = x1 + 1, gy1 = y1 + 1;
            const iw = Math.min(gx1, box.x + box.width) - Math.max(gx0, box.x);
            const ih = Math.min(gy1, box.y + box.height) - Math.max(gy0, box.y);
            const inter = Math.max(0, iw) * Math.max(0, ih);
            const score = inter / ((gx1 - gx0) * (gy1 - gy0) + box.width * box.height - inter);
            if (score < MIN_SCORE)
                continue;
            // À recouvrement voisin, le liseré le plus contrasté avec son cœur et la plus grande surface de lettres l'emportent.
            const rank = score * Math.min(1, colorDistance(g.color, outline) / 120) * Math.min(1, (area + rimArea) / (0.15 * box.width * box.height));
            if (rank <= bestRank)
                continue;
            bestRank = rank;
            best = { glyph, core, fillColor: g.color, outlineColor: rimColor(px, glyph, core) ?? outline, outlineWidth: rim, score };
        }
    }
    return best;
}
/** Écart en deçà duquel un pixel est de l'encre d'un texte plein. */
const SOLID_TOL = 56;
/** Netteté minimale (0..1) du bord des lettres : une touche de peinture ou une ombre du dessin a un bord bien plus doux. */
const MIN_SHARPNESS = 0.32;
/** Part minimale des pixels d'une lettre dans la boîte annoncée (élargie de 15 %) : un morceau du dessin en sort. */
const MIN_INSIDE = 0.8;
/**
 * Texte plein (sans liseré) posé sur le dessin : composantes d'une même couleur, à bords nets, contenues dans la boîte, d'épaisseur de
 * trait plausible, et qui la remplissent ensemble. Undefined si rien n'y ressemble (texte en dégradé, boîte posée à côté). `colors` :
 * couleurs essayées (par défaut, les dominantes de la boîte).
 */
export function findSolidText(px, box, imageSides = CLOSED, others = [], colors = dominantColors(px, box)) {
    const { width: w, height: h } = px;
    const n = w * h;
    const slackX = 0.15 * box.width + 3;
    const slackY = 0.15 * box.height + 3;
    const inBox = (x, y) => x >= box.x - slackX && x < box.x + box.width + slackX && y >= box.y - slackY && y < box.y + box.height + slackY;
    const maxDepth = Math.max(4, 0.2 * Math.min(box.width, box.height));
    let best;
    let bestRank = 0;
    for (const color of colors) {
        const like = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            like[i] = colorDistance(at(px, i), color) <= SOLID_TOL ? 1 : 0;
        const seen = new Uint8Array(n);
        const glyph = new Uint8Array(n);
        let count = 0;
        let area = 0, sharpSum = 0, sharpN = 0;
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        let depth;
        for (let i = 0; i < n; i++) {
            if (!like[i] || seen[i])
                continue;
            const { pixels } = floodComponent(like, w, h, i, seen);
            if (pixels.length < 4)
                continue;
            let inside = 0, cx0 = w, cy0 = h, cx1 = -1, cy1 = -1, open = false;
            for (const p of pixels) {
                const x = p % w;
                const y = (p - x) / w;
                if (inBox(x, y))
                    inside++;
                if ((x === 0 && !imageSides.left) || (y === 0 && !imageSides.top) || (x === w - 1 && !imageSides.right) || (y === h - 1 && !imageSides.bottom))
                    open = true;
                if (x < cx0)
                    cx0 = x;
                if (x > cx1)
                    cx1 = x;
                if (y < cy0)
                    cy0 = y;
                if (y > cy1)
                    cy1 = y;
            }
            if (inOther((cx0 + cx1) / 2, (cy0 + cy1) / 2, box, others))
                continue;
            if (open || inside < MIN_INSIDE * pixels.length || pixels.length > 0.5 * box.width * box.height)
                continue;
            depth ??= distanceToZero(like, w, h);
            let deepest = 0;
            for (const p of pixels)
                if (depth[p] > deepest)
                    deepest = depth[p];
            if (deepest > maxDepth)
                continue;
            // Netteté : écart entre un pixel du bord et celui situé 3 px plus loin, vers l'extérieur.
            let local = 0, localN = 0;
            const stride = Math.max(1, Math.floor(pixels.length / 300));
            for (let k = 0; k < pixels.length; k += stride) {
                const p = pixels[k];
                const x = p % w;
                const y = (p - x) / w;
                for (const [dx, dy] of NEIGHBOURS) {
                    const nx = x + dx, ny = y + dy, fx = x + 3 * dx, fy = y + 3 * dy;
                    if (fx < 0 || fy < 0 || fx >= w || fy >= h || like[ny * w + nx] || like[fy * w + fx])
                        continue;
                    local += colorDistance(color, at(px, fy * w + fx));
                    localN++;
                }
            }
            if (localN > 0 && local < MIN_SHARPNESS * 0.75 * 255 * localN)
                continue;
            sharpSum += local;
            sharpN += localN;
            for (const p of pixels)
                glyph[p] = 1;
            area += pixels.length;
            count++;
            x0 = Math.min(x0, cx0);
            y0 = Math.min(y0, cy0);
            x1 = Math.max(x1, cx1);
            y1 = Math.max(y1, cy1);
        }
        if (area < 12 || sharpN === 0)
            continue;
        const sharp = sharpSum / sharpN / 255;
        if (sharp < MIN_SHARPNESS)
            continue;
        const iw = Math.min(x1 + 1, box.x + box.width) - Math.max(x0, box.x);
        const ih = Math.min(y1 + 1, box.y + box.height) - Math.max(y0, box.y);
        const inter = Math.max(0, iw) * Math.max(0, ih);
        const score = inter / ((x1 + 1 - x0) * (y1 + 1 - y0) + box.width * box.height - inter);
        if (score < MIN_SCORE)
            continue;
        // Boîte annoncée trop large : au-delà de la moitié, le recouvrement ne départage plus deux couleurs (le halo déborde des lettres).
        const rank = Math.min(1, 2 * score) * sharp * Math.min(1, area / (0.08 * box.width * box.height));
        if (rank <= bestRank)
            continue;
        bestRank = rank;
        best = { glyph, color, score, count };
    }
    if (!best)
        return undefined;
    const rim = findRim(px, best.glyph, best.color, Math.min(24, Math.max(4, 0.1 * Math.min(box.width, box.height))));
    return rim ? { ...best, ...rim } : best;
}
/** Liseré collé à des lettres pleines : écart toléré à sa couleur, part minimale de ses pixels juste au bord, puis à sa limite. */
const RIM_TOL = 34;
const RIM_NEAR = 0.8;
const RIM_FAR = 0.6;
/**
 * Liseré autour de lettres déjà trouvées : au ras du texte, presque tous les pixels ont une même couleur, qui cesse à quelques pixels de là.
 * Une couleur qui continue au-delà de `maxRim` est le fond, pas un liseré. Renvoie les lettres complétées de leur liseré.
 */
function findRim(px, glyph, fill, maxRim) {
    const { width: w, height: h } = px;
    const n = w * h;
    const notGlyph = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        notGlyph[i] = glyph[i] ? 0 : 1;
    const dist = distanceFrom(glyph, notGlyph, w, h);
    const limit = Math.ceil(maxRim) + 2;
    // Couches de 1 px autour des lettres ; la couleur du liseré se lit là où une couche est la plus uniforme (le bord même est anti-crénelé).
    const layers = Array.from({ length: limit + 1 }, () => []);
    for (let i = 0; i < n; i++) {
        const d = Math.round(dist[i]);
        if (d >= 2 && d <= limit)
            layers[d].push(i);
    }
    const share = (d, c) => {
        let like = 0;
        for (const i of layers[d])
            if (colorDistance(at(px, i), c) <= RIM_TOL)
                like++;
        return like / Math.max(1, layers[d].length);
    };
    let color;
    let width = 0;
    let best = RIM_NEAR;
    for (let d = 2; d <= Math.min(5, limit); d++) {
        if (layers[d].length < 30)
            return undefined;
        const c = { r: median(layers[d].map((i) => px.data[i * 4])), g: median(layers[d].map((i) => px.data[i * 4 + 1])), b: median(layers[d].map((i) => px.data[i * 4 + 2])) };
        const v = share(d, c);
        if (v < best || colorDistance(c, fill) < 90)
            continue;
        best = v;
        color = c;
        width = d;
    }
    if (!color)
        return undefined;
    while (width < limit && share(width + 1, color) >= RIM_FAR)
        width++;
    if (width >= limit)
        return undefined;
    const out = new Uint8Array(glyph);
    for (let i = 0; i < n; i++)
        if (notGlyph[i] && dist[i] <= width + 1.5 && (dist[i] <= 2.5 || colorDistance(at(px, i), color) <= OUTLINE_TOL))
            out[i] = 1;
    return { glyph: out, outlineColor: color, outlineWidth: width };
}
/**
 * Halo lumineux ou ombre autour des lettres `glyph` : couche après couche, la couleur MÉDIANE au ras du texte s'écarte de celle du dessin
 * plus lointain et rejoint peu à peu celui-ci. Autour d'un texte sans halo, la médiane des couches ne change pas.
 */
export function measureGlow(px, glyph, maxRadius) {
    const { width: w, height: h } = px;
    const n = w * h;
    const notGlyph = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        notGlyph[i] = glyph[i] ? 0 : 1;
    const dist = distanceFrom(glyph, notGlyph, w, h);
    const R = Math.max(6, Math.round(maxRadius));
    const far = Math.ceil(1.5 * R);
    // Histogrammes par couche (1..R) puis une couche lointaine (R+1).
    const hist = new Uint32Array((R + 2) * 3 * 256);
    const count = new Uint32Array(R + 2);
    for (let i = 0; i < n; i++) {
        const d = Math.ceil(dist[i]);
        if (d < 1 || d > far)
            continue;
        const layer = Math.min(d, R + 1);
        count[layer] = count[layer] + 1;
        for (let c = 0; c < 3; c++) {
            const o = (layer * 3 + c) * 256 + px.data[i * 4 + c];
            hist[o] = hist[o] + 1;
        }
    }
    const quantile = (layer, c, q) => {
        const goal = q * count[layer];
        let acc = 0;
        for (let v = 0; v < 256; v++) {
            acc += hist[(layer * 3 + c) * 256 + v];
            if (acc >= goal && acc > 0)
                return v;
        }
        return 255;
    };
    if (count[R + 1] < 30)
        return { radius: 0 };
    const ref = [0, 1, 2].map((c) => quantile(R + 1, c, 0.5));
    const gap = (layer) => Math.max(...[0, 1, 2].map((c) => Math.abs(quantile(layer, c, 0.5) - ref[c])));
    // Un vrai halo est net au ras des lettres et presque uniforme tout autour ; un hasard du dessin ne l'est pas.
    const near = gap(4);
    const width = Math.max(...[0, 1, 2].map((c) => quantile(4, c, 0.75) - quantile(4, c, 0.25)));
    if (near < 14 || width > 0.7 * near + 8)
        return { radius: 0 };
    let radius = 4;
    while (radius < R && gap(radius + 1) >= 4 && gap(radius + 1) <= gap(radius) + 3)
        radius++;
    // Un halo s'éteint avant la limite ; un écart qui dure est une différence de décor (gouttière d'un côté, dessin de l'autre).
    if (radius >= R && gap(R) > 0.25 * near)
        return { radius: 0 };
    // Et il faiblit en s'éloignant : une couleur constante qui cesse d'un coup est le fond d'un cadre (écran, étiquette), à ne pas effacer.
    if (radius >= 8 && gap(Math.round(0.7 * radius)) >= 0.9 * near)
        return { radius: 0 };
    return { radius, color: { r: quantile(3, 0, 0.5), g: quantile(3, 1, 0.5), b: quantile(3, 2, 0.5) } };
}
/** Distance (px) de chaque pixel hors de `seed` au pixel de `seed` le plus proche, sans l'effet du bord de la fenêtre. */
function distanceFrom(seed, notSeed, w, h) {
    const pad = 48;
    const pw = w + 2 * pad;
    const big = new Uint8Array(pw * (h + 2 * pad)).fill(1);
    for (let y = 0; y < h; y++)
        big.set(notSeed.subarray(y * w, (y + 1) * w), (y + pad) * pw + pad);
    const d = distanceToZero(big, pw, h + 2 * pad);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            out[y * w + x] = seed[y * w + x] ? 0 : d[(y + pad) * pw + x + pad];
    return out;
}
//# sourceMappingURL=drawn-text.js.map