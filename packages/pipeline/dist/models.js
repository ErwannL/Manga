/**
 * Routage du modèle IA selon le palier de la langue cible (carte 266) :
 * - `recommended` (fr, en) -> `ANTHROPIC_MODEL_RECOMMENDED` (défaut claude-sonnet-5-5), effort `low` pour lire la page
 *   (`ANTHROPIC_EFFORT_READING`) et `medium` pour traduire (`ANTHROPIC_EFFORT_TRANSLATION`) : sans réglage, le modèle
 *   raisonne longuement (`high`) avant d'écrire, ce qui faisait attendre et coupait les réponses des pages chargées ;
 * - `beta` (toutes les autres) -> `ANTHROPIC_MODEL_BETA` (défaut claude-haiku-5-5), au coût minimal :
 *   effort `low` (`ANTHROPIC_EFFORT_BETA`) pour les deux étapes.
 * Le même modèle sert la vision ET la traduction d'une page.
 */
import { z } from 'zod';
import { targetLanguageInfo } from '@manga/shared';
import { MODEL_PRICES_USD } from './adapters/pricing.js';
export const DEFAULT_MODEL_RECOMMENDED = 'claude-sonnet-5-5';
export const DEFAULT_MODEL_BETA = 'claude-haiku-5-5';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const DEFAULT_EFFORT_BETA = 'low';
export const DEFAULT_EFFORT_READING = 'low';
export const DEFAULT_EFFORT_TRANSLATION = 'medium';
export const DEFAULT_MODEL_ROUTING = {
    recommended: DEFAULT_MODEL_RECOMMENDED,
    beta: DEFAULT_MODEL_BETA,
    effortBeta: DEFAULT_EFFORT_BETA,
    effortReading: DEFAULT_EFFORT_READING,
    effortTranslation: DEFAULT_EFFORT_TRANSLATION,
};
/** Un modèle est utilisable s'il a un tarif (table, ou surcharge d'environnement complète). */
function hasPricing(model, env) {
    if (Object.hasOwn(MODEL_PRICES_USD, model))
        return true;
    const set = (n) => (env[n]?.trim() ?? '') !== '';
    return set('ANTHROPIC_PRICE_INPUT_USD_PER_MTOK') && set('ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK');
}
/** Schéma zod des variables de routage (réutilisable par la config de l'API). */
export const modelRoutingEnvSchema = z.object({
    ANTHROPIC_MODEL_RECOMMENDED: z.string().trim().min(1).default(DEFAULT_MODEL_RECOMMENDED),
    ANTHROPIC_MODEL_BETA: z.string().trim().min(1).default(DEFAULT_MODEL_BETA),
    ANTHROPIC_EFFORT_BETA: z.enum(EFFORTS).default(DEFAULT_EFFORT_BETA),
    ANTHROPIC_EFFORT_READING: z.enum(EFFORTS).default(DEFAULT_EFFORT_READING),
    ANTHROPIC_EFFORT_TRANSLATION: z.enum(EFFORTS).default(DEFAULT_EFFORT_TRANSLATION),
});
/**
 * Lit et valide le routage depuis l'environnement. Erreur (donc échec au démarrage) si une valeur est invalide
 * ou si un modèle n'a pas de tarif dans `MODEL_PRICES_USD` (sans surcharge de tarif).
 */
export function parseModelRouting(env = process.env) {
    const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
    const parsed = modelRoutingEnvSchema.safeParse(cleaned);
    if (!parsed.success) {
        const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        throw new Error(`Configuration invalide : ${details}`);
    }
    const e = parsed.data;
    for (const name of ['ANTHROPIC_MODEL_RECOMMENDED', 'ANTHROPIC_MODEL_BETA']) {
        if (!hasPricing(e[name], env)) {
            throw new Error(`Configuration invalide : ${name}: modèle « ${e[name]} » absent de la table de tarifs (${Object.keys(MODEL_PRICES_USD).join(', ')}) ; ` +
                'ajoutez-le à MODEL_PRICES_USD ou définissez ANTHROPIC_PRICE_INPUT_USD_PER_MTOK et ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK');
        }
    }
    return {
        recommended: e.ANTHROPIC_MODEL_RECOMMENDED,
        beta: e.ANTHROPIC_MODEL_BETA,
        effortBeta: e.ANTHROPIC_EFFORT_BETA,
        effortReading: e.ANTHROPIC_EFFORT_READING,
        effortTranslation: e.ANTHROPIC_EFFORT_TRANSLATION,
    };
}
/** Palier d'une langue cible ; une langue inconnue ou absente est traitée comme `recommended` (comportement historique). */
export function tierOf(targetLang) {
    return targetLang === undefined ? 'recommended' : (targetLanguageInfo(targetLang)?.tier ?? 'recommended');
}
export function selectModel(targetLang, routing = DEFAULT_MODEL_ROUTING) {
    const tier = tierOf(targetLang);
    return tier === 'beta'
        ? { tier, model: routing.beta, effort: { reading: routing.effortBeta, translation: routing.effortBeta } }
        : { tier, model: routing.recommended, effort: { reading: routing.effortReading, translation: routing.effortTranslation } };
}
//# sourceMappingURL=models.js.map