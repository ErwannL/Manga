import type { GlossaryEntry } from './model.js';
export interface CheckItem {
    id: string;
    source: string;
    target: string;
}
export type ConsistencyResolution = 'warned' | 'retranslated' | 'replaced' | 'unresolved';
export interface ConsistencyIssue {
    itemId: string;
    /** Terme source du glossaire. */
    term: string;
    /** Traduction imposée. */
    expected: string;
    locked: boolean;
    /**
     * `warned` : terme non verrouillé, laissé tel quel ; `retranslated` / `replaced` : corrigé automatiquement ;
     * `unresolved` : terme verrouillé que ni la re-traduction ni le remplacement n'ont pu corriger.
     */
    resolution: ConsistencyResolution;
}
export interface RetranslateHint {
    source: string;
    target: string;
    note?: string;
}
export interface EnforceInput {
    targetLang: string;
    items: CheckItem[];
    /** Re-traduit les éléments désignés en imposant les termes donnés. Optionnel. */
    retranslate?: (ids: string[], hints: RetranslateHint[]) => Promise<Array<{
        id: string;
        text: string;
    }>>;
}
export interface EnforceResult {
    items: Array<{
        id: string;
        target: string;
    }>;
    issues: ConsistencyIssue[];
}
interface Violation {
    itemId: string;
    entry: GlossaryEntry;
    expected: string;
}
/** Pur : repère les termes du glossaire présents dans la source dont la traduction imposée est absente de la cible. */
export declare function findViolations(glossary: GlossaryEntry[], targetLang: string, items: CheckItem[]): Violation[];
/** Vérifie la cohérence des traductions avec le glossaire et corrige les termes verrouillés. */
export declare class ConsistencyChecker {
    private readonly loadGlossary;
    constructor(loadGlossary: () => Promise<GlossaryEntry[]>);
    /** Détection seule, sans correction. */
    check(targetLang: string, items: CheckItem[]): Promise<ConsistencyIssue[]>;
    enforce(input: EnforceInput): Promise<EnforceResult>;
}
export {};
