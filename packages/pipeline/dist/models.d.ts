/**
 * Routage du modèle IA selon le palier de la langue cible (carte 266) :
 * - `recommended` (fr, en) -> `ANTHROPIC_MODEL_RECOMMENDED` (défaut claude-sonnet-5-5) ;
 * - `beta` (toutes les autres) -> `ANTHROPIC_MODEL_BETA` (défaut claude-haiku-5-5), au coût minimal :
 *   effort `low` (`ANTHROPIC_EFFORT_BETA`), `max_tokens` resserré, cache du prompt système.
 * Le même modèle sert la vision ET la traduction d'une page.
 */
import { z } from 'zod';
import { type TargetLanguageTier } from '@manga/shared';
export declare const DEFAULT_MODEL_RECOMMENDED = "claude-sonnet-5-5";
export declare const DEFAULT_MODEL_BETA = "claude-haiku-5-5";
export declare const EFFORTS: readonly ["low", "medium", "high", "xhigh", "max"];
export type Effort = (typeof EFFORTS)[number];
export declare const DEFAULT_EFFORT_BETA: Effort;
export interface ModelRouting {
    recommended: string;
    beta: string;
    /** Effort envoyé (`output_config.effort`) aux appels du palier bêta. */
    effortBeta: Effort;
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
    /** Présent seulement pour le palier bêta : active le mode « coût minimal ». */
    effort?: Effort;
}
export declare function selectModel(targetLang: string | undefined, routing?: ModelRouting): ModelSelection;
export {};
