// Composantes connexes d'un masque, décrites par plages horizontales de pixels au lieu de listes de pixels : sur un fond uni, une ligne
// de la fenêtre est une seule plage. Les mesures (cadre, recouvrement avec un rectangle) se font par plage, pas par pixel.
/** Plages de `mask` et leur composante (4 voisins). L'étiquette est l'indice d'une plage de la composante. */
export function labelRuns(mask, w, h) {
    let capacity = 4 * h + 64;
    let ys = new Int32Array(capacity);
    let x0s = new Int32Array(capacity);
    let x1s = new Int32Array(capacity);
    let parent = new Int32Array(capacity);
    const grow = (a) => {
        const b = new Int32Array(capacity);
        b.set(a);
        return b;
    };
    const root = (i) => {
        let r = i;
        while (parent[r] !== r) {
            parent[r] = parent[parent[r]];
            r = parent[r];
        }
        return r;
    };
    let count = 0;
    let above = 0;
    let aboveEnd = 0;
    for (let y = 0; y < h; y++) {
        const first = count;
        const end = (y + 1) * w;
        let p = y * w;
        let a = above;
        while (p < end) {
            while (p < end && !mask[p])
                p++;
            if (p >= end)
                break;
            const start = p;
            while (p < end && mask[p])
                p++;
            if (count === capacity) {
                capacity *= 2;
                ys = grow(ys);
                x0s = grow(x0s);
                x1s = grow(x1s);
                parent = grow(parent);
            }
            const x0 = start - y * w;
            const x1 = p - y * w;
            ys[count] = y;
            x0s[count] = x0;
            x1s[count] = x1;
            parent[count] = count;
            // Plages de la ligne du dessus qui se chevauchent avec celle-ci ; la dernière peut aussi toucher la suivante.
            while (a < aboveEnd && x1s[a] <= x0)
                a++;
            for (let b = a; b < aboveEnd && x0s[b] < x1; b++) {
                const r = root(b);
                const s = root(count);
                if (r !== s)
                    parent[Math.max(r, s)] = Math.min(r, s);
            }
            count++;
        }
        above = first;
        aboveEnd = count;
    }
    for (let i = 0; i < count; i++)
        parent[i] = root(i);
    return { count, y: ys, x0: x0s, x1: x1s, label: parent };
}
//# sourceMappingURL=runs.js.map