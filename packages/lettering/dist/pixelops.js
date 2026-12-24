/** Distance euclidienne de chaque pixel à 1 au pixel à 0 le plus proche (0 sur les pixels à 0). Le bord de la fenêtre compte comme un 0. */
export function distanceToZero(inside, w, h) {
    const out = new Float32Array(w * h);
    // 1. Distance au 0 le plus proche dans la même colonne (bords compris) : deux balayages, ligne par ligne.
    const col = new Int32Array(w * h);
    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++)
            if (inside[i])
                col[i] = y === 0 ? 1 : col[i - w] + 1;
    for (let y = h - 1; y >= 0; y--)
        for (let x = 0, i = y * w; x < w; x++, i++) {
            const below = y === h - 1 ? 1 : col[i + w] + 1;
            if (below < col[i])
                col[i] = below;
        }
    // 2. Par ligne, enveloppe inférieure des paraboles de ces distances (Meijster et al.), en entiers ; colonnes 0 et w + 1 : bords.
    const len = w + 2;
    const g = new Int32Array(len);
    const site = new Int32Array(len);
    const from = new Int32Array(len);
    for (let y = 0; y < h; y++) {
        const base = y * w - 1;
        for (let x = 1; x <= w; x++) {
            const d = col[base + x];
            g[x] = d * d;
        }
        let q = 0;
        site[0] = 0;
        from[0] = 0;
        for (let u = 1; u < len; u++) {
            const gu = g[u];
            while (q >= 0) {
                const t = from[q];
                const a = t - site[q];
                const b = t - u;
                if (a * a + g[site[q]] <= b * b + gu)
                    break;
                q--;
            }
            if (q < 0) {
                q = 0;
                site[0] = u;
                from[0] = 0;
                continue;
            }
            const i = site[q];
            const start = 1 + Math.floor((u * u - i * i + gu - g[i]) / (2 * (u - i)));
            if (start < len) {
                q++;
                site[q] = u;
                from[q] = start;
            }
        }
        for (let u = len - 1; u >= 1; u--) {
            if (u <= w) {
                const a = u - site[q];
                out[base + u] = Math.sqrt(a * a + g[site[q]]);
            }
            if (u === from[q])
                q--;
        }
    }
    return out;
}
/** Plus grand carré entier de distance qui reste à au plus `r` (même arrondi que `distanceToZero`). */
function squaredReach(r) {
    let m = Math.floor(r * r) + 1;
    while (m > 0 && Math.fround(Math.sqrt(m)) > r)
        m--;
    return m;
}
/** Pixels dont le carré de la distance à un pixel de `seed` est au plus `limit` : quatre balayages, coût indépendant du rayon. */
function spreadDisk(seed, w, h, limit) {
    // Très petits disques : exactement le carré 3x3 (jusqu'à √3) ou 5x5 (jusqu'à √8).
    if (limit === 2 || limit === 3)
        return dilateBox(seed, w, h, 1);
    if (limit === 8)
        return dilateBox(seed, w, h, 2);
    const r = Math.floor(Math.sqrt(limit));
    const reach = Int32Array.from({ length: r + 1 }, (_, g) => Math.floor(Math.sqrt(limit - g * g)));
    // Distance au pixel de `seed` le plus proche dans la colonne, plafonnée à r + 1.
    const col = new Uint16Array(w * h);
    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++)
            if (!seed[i])
                col[i] = y === 0 ? r + 1 : Math.min(r + 1, col[i - w] + 1);
    for (let i = w * (h - 1) - 1; i >= 0; i--) {
        const below = col[i + w] + 1;
        if (below < col[i])
            col[i] = below;
    }
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        const base = y * w;
        let until = -1;
        for (let x = 0; x < w; x++) {
            const g = col[base + x];
            if (g <= r)
                until = Math.max(until, x + reach[g]);
            if (x <= until)
                out[base + x] = 1;
        }
        let since = w;
        for (let x = w - 1; x >= 0; x--) {
            const g = col[base + x];
            if (g <= r)
                since = Math.min(since, x - reach[g]);
            if (x >= since)
                out[base + x] = 1;
        }
    }
    return out;
}
/** Pixels à au plus `r` px d'un pixel de `seed` (disque). */
export function dilateDisk(seed, w, h, r) {
    return r <= 0 ? new Uint8Array(seed) : spreadDisk(seed, w, h, squaredReach(r));
}
/**
 * Érosion par un disque : pixels à au moins `r` px de tout pixel absent de `mask`. Le bord de la fenêtre compte comme absent, sauf si
 * `edgeIsInside` (le fond se prolonge au-delà de la fenêtre : un fond qui touche le bord doit continuer à le toucher).
 */
export function erodeDisk(mask, w, h, r, edgeIsInside = false) {
    const limit = squaredReach(r);
    const absent = new Uint8Array(w * h);
    for (let i = 0; i < absent.length; i++)
        absent[i] = mask[i] ? 0 : 1;
    const out = limit > 0 ? spreadDisk(absent, w, h, limit) : absent;
    const band = edgeIsInside ? 0 : Math.floor(Math.sqrt(limit));
    for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++)
            out[i] = out[i] || x < band || y < band || x >= w - band || y >= h - band ? 0 : 1;
    return out;
}
/** Dilatation par un carré de côté 2r+1 (= r dilatations 3x3) : deux passes à une dimension, coût indépendant de `r`. */
function dilateBox(seed, w, h, r) {
    if (r <= 0)
        return new Uint8Array(seed);
    const row = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        // `until` : dernière colonne couverte par un pixel déjà vu ; `next` : colonnes couvertes par un pixel à venir.
        let until = -1;
        const base = y * w;
        for (let x = 0; x < Math.min(r, w); x++)
            if (seed[base + x])
                until = x + r;
        for (let x = 0; x < w; x++) {
            if (x + r < w && seed[base + x + r])
                until = x + 2 * r;
            if (x <= until)
                row[base + x] = 1;
        }
    }
    const out = new Uint8Array(w * h);
    const until = new Int32Array(w).fill(-1);
    for (let y = 0; y < Math.min(r, h); y++)
        for (let x = 0; x < w; x++)
            if (row[y * w + x])
                until[x] = y + r;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            if (y + r < h && row[(y + r) * w + x])
                until[x] = y + 2 * r;
            if (y <= until[x])
                out[y * w + x] = 1;
        }
    return out;
}
/** Dilatation 3x3 (8 voisins) répétée `times` fois, éventuellement bornée à `within`. */
export function dilate3(seed, w, h, times = 1, within) {
    if (!within)
        return dilateBox(seed, w, h, times);
    const out = new Uint8Array(seed.length);
    for (let i = 0; i < out.length; i++)
        if (seed[i])
            out[i] = 1;
    // Premier tour : pixels permis voisins de la graine ; ensuite, seuls les voisins des pixels qui viennent d'être ajoutés comptent.
    const touches = (i) => {
        const x = i % w;
        const x0 = x > 0 ? -1 : 0;
        const x1 = x < w - 1 ? 1 : 0;
        for (let row = i - w; row <= i + w; row += w) {
            if (row < 0 || row >= seed.length)
                continue;
            for (let dx = x0; dx <= x1; dx++)
                if (seed[row + dx])
                    return true;
        }
        return false;
    };
    let added = [];
    if (times > 0)
        for (let i = 0; i < out.length; i++)
            if (!out[i] && within[i] && touches(i))
                added.push(i);
    for (const i of added)
        out[i] = 1;
    for (let t = 1; t < times && added.length > 0; t++) {
        const next = [];
        for (const i of added) {
            const x = i % w;
            const x0 = x > 0 ? -1 : 0;
            const x1 = x < w - 1 ? 1 : 0;
            for (let row = i - w; row <= i + w; row += w) {
                if (row < 0 || row >= out.length)
                    continue;
                for (let j = row + x0; j <= row + x1; j++)
                    if (!out[j] && within[j]) {
                        out[j] = 1;
                        next.push(j);
                    }
            }
        }
        added = next;
    }
    return out;
}
/** Érosion 3x3 répétée (le bord de la fenêtre compte comme absent). */
export function erode3(mask, w, h, times = 1) {
    let cur = mask;
    for (let t = 0; t < times; t++) {
        const next = new Uint8Array(w * h);
        for (let y = 1; y < h - 1; y++)
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                if (!cur[i])
                    continue;
                let all = 1;
                for (let dy = -1; dy <= 1 && all; dy++)
                    for (let dx = -1; dx <= 1; dx++)
                        if (!cur[i + dy * w + dx]) {
                            all = 0;
                            break;
                        }
                next[i] = all;
            }
        cur = next;
    }
    return cur === mask ? new Uint8Array(mask) : cur;
}
/** Piles de travail des remplissages, gardées d'un appel à l'autre : une analyse en fait des centaines. */
let stackBuffer = new Int32Array(0);
let pixelBuffer = new Int32Array(0);
function reserveBuffers(n) {
    if (stackBuffer.length >= n)
        return;
    stackBuffer = new Int32Array(n);
    pixelBuffer = new Int32Array(n);
}
/** Composante connexe (4 voisins) de `mask` contenant `start`, marquée dans `seen`. */
export function floodComponent(mask, w, h, start, seen) {
    reserveBuffers(w * h);
    const stack = stackBuffer;
    const pixels = pixelBuffer;
    let top = 0;
    let count = 0;
    stack[top++] = start;
    seen[start] = 1;
    let touchesBorder = false;
    while (top > 0) {
        const i = stack[--top];
        pixels[count++] = i;
        const y = Math.floor(i / w);
        const x = i - y * w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1)
            touchesBorder = true;
        if (x > 0 && mask[i - 1] && !seen[i - 1]) {
            seen[i - 1] = 1;
            stack[top++] = i - 1;
        }
        if (x < w - 1 && mask[i + 1] && !seen[i + 1]) {
            seen[i + 1] = 1;
            stack[top++] = i + 1;
        }
        if (y > 0 && mask[i - w] && !seen[i - w]) {
            seen[i - w] = 1;
            stack[top++] = i - w;
        }
        if (y < h - 1 && mask[i + w] && !seen[i + w]) {
            seen[i + w] = 1;
            stack[top++] = i + w;
        }
    }
    return { pixels: pixels.slice(0, count), touchesBorder };
}
/** Pixels atteignables (4 voisins) depuis le bord de la fenêtre sans traverser `mask`. */
export function floodOutside(mask, w, h) {
    reserveBuffers(w * h);
    const stack = stackBuffer;
    const outside = new Uint8Array(w * h);
    let top = 0;
    const push = (i) => {
        if (mask[i] || outside[i])
            return;
        outside[i] = 1;
        stack[top++] = i;
    };
    for (let x = 0; x < w; x++) {
        push(x);
        push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
        push(y * w);
        push(y * w + w - 1);
    }
    while (top > 0) {
        const i = stack[--top];
        const y = Math.floor(i / w);
        const x = i - y * w;
        if (x > 0 && !mask[i - 1] && !outside[i - 1]) {
            outside[i - 1] = 1;
            stack[top++] = i - 1;
        }
        if (x < w - 1 && !mask[i + 1] && !outside[i + 1]) {
            outside[i + 1] = 1;
            stack[top++] = i + 1;
        }
        if (y > 0 && !mask[i - w] && !outside[i - w]) {
            outside[i - w] = 1;
            stack[top++] = i - w;
        }
        if (y < h - 1 && !mask[i + w] && !outside[i + w]) {
            outside[i + w] = 1;
            stack[top++] = i + w;
        }
    }
    return outside;
}
/** Remplit les trous : pixels non atteignables depuis le bord de la fenêtre sans traverser `mask`. */
export function fillHoles(mask, w, h) {
    const out = floodOutside(mask, w, h);
    for (let i = 0; i < out.length; i++)
        out[i] = out[i] ? 0 : 1;
    return out;
}
/** Couleur dominante (mode, seaux de 8 niveaux par canal, moyenne du seau gagnant) des pixels de `data` pour lesquels `use(i)` est vrai. */
export function modeColor(data, count, use) {
    // Par seau : effectif puis sommes des canaux. `order` : seaux dans l'ordre d'apparition (à effectif égal, le premier vu l'emporte).
    const buckets = new Uint32Array(4 << 15);
    const order = [];
    for (let i = 0; i < count; i++) {
        if (!use(i))
            continue;
        const o = i * 4;
        if ((data[o + 3] ?? 255) < 128)
            continue;
        const r = data[o] ?? 0;
        const g = data[o + 1] ?? 0;
        const b = data[o + 2] ?? 0;
        const k = (((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)) * 4;
        if (buckets[k] === 0)
            order.push(k);
        buckets[k]++;
        buckets[k + 1] += r;
        buckets[k + 2] += g;
        buckets[k + 3] += b;
    }
    let best = -1;
    for (const k of order)
        if (best < 0 || buckets[k] > buckets[best])
            best = k;
    if (best < 0)
        return undefined;
    const n = buckets[best];
    return { r: Math.round(buckets[best + 1] / n), g: Math.round(buckets[best + 2] / n), b: Math.round(buckets[best + 3] / n) };
}
/**
 * Reconstruit les pixels `unknown` à partir des pixels `known` voisins : propagation couche par couche (moyenne des voisins déjà
 * connus), puis relaxation harmonique (Gauss-Seidel) qui prolonge sans coupure un aplat, un dégradé linéaire ou une teinte douce.
 * `rgb` : 3 canaux flottants par pixel, modifiés sur les pixels inconnus. Les pixels ni connus ni inconnus sont ignorés.
 */
export function inpaintHarmonic(rgb, w, h, unknown, known, iterations = 120) {
    const have = new Uint8Array(w * h);
    for (let i = 0; i < have.length; i++)
        have[i] = known[i] && !unknown[i] ? 1 : 0;
    let frontier = [];
    const todo = new Uint8Array(w * h);
    for (let i = 0; i < todo.length; i++)
        if (unknown[i])
            todo[i] = 1;
    const order = [];
    // Couches successives depuis les pixels connus.
    const neighbours = (i, fn) => {
        const x = i % w;
        const y = (i - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h)
                continue;
            for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx;
                if ((dx === 0 && dy === 0) || xx < 0 || xx >= w)
                    continue;
                fn(yy * w + xx);
            }
        }
    };
    for (let i = 0; i < have.length; i++)
        if (todo[i]) {
            let adj = false;
            neighbours(i, (j) => { if (have[j])
                adj = true; });
            if (adj)
                frontier.push(i);
        }
    const assigned = new Uint8Array(have);
    const queued = new Uint8Array(w * h);
    for (const i of frontier)
        queued[i] = 1;
    while (frontier.length > 0) {
        const next = [];
        const layer = [];
        for (const i of frontier) {
            if (assigned[i])
                continue;
            let r = 0;
            let g = 0;
            let b = 0;
            let n = 0;
            neighbours(i, (j) => {
                if (assigned[j]) {
                    r += rgb[j * 3];
                    g += rgb[j * 3 + 1];
                    b += rgb[j * 3 + 2];
                    n++;
                }
            });
            if (n === 0)
                continue;
            rgb[i * 3] = r / n;
            rgb[i * 3 + 1] = g / n;
            rgb[i * 3 + 2] = b / n;
            layer.push(i);
        }
        for (const i of layer) {
            assigned[i] = 1;
            order.push(i);
            neighbours(i, (j) => { if (todo[j] && !assigned[j] && !queued[j]) {
                queued[j] = 1;
                next.push(j);
            } });
        }
        frontier = next;
    }
    // Relaxation harmonique (4 voisins) sur les pixels reconstruits. Voisins pré-calculés (tableaux typés) : boucle chaude sans fermeture.
    const m = order.length;
    const idx = Int32Array.from(order);
    const nb = new Int32Array(m * 4);
    const cnt = new Uint8Array(m);
    for (let k = 0; k < m; k++) {
        const i = idx[k];
        const x = i % w;
        const y = (i - x) / w;
        let c = 0;
        if (x > 0 && assigned[i - 1])
            nb[k * 4 + c++] = i - 1;
        if (x < w - 1 && assigned[i + 1])
            nb[k * 4 + c++] = i + 1;
        if (y > 0 && assigned[i - w])
            nb[k * 4 + c++] = i - w;
        if (y < h - 1 && assigned[i + w])
            nb[k * 4 + c++] = i + w;
        cnt[k] = c;
    }
    for (let it = 0; it < iterations; it++) {
        for (let k = 0; k < m; k++) {
            const c = cnt[k];
            if (c === 0)
                continue;
            let r = 0;
            let g = 0;
            let b = 0;
            for (let q = 0; q < c; q++) {
                const j = nb[k * 4 + q] * 3;
                r += rgb[j];
                g += rgb[j + 1];
                b += rgb[j + 2];
            }
            const i3 = idx[k] * 3;
            rgb[i3] = r / c;
            rgb[i3 + 1] = g / c;
            rgb[i3 + 2] = b / c;
        }
    }
}
/** Convertit des pixels RGBA en canaux flottants (3 par pixel). */
export function toFloatRgb(data, count) {
    const out = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        out[i * 3] = data[i * 4] ?? 0;
        out[i * 3 + 1] = data[i * 4 + 1] ?? 0;
        out[i * 3 + 2] = data[i * 4 + 2] ?? 0;
    }
    return out;
}
/** Flou de boîte 3x3 d'un masque binaire en alpha 0..1. */
export function softMask(mask, w, h) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            let s = 0;
            let n = 0;
            for (let dy = -1; dy <= 1; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= h)
                    continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= w)
                        continue;
                    s += mask[yy * w + xx];
                    n++;
                }
            }
            out[y * w + x] = n === 0 ? 0 : s / n;
        }
    return out;
}
/** Distance (RGB) en deçà de laquelle deux couleurs de fond sont une seule teinte (dégradé, grain, compression). */
const CLUSTER_MERGE_DIST = 42;
/** Part minimale des pixels connus pour qu'une teinte compte comme un fond à part (bande translucide, ombre). */
const CLUSTER_MIN_SHARE = 0.06;
/**
 * Comme `inpaintHarmonic`, mais par teinte de fond : quand les pixels connus se répartissent en plusieurs teintes franches (bulle
 * translucide dont une bande colorée du décor traverse le blanc), chaque pixel inconnu est rempli à partir des seuls pixels connus de
 * la teinte la plus proche (propagation du plus proche voisin connu), jamais d'un mélange des deux (gris délavé). Une seule teinte :
 * simple `inpaintHarmonic`. `rgb` est modifié sur les pixels inconnus.
 */
export function inpaintByCluster(rgb, w, h, unknown, known, iterations = 120, ref = rgb) {
    const n = w * h;
    // `ref` : couleurs servant à classer les pixels connus (défaut `rgb`). Un pixel dont la valeur dans `rgb` s'écarte de sa couleur de
    // référence (moyenne locale qui déborde sur la teinte voisine) est un pixel de transition : ni source ni référence.
    const pure = (i) => ref === rgb || Math.hypot(rgb[i * 3] - ref[i * 3], rgb[i * 3 + 1] - ref[i * 3 + 1], rgb[i * 3 + 2] - ref[i * 3 + 2]) <= 30;
    const bins = new Map();
    let total = 0;
    for (let i = 0; i < n; i++) {
        if (!known[i] || unknown[i] || !pure(i))
            continue;
        const r = ref[i * 3];
        const g = ref[i * 3 + 1];
        const b = ref[i * 3 + 2];
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const e = bins.get(key);
        if (e) {
            e.n++;
            e.r += r;
            e.g += g;
            e.b += b;
        }
        else
            bins.set(key, { n: 1, r, g, b });
        total++;
    }
    const dist = (a, r, g, b) => Math.hypot(a[0] - r, a[1] - g, a[2] - b);
    // Teintes : meneurs gloutons par ordre d'effectif décroissant.
    const leaders = [];
    for (const e of [...bins.values()].sort((a, b) => b.n - a.n)) {
        const r = e.r / e.n;
        const g = e.g / e.n;
        const b = e.b / e.n;
        const hit = leaders.find((l) => dist(l.c, r, g, b) <= CLUSTER_MERGE_DIST);
        if (hit) {
            hit.n += e.n;
            hit.sum[0] += e.r;
            hit.sum[1] += e.g;
            hit.sum[2] += e.b;
            hit.c = [hit.sum[0] / hit.n, hit.sum[1] / hit.n, hit.sum[2] / hit.n];
        }
        else
            leaders.push({ c: [r, g, b], n: e.n, sum: [e.r, e.g, e.b] });
    }
    const tints = leaders.filter((l) => l.n >= Math.max(12, CLUSTER_MIN_SHARE * total));
    if (tints.length < 2) {
        inpaintHarmonic(rgb, w, h, unknown, known, iterations);
        return;
    }
    const label = new Int8Array(n).fill(-1);
    const knownOf = tints.map(() => new Uint8Array(n));
    for (let i = 0; i < n; i++) {
        if (!known[i] || unknown[i] || !pure(i))
            continue;
        let best = -1;
        let bd = Infinity;
        tints.forEach((t, k) => {
            const d = dist(t.c, ref[i * 3], ref[i * 3 + 1], ref[i * 3 + 2]);
            if (d < bd) {
                bd = d;
                best = k;
            }
        });
        // Pixels de transition (entre deux teintes, anticrénelage) : ni source ni référence.
        if (bd <= CLUSTER_MERGE_DIST) {
            label[i] = best;
            knownOf[best][i] = 1;
        }
    }
    // Étiquette des pixels inconnus : celle du plus proche pixel connu (propagation en largeur, voisinage à 8).
    let frontier = [];
    for (let i = 0; i < n; i++)
        if (label[i] >= 0)
            frontier.push(i);
    const unkLabel = new Int8Array(n).fill(-1);
    const seen = new Uint8Array(n);
    for (const i of frontier)
        seen[i] = 1;
    while (frontier.length > 0) {
        const next = [];
        for (const i of frontier) {
            const l = label[i] >= 0 ? label[i] : unkLabel[i];
            const x = i % w;
            const y = (i - x) / w;
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    const yy = y + dy;
                    if (xx < 0 || yy < 0 || xx >= w || yy >= h)
                        continue;
                    const j = yy * w + xx;
                    if (seen[j] || !unknown[j])
                        continue;
                    seen[j] = 1;
                    unkLabel[j] = l;
                    next.push(j);
                }
        }
        frontier = next;
    }
    tints.forEach((_, k) => {
        const unk = new Uint8Array(n);
        let any = false;
        for (let i = 0; i < n; i++)
            if (unknown[i] && unkLabel[i] === k) {
                unk[i] = 1;
                any = true;
            }
        if (any)
            inpaintHarmonic(rgb, w, h, unk, knownOf[k], iterations);
    });
    // Pixels inconnus sans voisin connu atteint : repli sur l'inpainting commun.
    const rest = new Uint8Array(n);
    let left = false;
    for (let i = 0; i < n; i++)
        if (unknown[i] && unkLabel[i] < 0) {
            rest[i] = 1;
            left = true;
        }
    if (left)
        inpaintHarmonic(rgb, w, h, rest, known, iterations);
}
//# sourceMappingURL=pixelops.js.map