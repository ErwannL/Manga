/**
 * Distance d'édition (Levenshtein) entre deux textes, comptée en caractères Unicode (une syllabe hangul ou un
 * caractère CJK = 1). S'arrête dès que la distance dépasse `max` (renvoie alors `max + 1`).
 */
export function editDistance(a, b, max = Number.POSITIVE_INFINITY) {
    const x = [...a];
    const y = [...b];
    if (Math.abs(x.length - y.length) > max)
        return max + 1;
    let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
    for (let i = 1; i <= x.length; i++) {
        const cur = [i];
        let rowMin = i;
        for (let j = 1; j <= y.length; j++) {
            const v = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (x[i - 1] === y[j - 1] ? 0 : 1));
            cur.push(v);
            if (v < rowMin)
                rowMin = v;
        }
        if (rowMin > max)
            return max + 1;
        prev = cur;
    }
    return prev[y.length] ?? 0;
}
//# sourceMappingURL=text-distance.js.map