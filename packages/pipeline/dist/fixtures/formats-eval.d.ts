/** Évaluation d'un essai réel sur les pages « formats » : bulles détectées vs vérité terrain (`fixtures/formats/formats.json`). */
export interface FormatTruthBubble {
    id: string;
    order: number;
    text: string;
    bbox: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
}
export interface FormatTruth {
    name: string;
    bubbles: FormatTruthBubble[];
}
export interface DetectedBubble {
    bbox: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    sourceText: string;
    translatedText: string;
}
export interface FormatMetrics {
    expected: number;
    detected: number;
    /** Bulles attendues appariées à une bulle détectée (centre détecté dans la bulle attendue, élargie de 50 %). */
    matched: number;
    /** Bulles détectées sans bulle attendue correspondante. */
    extra: number;
    /** Lectures OCR identiques au texte attendu (NFKC, espaces ignorés, casse et ponctuation conservées). */
    ocrExact: number;
    /** `ocrExact / expected`. */
    ocrExactRate: number;
    /** Toutes les bulles attendues sont appariées ET l'ordre des bulles détectées suit l'ordre attendu. */
    readingOrderCorrect: boolean;
}
/** Apparie chaque bulle attendue à la bulle détectée la plus proche (glouton, un-pour-un), puis calcule les métriques. */
export declare function evaluateFormat(truth: FormatTruth, detected: readonly DetectedBubble[]): FormatMetrics;
