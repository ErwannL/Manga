// Affinage du masque des glyphes d'une bulle, sur les pixels de la fenêtre d'analyse :
//  - séparation trait de contour / texte : le contour est la composante d'encre qui entoure la zone de texte (trait fermé) ; les autres
//    composantes d'encre proches du texte (ponctuation `。`, `›`, points) sont du texte, même au bord d'un fond translucide ; un glyphe
//    collé au contour est séparé de celui-ci par la distance à l'extérieur de la bulle (le trait a une épaisseur, le glyphe dépasse) ;
//  - zone où l'on peut peindre (`reach`) : tout ce qui est enfermé par le contour, hors contour (bande translucide comprise) ;
//  - halo : pixels écartés du fond LOCAL (fermeture/ouverture en niveaux de gris : suit un fond translucide où le dessin transparaît) le
//    long de la droite encre → fond, décroissants en s'éloignant des glyphes, jusqu'à 5 px.
import { dilate3, dilateDisk, distanceToZero, erodeDisk, floodComponent, floodOutside } from './pixelops.js';
const lumOf = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
/** Extrémum glissant carré de rayon `r`, séparable (max ou min). */
export function grayMorph(src, w, h, r, kind) {
    // Le minimum est le maximum de l'opposé : une seule boucle à tenir rapide.
    const sign = kind === 'max' ? 1 : -1;
    const k = 2 * r + 1;
    const len = Math.max(w, h);
    const padLen = len + 2 * r + k;
    const buf = new Float32Array(padLen);
    const fwd = new Float32Array(padLen);
    const bwd = new Float32Array(padLen);
    // Fenêtre glissante de van Herk / Gil-Werman : O(1) par pixel, indépendant du rayon. Lit et écrit `count` valeurs espacées de `stride`.
    const line = (from, to, base, stride, count, inSign, outSign) => {
        const total = Math.ceil((count + 2 * r) / k) * k;
        buf.fill(-1e9, 0, total);
        for (let i = 0, p = base; i < count; i++, p += stride)
            buf[i + r] = inSign * from[p];
        for (let start = 0; start < total; start += k) {
            const last = start + k - 1;
            let m = buf[start];
            fwd[start] = m;
            for (let i = start + 1; i <= last; i++) {
                const v = buf[i];
                if (v > m)
                    m = v;
                fwd[i] = m;
            }
            m = buf[last];
            bwd[last] = m;
            for (let i = last - 1; i >= start; i--) {
                const v = buf[i];
                if (v > m)
                    m = v;
                bwd[i] = m;
            }
        }
        // Fenêtre [i, i + 2r] dans le tampon décalé de r.
        for (let i = 0, p = base; i < count; i++, p += stride) {
            const a = bwd[i];
            const b = fwd[i + 2 * r];
            to[p] = outSign * (a > b ? a : b);
        }
    };
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
        line(src, out, y * w, 1, w, sign, 1);
    for (let x = 0; x < w; x++)
        line(out, out, x, w, h, 1, sign);
    return out;
}
/** Distance maximale (px) du halo aux glyphes. */
const HALO_STEPS = 7;
export function refineGlyphs(input) {
    const { pixels: px, interior, glyph: g0, fill, seed } = input;
    const w = px.width;
    const h = px.height;
    const n = w * h;
    const base = { glyph: g0, halo: new Uint8Array(n), reach: interior, outlined: false };
    const Y = new Float32Array(n);
    for (let i = 0; i < n; i++)
        Y[i] = 0.299 * (px.data[i * 4] ?? 0) + 0.587 * (px.data[i * 4 + 1] ?? 0) + 0.114 * (px.data[i * 4 + 2] ?? 0);
    const fillY = lumOf(fill);
    let sum = 0;
    let cnt = 0;
    let ix0 = w;
    let iy0 = h;
    let ix1 = -1;
    let iy1 = -1;
    for (let i = 0; i < n; i++)
        if (g0[i]) {
            sum += Y[i] - fillY;
            cnt++;
            const x = i % w;
            const y = (i - x) / w;
            if (x < ix0)
                ix0 = x;
            if (x > ix1)
                ix1 = x;
            if (y < iy0)
                iy0 = y;
            if (y > iy1)
                iy1 = y;
        }
    if (cnt < 6)
        return base;
    const s = sum < 0 ? 1 : -1; // 1 : encre plus sombre que le fond
    const depthsAll = [];
    for (let i = 0; i < n; i++)
        if (g0[i])
            depthsAll.push(s * (fillY - Y[i]));
    depthsAll.sort((a, b) => a - b);
    const C = Math.max(1, depthsAll[Math.floor(0.9 * (depthsAll.length - 1))]);
    if (C < 40)
        return base;
    // Encre « franche » : au moins la moitié du chemin fond -> encre.
    const inkish = new Uint8Array(n);
    for (let i = 0; i < n; i++)
        if ((s * (fillY - Y[i])) / C >= 0.5)
            inkish[i] = 1;
    const joined = dilate3(inkish, w, h, 1);
    const seen = new Uint8Array(n);
    const blob = new Uint8Array(n);
    const comps = [];
    let blobCount = 0;
    for (let i = 0; i < n; i++) {
        if (!joined[i] || seen[i])
            continue;
        const fc = floodComponent(joined, w, h, i, seen);
        const px2 = [];
        let x0 = w, y0 = h, x1 = -1, y1 = -1, sx = 0, sy = 0;
        for (const p of fc.pixels) {
            if (!inkish[p])
                continue;
            px2.push(p);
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
            sx += x;
            sy += y;
        }
        if (px2.length === 0)
            continue;
        const encircles = x0 < seed.x && y0 < seed.y && x1 >= seed.x + seed.width && y1 >= seed.y + seed.height;
        if (encircles) {
            for (const p of px2)
                blob[p] = 1;
            blobCount += px2.length;
        }
        else
            comps.push({ pixels: px2, x0, y0, x1, y1, cx: sx / px2.length, cy: sy / px2.length });
    }
    // Voisinage du texte : boîte des glyphes de l'intérieur, élargie d'environ une hauteur de caractère.
    const inkW = ix1 - ix0 + 1;
    const inkH = iy1 - iy0 + 1;
    const m = Math.min(36, Math.max(10, Math.round(0.9 * Math.min(inkW, inkH))));
    const tn = { x0: ix0 - m, y0: iy0 - m, x1: ix1 + m, y1: iy1 + m };
    const inTn = (x, y) => x >= tn.x0 && x <= tn.x1 && y >= tn.y0 && y <= tn.y1;
    // Extérieur de la bulle : diffusion depuis le bord de la fenêtre, arrêtée par le contour (épaissi d'1 px : ferme les brèches du JPEG).
    let outlined = false;
    let reach = interior;
    let touch;
    let enclosed;
    let edgeBand;
    let enear;
    if (blobCount > 0) {
        const blobDil = dilate3(blob, w, h, 1);
        const exterior = floodOutside(blobDil, w, h);
        const E = new Uint8Array(n);
        let eCount = 0;
        let iCount = 0;
        let both = 0;
        for (let i = 0; i < n; i++) {
            if (!blobDil[i] && !exterior[i]) {
                E[i] = 1;
                eCount++;
            }
            if (interior[i]) {
                iCount++;
                if (E[i])
                    both++;
            }
        }
        if (iCount > 0 && both >= 0.9 * iCount && eCount <= 1.6 * iCount + 50) {
            outlined = true;
            enclosed = E;
            edgeBand = dilate3(blob, w, h, 3);
            // L'enclos ne s'étend qu'à ~20 px de l'intérieur strict (bande translucide) : des poches du dessin, fermées par des traits qui
            // touchent le contour, ne sont pas la bulle.
            const near = dilateDisk(interior, w, h, 20);
            const Enear = new Uint8Array(n);
            // Seules comptent les composantes de l'enclos qui contiennent l'intérieur : les poches du dessin voisines en sont séparées par le trait.
            const comp = new Uint8Array(n);
            const seenE = new Uint8Array(n);
            const En = new Uint8Array(n);
            for (let i = 0; i < n; i++)
                En[i] = E[i] && near[i] ? 1 : 0;
            for (let i = 0; i < n; i++) {
                if (!En[i] || seenE[i])
                    continue;
                const fc = floodComponent(En, w, h, i, seenE);
                if (fc.pixels.some((p) => interior[p]))
                    for (const p of fc.pixels)
                        comp[p] = 1;
            }
            for (let i = 0; i < n; i++)
                Enear[i] = comp[i];
            reach = new Uint8Array(n);
            enear = Enear;
            for (let i = 0; i < n; i++)
                reach[i] = Enear[i] || interior[i] ? 1 : 0;
            let extCount = 0;
            for (let i = 0; i < n; i++)
                extCount += exterior[i];
            // Séparation des glyphes collés au contour : seulement si l'extérieur de la bulle est connu (sinon l'épaisseur du trait ne peut
            // pas être mesurée : bulle sur fond sombre qui touche le bord de la fenêtre, contour en pointes).
            if (extCount >= 0.05 * n) {
                // Épaisseur du trait : médiane des crêtes de la transformée en distance du contour.
                const dtb = distanceToZero(blob, w, h);
                const ridge = [];
                for (let y = 1; y < h - 1; y++)
                    for (let x = 1; x < w - 1; x++) {
                        const i = y * w + x;
                        const v = dtb[i];
                        if (!blob[i] || v < 1)
                            continue;
                        let isMax = true;
                        for (let dy = -1; dy <= 1 && isMax; dy++)
                            for (let dx = -1; dx <= 1; dx++)
                                if (dtb[i + dy * w + dx] > v) {
                                    isMax = false;
                                    break;
                                }
                        if (isMax)
                            ridge.push(v);
                    }
                ridge.sort((a, b) => a - b);
                const rm = ridge.length > 0 ? ridge[Math.floor(ridge.length / 2)] : 1.5;
                const thickness = Math.max(1, 2 * rm - 1);
                const limit = 1.6 * thickness + 2.5;
                const notExt = new Uint8Array(n);
                for (let i = 0; i < n; i++)
                    notExt[i] = exterior[i] ? 0 : 1;
                const dEx = distanceToZero(notExt, w, h);
                // Poches de la zone enfermée (fermeture par un disque) : un glyphe collé au contour y creuse une baie ; le dessin hors de la
                // bulle, lui, reste ouvert vers l'extérieur et n'est pas rempli.
                const closed = erodeDisk(dilateDisk(Enear, w, h, 7), w, h, 7);
                touch = new Uint8Array(n);
                for (let i = 0; i < n; i++) {
                    if (!blob[i] || !closed[i] || dEx[i] <= limit)
                        continue;
                    const x = i % w;
                    if (inTn(x, (i - x) / w))
                        touch[i] = 1;
                }
                for (let i = 0; i < n; i++)
                    if (touch[i])
                        reach[i] = 1;
            }
        }
    }
    // Glyphes : intérieur strict + composantes d'encre proches du texte, enfermées par le contour + parties collées au contour.
    const core = new Uint8Array(g0);
    const accepted = new Uint8Array(n);
    for (const c of comps) {
        if (!inTn(c.cx, c.cy) || c.pixels.length > 0.35 * n)
            continue;
        if (c.x0 <= 0 || c.y0 <= 0 || c.x1 >= w - 1 || c.y1 >= h - 1)
            continue;
        const at = Math.round(c.cy) * w + Math.round(c.cx);
        const inside = outlined ? (enclosed[at] || reach[at] || interior[at]) : interior[at];
        if (!inside && !c.pixels.some((p) => reach[p]))
            continue;
        for (const p of c.pixels)
            if (reach[p] || interior[p]) {
                core[p] = 1;
                accepted[p] = 1;
            }
    }
    if (touch) {
        // Parties collées au contour : on ne garde que celles qui touchent le texte déjà trouvé (une pointe ou un renflement du trait
        // n'est pas du texte).
        const near = dilateDisk(core, w, h, 8);
        const done = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
            if (!touch[i] || done[i])
                continue;
            const fc = floodComponent(touch, w, h, i, done);
            let adj = false;
            for (const p of fc.pixels)
                if (near[p])
                    adj = true;
            if (adj)
                for (const p of fc.pixels)
                    core[p] = 1;
            else
                for (const p of fc.pixels) {
                    touch[p] = 0;
                    reach[p] = interior[p] || (enclosed?.[p] ?? 0) ? 1 : 0;
                }
        }
    }
    // Zone peignable finale : l'intérieur strict, les parties collées au contour, et la bande enfermée seulement autour des composantes
    // de texte retenues (ponctuation au bord d'un fond translucide) : un contour en pointes n'est pas rogné.
    if (enear) {
        const aroundText = dilateDisk(accepted, w, h, 6);
        const finalReach = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            finalReach[i] = interior[i] || (enear[i] && aroundText[i]) || (touch?.[i] ?? 0) ? 1 : 0;
        reach = finalReach;
    }
    // Halo : écart au fond local (fermeture pour une encre sombre, ouverture pour une encre claire) le long de la droite encre -> fond.
    const r = 10;
    // Calculé seulement autour des glyphes : le halo ne s'en éloigne que de `HALO_STEPS` px, et le fond local ne dépend que des 2 r px voisins.
    let hx0 = w, hy0 = h, hx1 = -1, hy1 = -1;
    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
            if (!core[i])
                continue;
            if (x < hx0)
                hx0 = x;
            if (x > hx1)
                hx1 = x;
            if (y < hy0)
                hy0 = y;
            hy1 = y;
        }
    const pad = HALO_STEPS + 2 * r;
    hx0 = Math.max(0, hx0 - pad);
    hy0 = Math.max(0, hy0 - pad);
    const bw = Math.min(w, hx1 + pad + 1) - hx0;
    const bh = Math.min(h, hy1 + pad + 1) - hy0;
    const near = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++)
        near.set(Y.subarray((y + hy0) * w + hx0, (y + hy0) * w + hx0 + bw), y * bw);
    const [open, close] = s === 1 ? ['max', 'min'] : ['min', 'max'];
    const B = grayMorph(grayMorph(near, bw, bh, r, open), bw, bh, r, close);
    const tOf = (x, y) => (s * (B[(y - hy0) * bw + x - hx0] - Y[y * w + x])) / C;
    const thr = Math.max(0.012, 3 / C);
    const halo = new Uint8Array(n);
    const val = new Float32Array(n);
    // Ni graine ni halo à moins de 3 px du contour : on ne rogne pas son anti-crénelage (pointes d'une bulle criée, trait fin).
    const guard = edgeBand ?? new Uint8Array(n);
    for (let i = 0; i < n; i++)
        if (core[i] && !guard[i])
            val[i] = 1;
    let front = [];
    for (let i = 0; i < n; i++)
        if (core[i] && !guard[i])
            front.push(i);
    for (let step = 0; step < HALO_STEPS && front.length > 0; step++) {
        const next = [];
        for (const i of front) {
            const x = i % w;
            const y = (i - x) / w;
            for (let dy = -1; dy <= 1; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= h)
                    continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= w)
                        continue;
                    const j = yy * w + xx;
                    if (core[j] || halo[j] || guard[j] || !reach[j])
                        continue;
                    const t = tOf(xx, yy);
                    if (t < thr || t > val[i] + 0.04)
                        continue;
                    halo[j] = 1;
                    val[j] = t;
                    next.push(j);
                }
            }
        }
        front = next;
    }
    return { glyph: core, halo, reach, outlined };
}
//# sourceMappingURL=glyph-refine.js.map