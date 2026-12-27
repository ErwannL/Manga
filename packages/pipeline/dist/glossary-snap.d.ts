import type { OcrResult, SeriesMemoryEntry } from './types.js';
/**
 * Après l'OCR, rapproche les quasi-correspondances du glossaire de la série : un texte lu avec UNE confusion
 * (ex. 사세 au lieu de 사제) est ramené au terme source connu. Distance d'édition 1 sur des caractères Hangul / CJK,
 * termes de longueur ≥ 2 (un terme de 2 caractères n'est corrigé que s'il constitue à lui seul le texte de la bulle).
 * Les corrections sont consignées dans `corrections` de l'`OcrResult` ; le passage lu est conservé (`from`).
 */
export declare function snapOcrToGlossary(results: OcrResult[], glossary: readonly SeriesMemoryEntry[]): OcrResult[];
