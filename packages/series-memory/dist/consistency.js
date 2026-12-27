import { containsTerm, replaceTerm } from './text.js';
/** Pur : repère les termes du glossaire présents dans la source dont la traduction imposée est absente de la cible. */
export function findViolations(glossary, targetLang, items) {
    const out = [];
    for (const entry of glossary) {
        const expected = entry.translations[targetLang];
        if (expected === undefined)
            continue;
        for (const item of items) {
            if (containsTerm(item.source, entry.sourceTerm) && !containsTerm(item.target, expected)) {
                out.push({ itemId: item.id, entry, expected });
            }
        }
    }
    return out;
}
const keyOf = (v) => `${v.itemId}\u0000${v.entry.id}`;
/** Vérifie la cohérence des traductions avec le glossaire et corrige les termes verrouillés. */
export class ConsistencyChecker {
    loadGlossary;
    constructor(loadGlossary) {
        this.loadGlossary = loadGlossary;
    }
    /** Détection seule, sans correction. */
    async check(targetLang, items) {
        const glossary = await this.loadGlossary();
        return findViolations(glossary, targetLang, items).map((v) => ({
            itemId: v.itemId,
            term: v.entry.sourceTerm,
            expected: v.expected,
            locked: v.entry.locked,
            resolution: v.entry.locked ? 'unresolved' : 'warned',
        }));
    }
    async enforce(input) {
        const glossary = await this.loadGlossary();
        const { targetLang } = input;
        const targets = new Map(input.items.map((i) => [i.id, i.target]));
        const current = () => input.items.map((i) => ({ ...i, target: targets.get(i.id) ?? i.target }));
        const initial = findViolations(glossary, targetLang, current());
        const result = (issues) => ({
            items: input.items.map((i) => ({ id: i.id, target: targets.get(i.id) ?? i.target })),
            issues,
        });
        if (initial.length === 0)
            return result([]);
        const resolution = new Map();
        const lockedInitial = initial.filter((v) => v.entry.locked);
        // 1) Re-traduction ciblée des éléments en écart sur un terme verrouillé.
        if (input.retranslate && lockedInitial.length > 0) {
            const ids = [...new Set(lockedInitial.map((v) => v.itemId))];
            const hints = new Map();
            for (const v of lockedInitial) {
                hints.set(v.entry.id, {
                    source: v.entry.sourceTerm,
                    target: v.expected,
                    note: `terme verrouillé : utiliser exactement « ${v.expected} »`,
                });
            }
            try {
                const fresh = await input.retranslate(ids, [...hints.values()]);
                for (const f of fresh)
                    if (targets.has(f.id) && ids.includes(f.id))
                        targets.set(f.id, f.text);
            }
            catch {
                // Échec de la re-traduction : on retombe sur le remplacement.
            }
            const still = new Set(findViolations(glossary, targetLang, current()).map(keyOf));
            for (const v of lockedInitial)
                if (!still.has(keyOf(v)))
                    resolution.set(keyOf(v), 'retranslated');
        }
        // 2) Remplacement des rendus proscrits pour les termes verrouillés encore en écart.
        for (const v of findViolations(glossary, targetLang, current())) {
            if (!v.entry.locked)
                continue;
            const variants = v.entry.avoid[targetLang] ?? [];
            let text = targets.get(v.itemId) ?? '';
            // Les variantes les plus longues d'abord, pour ne pas remplacer une sous-partie d'une autre.
            for (const variant of [...variants].sort((a, b) => b.length - a.length))
                text = replaceTerm(text, variant, v.expected);
            targets.set(v.itemId, text);
        }
        const remaining = findViolations(glossary, targetLang, current());
        const remainingKeys = new Set(remaining.map(keyOf));
        const issues = [];
        for (const v of initial) {
            const k = keyOf(v);
            let res;
            if (!remainingKeys.has(k))
                res = resolution.get(k) ?? 'replaced';
            else
                res = v.entry.locked ? 'unresolved' : 'warned';
            issues.push({ itemId: v.itemId, term: v.entry.sourceTerm, expected: v.expected, locked: v.entry.locked, resolution: res });
        }
        return result(issues);
    }
}
//# sourceMappingURL=consistency.js.map