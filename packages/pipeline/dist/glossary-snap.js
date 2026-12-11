import { editDistance } from '@manga/shared';
const CJK = /^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u;
const LETTER = /[\p{L}\p{N}]/u;
/** Terme du glossaire éligible : au moins 2 caractères, tous Hangul / CJK. */
const eligible = (term) => [...term].length >= 2 && CJK.test(term);
/** Plages `[start, end)` (en caractères) où un terme du glossaire apparaît à l'identique. */
function exactRanges(chars, terms) {
    const text = chars.join('');
    const out = [];
    for (const term of terms) {
        for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
            const start = [...text.slice(0, at)].length;
            out.push([start, start + [...term].length]);
        }
    }
    return out;
}
/**
 * Fenêtres du texte à distance d'édition 1 d'un terme (substitution, insertion ou suppression d'un caractère), alignées
 * sur un début de mot, hors des passages qui sont déjà un terme du glossaire. Les chevauchements contradictoires sont
 * écartés (on ne devine pas).
 */
function findNearMatches(chars, terms) {
    const exact = exactRanges(chars, terms);
    const lettersOnly = chars.filter((c) => LETTER.test(c)).join('');
    const hits = [];
    for (const term of terms) {
        const len = [...term].length;
        for (const wlen of [len, len - 1, len + 1]) {
            if (wlen < 2)
                continue;
            for (let start = 0; start + wlen <= chars.length; start++) {
                const end = start + wlen;
                const before = chars[start - 1];
                // Début de mot : les particules coréennes / japonaises se collent après le terme, jamais avant.
                if (before !== undefined && LETTER.test(before))
                    continue;
                if (exact.some(([a, b]) => start < b && a < end))
                    continue;
                const window = chars.slice(start, end).join('');
                if (!CJK.test(window) || window === term)
                    continue;
                // Terme de 2 caractères : une seule confusion suffit à fabriquer un autre mot (사제 / 사과) ; on ne corrige
                // que si la bulle ne contient que ce mot.
                if (len === 2 && lettersOnly !== window)
                    continue;
                if (editDistance(window, term, 1) === 1)
                    hits.push({ start, end, term });
            }
        }
    }
    // Substitution (même longueur) avant insertion / suppression ; deux fenêtres qui se chevauchent pour le même terme : la première gagne.
    const cost = (h) => Math.abs(h.end - h.start - [...h.term].length);
    const ordered = [...hits].sort((a, b) => cost(a) - cost(b) || a.start - b.start);
    const accepted = [];
    const conflicted = new Set();
    for (const h of ordered) {
        const clash = accepted.filter((o) => h.start < o.end && o.start < h.end);
        if (clash.length === 0)
            accepted.push(h);
        else if (clash.some((o) => o.term !== h.term))
            for (const o of [h, ...clash])
                conflicted.add(o);
    }
    return accepted.filter((h) => !conflicted.has(h));
}
/**
 * Après l'OCR, rapproche les quasi-correspondances du glossaire de la série : un texte lu avec UNE confusion
 * (ex. 사세 au lieu de 사제) est ramené au terme source connu. Distance d'édition 1 sur des caractères Hangul / CJK,
 * termes de longueur ≥ 2 (un terme de 2 caractères n'est corrigé que s'il constitue à lui seul le texte de la bulle).
 * Les corrections sont consignées dans `corrections` de l'`OcrResult` ; le passage lu est conservé (`from`).
 */
export function snapOcrToGlossary(results, glossary) {
    const terms = [...new Set(glossary.map((g) => g.source.trim()).filter(eligible))];
    if (terms.length === 0)
        return results;
    return results.map((r) => {
        const chars = [...r.text];
        const hits = findNearMatches(chars, terms).sort((a, b) => b.start - a.start);
        if (hits.length === 0)
            return r;
        const corrections = [];
        let work = chars;
        for (const hit of hits) {
            corrections.unshift({ from: work.slice(hit.start, hit.end).join(''), to: hit.term, reason: 'glossary' });
            work = [...work.slice(0, hit.start), ...[...hit.term], ...work.slice(hit.end)];
        }
        return { ...r, text: work.join(''), corrections };
    });
}
//# sourceMappingURL=glossary-snap.js.map