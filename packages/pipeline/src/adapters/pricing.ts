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
export const PRICING_SOURCE_DATE = '2026-12-09';
export const MODEL_PRICES_USD: Readonly<Record<string, UsdPrice>> = {
  'claude-sonnet-5-5': { inputUsdPerMTok: 2, outputUsdPerMTok: 10, cacheReadUsdPerMTok: 0.1 },
  'claude-haiku-5-5': { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5, cacheReadUsdPerMTok: 0.01 },
  'claude-opus-5-5': { inputUsdPerMTok: 4, outputUsdPerMTok: 20, cacheReadUsdPerMTok: 0.2 },
};

/** Taux USD -> EUR par défaut (indicatif, à ajuster via `USD_EUR_RATE`). */
export const DEFAULT_USD_EUR_RATE = 0.92;

export class UnknownModelPricingError extends Error {
  constructor(readonly model: string) {
    super(
      `Tarif inconnu pour le modèle « ${model} » : ajoutez-le à MODEL_PRICES_USD ou définissez ` +
        'ANTHROPIC_PRICE_INPUT_USD_PER_MTOK et ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK',
    );
    this.name = 'UnknownModelPricingError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

function positiveNumber(env: Env, name: string): number | undefined {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} doit être un nombre strictement positif (reçu « ${raw} »)`);
  return n;
}

/** Taux USD->EUR : `USD_EUR_RATE` ou défaut. */
export function usdEurRate(env: Env = process.env): number {
  return positiveNumber(env, 'USD_EUR_RATE') ?? DEFAULT_USD_EUR_RATE;
}

/** Convertit un tarif USD/MTok en micro-EUR/MTok (entiers). */
export function toMicroEurPricing(price: UsdPrice, rate: number): Pricing {
  return {
    inputMicroEurPerMTok: Math.round(price.inputUsdPerMTok * rate * 1_000_000),
    outputMicroEurPerMTok: Math.round(price.outputUsdPerMTok * rate * 1_000_000),
    ...(price.cacheReadUsdPerMTok === undefined ? {} : { cacheReadMicroEurPerMTok: Math.round(price.cacheReadUsdPerMTok * rate * 1_000_000) }),
  };
}

/**
 * Tarif d'un modèle en micro-EUR/MTok. Priorité : surcharge d'environnement
 * (`ANTHROPIC_PRICE_INPUT_USD_PER_MTOK` + `ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK`, en USD), puis table.
 * Modèle absent de la table et sans surcharge : `UnknownModelPricingError`.
 */
export function resolvePricing(model: string, env: Env = process.env): Pricing {
  const rate = usdEurRate(env);
  const input = positiveNumber(env, 'ANTHROPIC_PRICE_INPUT_USD_PER_MTOK');
  const output = positiveNumber(env, 'ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK');
  if (input !== undefined || output !== undefined) {
    if (input === undefined || output === undefined) {
      throw new Error('Définissez ANTHROPIC_PRICE_INPUT_USD_PER_MTOK et ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK ensemble');
    }
    return toMicroEurPricing({ inputUsdPerMTok: input, outputUsdPerMTok: output }, rate);
  }
  const price = Object.hasOwn(MODEL_PRICES_USD, model) ? MODEL_PRICES_USD[model] : undefined;
  if (!price) throw new UnknownModelPricingError(model);
  return toMicroEurPricing(price, rate);
}
