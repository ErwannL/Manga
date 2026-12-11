import { createHash } from 'node:crypto';
import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
/** Implémentation par défaut : ne stocke rien et ne retourne jamais rien. */
export class NoopSharedTranslationStore {
    get() {
        return Promise.resolve(undefined);
    }
    put() {
        return Promise.resolve();
    }
}
// TODO(partenariat) : fournisseur Postgres lisant `rights_agreements` ; absent volontairement aujourd'hui.
/** Fournisseur par défaut : aucun accord, donc aucune œuvre autorisée. */
export class NoRightsAgreementProvider {
    listForWork() {
        return Promise.resolve([]);
    }
}
/** Autorise le partage seulement si le drapeau est actif ET qu'un accord valide couvre l'œuvre et la langue. */
export class SharedCachePolicy {
    enabled;
    agreements;
    clock;
    constructor(enabled, agreements, clock = () => new Date()) {
        this.enabled = enabled;
        this.agreements = agreements;
        this.clock = clock;
    }
    async isSharingAllowed(work) {
        if (!this.enabled || work.workId === undefined)
            return false;
        const now = this.clock().getTime();
        const agreements = await this.agreements.listForWork(work.workId);
        return agreements.some((a) => a.workId === work.workId &&
            a.scope === 'translation_cache' &&
            a.revokedAt === null &&
            a.startsAt.getTime() <= now &&
            (a.endsAt === null || now < a.endsAt.getTime()) &&
            a.languages.includes(work.targetLang));
    }
}
export const imageHash = (bytes) => createHash('sha256').update(bytes).digest('hex');
/**
 * Empreinte de la mémoire d'une série : change dès qu'un personnage, un terme ou une expression change, et aussi
 * quand `NO_SERIES_MEMORY_VERSION` change (version de pipeline : prompt, modèle, format), ce qui invalide les
 * caches clients avec ou sans série.
 */
export async function memoryVersion(memory, seriesId) {
    const [characters, glossary, expressions] = await Promise.all([
        memory.listCharacters(seriesId),
        memory.listGlossary(seriesId),
        memory.listExpressions(seriesId),
    ]);
    return createHash('sha256').update(JSON.stringify({ pipeline: NO_SERIES_MEMORY_VERSION, characters, glossary, expressions })).digest('hex');
}
//# sourceMappingURL=shared-cache.js.map