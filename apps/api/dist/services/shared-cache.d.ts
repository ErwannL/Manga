import type { SeriesMemoryStore } from '@manga/series-memory';
import type { Bubble } from '@manga/shared';
/**
 * Cache de traductions partagé côté serveur : INACTIF par défaut (décision d'Erwann du 9 déc. 2026, carte 237,
 * voir docs/cache-partage.md). Aujourd'hui, seul le navigateur met les traductions en cache. Ce module prépare
 * l'architecture pour un futur partenariat avec un éditeur ayant les droits ; rien n'est stocké sans accord.
 */
/** Clé d'une traduction partagée : l'empreinte de l'image, jamais l'image elle-même. */
export interface SharedTranslationKey {
    /** SHA-256 hexadécimal des octets de l'image. */
    imageHash: string;
    targetLang: string;
    /** Empreinte de la mémoire de série utilisée (glossaire, personnages, expressions). */
    memoryVersion: string;
    workId: string;
}
export interface SharedTranslation {
    bubbles: Bubble[];
}
export interface SharedTranslationStore {
    get(key: SharedTranslationKey): Promise<SharedTranslation | undefined>;
    put(key: SharedTranslationKey, value: SharedTranslation): Promise<void>;
}
/** Implémentation par défaut : ne stocke rien et ne retourne jamais rien. */
export declare class NoopSharedTranslationStore implements SharedTranslationStore {
    get(): Promise<SharedTranslation | undefined>;
    put(): Promise<void>;
}
export type RightsScope = 'translation_cache';
/** Accord de droits (ligne de `rights_agreements`, migration 006). */
export interface RightsAgreement {
    id: string;
    partnerId: string;
    workId: string;
    scope: RightsScope;
    startsAt: Date;
    /** `null` = sans date de fin. */
    endsAt: Date | null;
    languages: string[];
    revokedAt: Date | null;
}
export interface RightsAgreementProvider {
    /** Accords enregistrés pour une œuvre (tous états confondus ; la politique filtre). */
    listForWork(workId: string): Promise<RightsAgreement[]>;
}
/** Fournisseur par défaut : aucun accord, donc aucune œuvre autorisée. */
export declare class NoRightsAgreementProvider implements RightsAgreementProvider {
    listForWork(): Promise<RightsAgreement[]>;
}
export interface WorkRef {
    /** Identifiant d'œuvre (le `seriesId` de la requête) ; absent = jamais de partage. */
    workId: string | undefined;
    targetLang: string;
}
/** Autorise le partage seulement si le drapeau est actif ET qu'un accord valide couvre l'œuvre et la langue. */
export declare class SharedCachePolicy {
    private readonly enabled;
    private readonly agreements;
    private readonly clock;
    constructor(enabled: boolean, agreements: RightsAgreementProvider, clock?: () => Date);
    isSharingAllowed(work: WorkRef): Promise<boolean>;
}
export interface SharedCache {
    store: SharedTranslationStore;
    policy: SharedCachePolicy;
}
export declare const imageHash: (bytes: Buffer) => string;
/**
 * Empreinte de la mémoire d'une série : change dès qu'un personnage, un terme ou une expression change, et aussi
 * quand `NO_SERIES_MEMORY_VERSION` change (version de pipeline : prompt, modèle, format), ce qui invalide les
 * caches clients avec ou sans série.
 */
export declare function memoryVersion(memory: SeriesMemoryStore, seriesId: string): Promise<string>;
