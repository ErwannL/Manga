import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AnthropicTranslator } from '../src/adapters/anthropic-translator.js';
import { AnthropicVisionAdapter } from '../src/adapters/anthropic-vision.js';
import { costOf } from '../src/adapters/anthropic-common.js';
import {
  DEFAULT_USD_EUR_RATE,
  MODEL_PRICES_USD,
  UnknownModelPricingError,
  resolvePricing,
  usdEurRate,
} from '../src/adapters/pricing.js';
import { createPipeline } from '../src/factory.js';
import { mockClient } from './helpers.js';

describe('grille tarifaire', () => {
  it('contient la grille officielle du 2026-12-09 (USD / M tokens)', () => {
    expect(MODEL_PRICES_USD).toEqual({
      'claude-sonnet-5-5': { inputUsdPerMTok: 2, outputUsdPerMTok: 10, cacheReadUsdPerMTok: 0.1 },
      'claude-haiku-5-5': { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5, cacheReadUsdPerMTok: 0.01 },
      'claude-opus-5-5': { inputUsdPerMTok: 4, outputUsdPerMTok: 20, cacheReadUsdPerMTok: 0.2 },
    });
  });

  it('convertit en micro-EUR avec le taux par défaut (0.92)', () => {
    expect(DEFAULT_USD_EUR_RATE).toBe(0.92);
    expect(resolvePricing('claude-sonnet-5-5', {})).toEqual({ inputMicroEurPerMTok: 1_840_000, outputMicroEurPerMTok: 9_200_000, cacheReadMicroEurPerMTok: 92_000 });
    expect(resolvePricing('claude-haiku-5-5', {})).toEqual({ inputMicroEurPerMTok: 92_000, outputMicroEurPerMTok: 460_000, cacheReadMicroEurPerMTok: 9_200 });
    expect(resolvePricing('claude-opus-5-5', {})).toEqual({ inputMicroEurPerMTok: 3_680_000, outputMicroEurPerMTok: 18_400_000, cacheReadMicroEurPerMTok: 184_000 });
  });

  it('applique USD_EUR_RATE', () => {
    expect(usdEurRate({ USD_EUR_RATE: '1' })).toBe(1);
    expect(resolvePricing('claude-sonnet-5-5', { USD_EUR_RATE: '1' })).toEqual({
      inputMicroEurPerMTok: 2_000_000,
      outputMicroEurPerMTok: 10_000_000,
      cacheReadMicroEurPerMTok: 100_000,
    });
    expect(() => usdEurRate({ USD_EUR_RATE: 'abc' })).toThrow(/USD_EUR_RATE/);
    expect(() => usdEurRate({ USD_EUR_RATE: '0' })).toThrow(/USD_EUR_RATE/);
  });

  it("modèle inconnu : erreur explicite, sauf surcharge par variables d'environnement", () => {
    expect(() => resolvePricing('claude-inconnu', {})).toThrow(UnknownModelPricingError);
    expect(() => resolvePricing('constructor', {})).toThrow(UnknownModelPricingError);
    expect(
      resolvePricing('claude-inconnu', {
        ANTHROPIC_PRICE_INPUT_USD_PER_MTOK: '1',
        ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK: '5',
        USD_EUR_RATE: '1',
      }),
    ).toEqual({ inputMicroEurPerMTok: 1_000_000, outputMicroEurPerMTok: 5_000_000 });
    expect(() => resolvePricing('claude-sonnet-5-5', { ANTHROPIC_PRICE_INPUT_USD_PER_MTOK: '1' })).toThrow(/ensemble/);
  });

  it("coût de la page ja de l'essai réel : 1502 / 349 tokens sur Sonnet 5.5", () => {
    const cost = costOf({ input_tokens: 1502, output_tokens: 349 }, 'claude-sonnet-5-5', resolvePricing('claude-sonnet-5-5', {}));
    // 1502 * 1.84 + 349 * 9.2 = 2763.68 + 3210.8 = 5974.48 -> 5975 micro-EUR
    expect(cost.costMicroEur).toBe(5975);
  });

  it('les adaptateurs et la fabrique refusent un modèle sans tarif', () => {
    const client = mockClient([]);
    expect(() => new AnthropicTranslator({ client, model: 'claude-inconnu' })).toThrow(UnknownModelPricingError);
    expect(() => new AnthropicVisionAdapter({ client, model: 'claude-inconnu' })).toThrow(UnknownModelPricingError);
    expect(() => createPipeline({ mode: 'real', client, model: 'claude-inconnu' })).toThrow(/Tarif inconnu/);
    expect(() => new AnthropicTranslator({ client, model: 'claude-haiku-5-5' })).not.toThrow();
  });

  it("recalcule le coût total de l'essai réel enregistré (docs/costs.md)", () => {
    const file = new URL('../fixtures/results/anthropic-fr.json', import.meta.url);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      pages: Array<{ usage: { inputTokens: number; outputTokens: number } }>;
    };
    const total = (model: string): number =>
      parsed.pages.reduce(
        (n, p) =>
          n +
          costOf({ input_tokens: p.usage.inputTokens, output_tokens: p.usage.outputTokens }, model, resolvePricing(model, {}))
            .costMicroEur,
        0,
      );
    expect(total('claude-sonnet-5-5')).toBe(25_629);
    expect(total('claude-haiku-5-5')).toBe(1_283);
  });
});
