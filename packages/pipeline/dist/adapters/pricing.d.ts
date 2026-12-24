import type { Pricing } from './anthropic-common.js';
/** Tarif d'un modèle, en USD par million de tokens. */
export interface UsdPrice {
    inputUsdPerMTok: number;
    outputUsdPerMTok: number;
    /** Lecture du cache de prompt ; absent : 10 % du prix d'entrée. */
    cacheReadUsdPerMTok?: number;
}
/**
 * Grille officielle Anthropic (page tarifs), relevée le 2026-12-09, en USD par million de tokens.
 * À mettre à jour à chaque changement de grille (mettre aussi à jour la date ici, dans .env.example et le README).
 */
export declare const PRICING_SOURCE_DATE = "2026-12-09";
export declare const MODEL_PRICES_USD: Readonly<Record<string, UsdPrice>>;
/** Taux USD -> EUR par défaut (indicatif, à ajuster via `USD_EUR_RATE`). */
export declare const DEFAULT_USD_EUR_RATE = 0.92;
export declare class UnknownModelPricingError extends Error {
    readonly model: string;
    constructor(model: string);
}
type Env = Readonly<Record<string, string | undefined>>;
/** Taux USD->EUR : `USD_EUR_RATE` ou défaut. */
export declare function usdEurRate(env?: Env): number;
/** Convertit un tarif USD/MTok en micro-EUR/MTok (entiers). */
export declare function toMicroEurPricing(price: UsdPrice, rate: number): Pricing;
/**
 * Tarif d'un modèle en micro-EUR/MTok. Priorité : surcharge d'environnement
 * (`ANTHROPIC_PRICE_INPUT_USD_PER_MTOK` + `ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK`, en USD), puis table.
 * Modèle absent de la table et sans surcharge : `UnknownModelPricingError`.
 */
export declare function resolvePricing(model: string, env?: Env): Pricing;
export {};
