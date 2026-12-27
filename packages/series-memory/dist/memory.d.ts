import { ConsistencyChecker, type ConsistencyIssue, type EnforceInput } from './consistency.js';
import type { SeriesMemoryStore } from './store.js';
/** Entrée de rappel : forme structurellement identique à `SeriesMemoryEntry` du pipeline. */
export interface RecallEntry {
    source: string;
    target: string;
    note?: string;
}
export interface RecallQuery {
    sourceLang?: string;
    targetLang: string;
    texts: string[];
}
export interface TermCandidate {
    term: string;
    occurrences: number;
    kind: 'katakana' | 'name';
}
export interface SeriesMemoryServiceOptions {
    store: SeriesMemoryStore;
    seriesId: string;
    /** Nombre maximal d'entrées rappelées (défaut 50). */
    maxEntries?: number;
    /** Taille maximale cumulée (source + cible + note) des entrées rappelées (défaut 4000 caractères). */
    maxChars?: number;
}
/** Mémoire d'une série : rappel, vérification de cohérence et suggestion de nouveaux termes. */
export declare class SeriesMemoryService {
    private readonly options;
    readonly checker: ConsistencyChecker;
    private readonly maxEntries;
    private readonly maxChars;
    constructor(options: SeriesMemoryServiceOptions);
    /**
     * Tous les termes sources connus de la série (glossaire, noms et alias des personnages), pour rapprocher une
     * lecture d'OCR approximative d'un terme connu (`recall` ne rend que les termes déjà présents à l'identique dans le texte).
     */
    sourceTerms(): Promise<string[]>;
    /**
     * Entrées pertinentes pour les textes donnés : correspondance exacte, insensible à la casse, noms et alias
     * de personnages inclus. Priorité : termes verrouillés, personnages, autres termes, expressions ; borné.
     */
    recall(query: RecallQuery): Promise<RecallEntry[]>;
    /** Vérifie (et corrige si verrouillé) les traductions d'une page. Voir `ConsistencyChecker.enforce`. */
    enforce(input: EnforceInput): Promise<{
        items: Array<{
            id: string;
            target: string;
        }>;
        warnings: ConsistencyIssue[];
    }>;
    /**
     * Propose de nouveaux termes candidats (katakana, noms propres répétés) absents de la mémoire.
     * N'enregistre RIEN : à valider par un humain puis à ajouter via le store.
     */
    learn(texts: string[], options?: {
        minOccurrences?: number;
        limit?: number;
    }): Promise<TermCandidate[]>;
}
