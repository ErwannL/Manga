const INF = 1e20;
/** Distance euclidienne de chaque pixel à 1 au pixel à 0 le plus proche (0 sur les pixels à 0). Le bord de la fenêtre compte comme un 0. */
export function distanceToZero(inside, w, h) {
    const pw = w + 2;
    const ph = h + 2;
    const f = new Float64Array(pw * ph);
    for (let y = 0; y < ph; y++)
        for (let x = 0; x < pw; x++) {
            const border = x === 0 || y === 0 || x === pw - 1 || y === ph - 1;
            f[y * pw + x] = border || !inside[(y - 1) * w + (x - 1)] ? 0 : INF;
        }
    const n = Math.max(pw, ph);
    const v = new Int32Array(n);
    const z = new Float64Array(n + 1);
    const line = new Float64Array(n);
    // Passe 1D sur une ligne (début `base`, pas `stride`), en place.
    const pass = (len, base, stride) => {
        for (let i = 0; i < len; i++)
            line[i] = f[base + i * stride];
        let k = 0;
        v[0] = 0;
        z[0] = -INF;
        z[1] = INF;
        for (let q = 1; q < len; q++) {
            const lq = line[q] + q * q;
            let p = v[k];
            let s = (lq - (line[p] + p * p)) / (2 * q - 2 * p);
            while (s <= z[k]) {
                k--;
                p = v[k];
                s = (lq - (line[p] + p * p)) / (2 * q - 2 * p);
            }
            k++;
            v[k] = q;
            z[k] = s;
            z[k + 1] = INF;
        }
        k = 0;
        for (let q = 0; q < len; q++) {
            while (z[k + 1] < q)
                k++;
            const p = v[k];
            f[base + q * stride] = (q - p) * (q - p) + line[p];
        }
    };
    for (let x = 0; x < pw; x++)
        pass(ph, x, pw);
    for (let y = 0; y < ph; y++)
        pass(pw, y * pw, 1);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            out[y * w + x] = Math.sqrt(f[(y + 1) * pw + (x + 1)]);
    return out;
}
/** Pixels à au plus `r` px d'un pixel de `seed` (disque). */
export function dilateDisk(seed, w, h, r) {
    const out = new Uint8Array(w * h);
    if (r <= 0) {
        out.set(seed);
        return out;
    }
    const inv = new Uint8Array(w * h);
    for (let i = 0; i < inv.length; i++)
        inv[i] = seed[i] ? 0 : 1;
    // Pas de bord virtuel ici : un 0 est un pixel de `seed` ; on utilise `distanceToZero` sur l'inverse, le bord y est un 0 parasite.
    // On l'évite en travaillant sur une fenêtre élargie.
    const pw = w + 2 * Math.ceil(r) + 2;
    const ph = h + 2 * Math.ceil(r) + 2;
    const off = Math.ceil(r) + 1;
    const big = new Uint8Array(pw * ph).fill(1);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            big[(y + off) * pw + x + off] = inv[y * w + x];
    const d = distanceToZero(big, pw, ph);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            out[y * w + x] = seed[y * w + x] || d[(y + off) * pw + x + off] <= r ? 1 : 0;
    return out;
}
/**
 * Érosion par un disque : pixels à au moins `r` px de tout pixel absent de `mask`. Le bord de la fenêtre compte comme absent, sauf si
 * `edgeIsInside` (le fond se prolonge au-delà de la fenêtre : un fond qui touche le bord doit continuer à le toucher).
 */
export function erodeDisk(mask, w, h, r, edgeIsInside = false) {
    const out = new Uint8Array(w * h);
    if (!edgeIsInside) {
        const d = distanceToZero(mask, w, h);
        for (let i = 0; i < out.length; i++)
            out[i] = mask[i] && d[i] > r ? 1 : 0;
        return out;
    }
    const pad = Math.ceil(r) + 2;
    const pw = w + 2 * pad;
    const ph = h + 2 * pad;
    const big = new Uint8Array(pw * ph).fill(1);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            big[(y + pad) * pw + x + pad] = mask[y * w + x];
    const d = distanceToZero(big, pw, ph);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            out[y * w + x] = mask[y * w + x] && d[(y + pad) * pw + x + pad] > r ? 1 : 0;
    return out;
}
/** Dilatation 3x3 (8 voisins) répétée `times` fois, éventuellement bornée à `within`. */
export function dilate3(seed, w, h, times = 1, within) {
    let cur = seed;
    for (let t = 0; t < times; t++) {
        const next = new Uint8Array(w * h);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const i = y * w + x;
                if (cur[i]) {
                    next[i] = 1;
                    continue;
                }
                if (within && !within[i])
                    continue;
                let hit = 0;
                for (let dy = -1; dy <= 1 && !hit; dy++) {
                    const yy = y + dy;
                    if (yy < 0 || yy >= h)
                        continue;
                    for (let dx = -1; dx <= 1; dx++) {
                        const xx = x + dx;
                        if (xx < 0 || xx >= w)
                            continue;
                        if (cur[yy * w + xx]) {
                            hit = 1;
                            break;
                        }
                    }
                }
                next[i] = hit;
            }
        cur = next;
    }
    return cur === seed ? Uint8Array.from(seed) : cur;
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
    return cur === mask ? Uint8Array.from(mask) : cur;
}
/** Composante connexe (4 voisins) de `mask` contenant `start`, marquée dans `seen`. */
export function floodComponent(mask, w, h, start, seen) {
    const pixels = [];
    const stack = [start];
    seen[start] = 1;
    let touchesBorder = false;
    while (stack.length > 0) {
        const i = stack.pop();
        pixels.push(i);
        const x = i % w;
        const y = (i - x) / w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1)
            touchesBorder = true;
        const visit = (j) => {
            if (mask[j] && !seen[j]) {
                seen[j] = 1;
                stack.push(j);
            }
        };
        if (x > 0)
            visit(i - 1);
        if (x < w - 1)
            visit(i + 1);
        if (y > 0)
            visit(i - w);
        if (y < h - 1)
            visit(i + w);
    }
    return { pixels, touchesBorder };
}
/** Remplit les trous : pixels non atteignables depuis le bord de la fenêtre sans traverser `mask`. */
export function fillHoles(mask, w, h) {
    const outside = new Uint8Array(w * h);
    const stack = [];
    const push = (i) => {
        if (!mask[i] && !outside[i]) {
            outside[i] = 1;
            stack.push(i);
        }
    };
    for (let x = 0; x < w; x++) {
        push(x);
        push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
        push(y * w);
        push(y * w + w - 1);
    }
    while (stack.length > 0) {
        const i = stack.pop();
        const x = i % w;
        const y = (i - x) / w;
        if (x > 0)
            push(i - 1);
        if (x < w - 1)
            push(i + 1);
        if (y > 0)
            push(i - w);
        if (y < h - 1)
            push(i + w);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++)
        out[i] = outside[i] ? 0 : 1;
    return out;
}
/** Couleur dominante (mode, seaux de 8 niveaux par canal, moyenne du seau gagnant) des pixels de `data` pour lesquels `use(i)` est vrai. */
export function modeColor(data, count, use) {
    const buckets = new Map();
    for (let i = 0; i < count; i++) {
        if (!use(i))
            continue;
        const o = i * 4;
        if ((data[o + 3] ?? 255) < 128)
            continue;
        const r = data[o] ?? 0;
        const g = data[o + 1] ?? 0;
        const b = data[o + 2] ?? 0;
        const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        const bucket = buckets.get(key);
        if (bucket) {
            bucket.n++;
            bucket.r += r;
            bucket.g += g;
            bucket.b += b;
        }
        else
            buckets.set(key, { n: 1, r, g, b });
    }
    let best;
    for (const b of buckets.values())
        if (!best || b.n > best.n)
            best = b;
    return best ? { r: Math.round(best.r / best.n), g: Math.round(best.g / best.n), b: Math.round(best.b / best.n) } : undefined;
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
    const assigned = Uint8Array.from(have);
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