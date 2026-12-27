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
import { type TargetLanguageTier } from '@manga/shared';
export declare const DEFAULT_MODEL_RECOMMENDED = "claude-sonnet-5-5";
export declare const DEFAULT_MODEL_BETA = "claude-haiku-5-5";
export declare const EFFORTS: readonly ["low", "medium", "high", "xhigh", "max"];
export type Effort = (typeof EFFORTS)[number];
export declare const DEFAULT_EFFORT_BETA: Effort;
export declare const DEFAULT_EFFORT_READING: Effort;
export declare const DEFAULT_EFFORT_TRANSLATION: Effort;
export interface ModelRouting {
    recommended: string;
    beta: string;
    /** Effort envoyé (`output_config.effort`) aux appels du palier bêta. */
    effortBeta: Effort;
    /** Palier recommandé : effort de la lecture de la page (repérage des bulles et OCR). */
    effortReading: Effort;
    /** Palier recommandé : effort de la traduction. */
    effortTranslation: Effort;
}
export declare const DEFAULT_MODEL_ROUTING: ModelRouting;
type Env = Readonly<Record<string, string | undefined>>;
/** Schéma zod des variables de routage (réutilisable par la config de l'API). */
export declare const modelRoutingEnvSchema: z.ZodObject<{
    ANTHROPIC_MODEL_RECOMMENDED: z.ZodDefault<z.ZodString>;
    ANTHROPIC_MODEL_BETA: z.ZodDefault<z.ZodString>;
    ANTHROPIC_EFFORT_BETA: z.ZodDefault<z.ZodEnum<{
        low: "low";
        medium: "medium";
        high: "high";
        xhigh: "xhigh";
        max: "max";
    }>>;
    ANTHROPIC_EFFORT_READING: z.ZodDefault<z.ZodEnum<{
        low: "low";
        medium: "medium";
        high: "high";
        xhigh: "xhigh";
        max: "max";
    }>>;
    ANTHROPIC_EFFORT_TRANSLATION: z.ZodDefault<z.ZodEnum<{
        low: "low";
        medium: "medium";
        high: "high";
        xhigh: "xhigh";
        max: "max";
    }>>;
}, z.core.$strip>;
/**
 * Lit et valide le routage depuis l'environnement. Erreur (donc échec au démarrage) si une valeur est invalide
 * ou si un modèle n'a pas de tarif dans `MODEL_PRICES_USD` (sans surcharge de tarif).
 */
export declare function parseModelRouting(env?: Env): ModelRouting;
/** Palier d'une langue cible ; une langue inconnue ou absente est traitée comme `recommended` (comportement historique). */
export declare function tierOf(targetLang: string | undefined): TargetLanguageTier;
export interface ModelSelection {
    tier: TargetLanguageTier;
    model: string;
    /** Effort de raisonnement de chaque étape. */
    effort: {
        reading: Effort;
        translation: Effort;
    };
}
export declare function selectModel(targetLang: string | undefined, routing?: ModelRouting): ModelSelection;
export {};
