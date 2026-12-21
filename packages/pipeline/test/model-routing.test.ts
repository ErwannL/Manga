import { describe, expect, it } from 'vitest';
import { createPipeline, type PipelineConfig } from '../src/factory.js';
import { MAX_OUTPUT_TOKENS, MIN_CACHEABLE_TOKENS, costOf, systemFor } from '../src/adapters/anthropic-common.js';
import { DEFAULT_MODEL_ROUTING, parseModelRouting, selectModel, tierOf } from '../src/models.js';
import type { CostReport } from '../src/types.js';
import { makePage, mockClient } from './helpers.js';

const vision = JSON.stringify({
  bubbles: [
    { id: 'b1', bbox: { x: 0.5, y: 0.1, width: 0.2, height: 0.1 }, text: 'こんにちは', lang: 'ja', confidence: 0.97 },
    { id: 'b2', bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, text: '元気?', lang: 'ja', confidence: 0.9 },
  ],
});
const translation = JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Hola' }, { bubbleId: 'b2', text: '¿Qué tal?' }] });

async function run(targetLang: 'fr' | 'es', extra: PipelineConfig = {}) {
  const client = mockClient([
    { text: vision, input: 1000, output: 100 },
    { text: translation, input: 500, output: 50 },
  ]);
  const costs: CostReport[] = [];
  const pipeline = createPipeline({ mode: 'real', client, targetLang, onCost: (r) => void costs.push(r), ...extra });
  await pipeline.processPage(makePage(0), { targetLang, previousPages: [] });
  return { client, costs };
}

describe('routage du modèle par palier de langue (carte 266)', () => {
  it('tierOf / selectModel : fr et en recommandés, es bêta avec effort low', () => {
    expect(tierOf('fr')).toBe('recommended');
    expect(tierOf('en')).toBe('recommended');
    expect(tierOf('es')).toBe('beta');
    expect(tierOf('ja')).toBe('beta');
    expect(selectModel('fr')).toEqual({ tier: 'recommended', model: 'claude-sonnet-5-5', effort: { reading: 'low', translation: 'medium' } });
    expect(selectModel('es')).toEqual({ tier: 'beta', model: 'claude-haiku-5-5', effort: { reading: 'low', translation: 'low' } });
    expect(selectModel(undefined).model).toBe('claude-sonnet-5-5');
  });

  it('bêta : Haiku pour la vision ET la traduction, effort low ; coût journalisé avec Haiku', async () => {
    const { client, costs } = await run('es');
    expect(client.calls).toHaveLength(2);
    for (const call of client.calls) {
      expect(call.model).toBe('claude-haiku-5-5');
      expect(call.output_config).toEqual({ effort: 'low' });
      expect(call).not.toHaveProperty('temperature');
      expect(call).not.toHaveProperty('thinking');
    }
    // Le raisonnement est décompté de max_tokens : la place est large pour les deux étapes.
    for (const call of client.calls) expect(call.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    expect(costs.map((c) => c.model)).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5']);
    // 1000 tokens entrée à 0,10 $ et 100 sortie à 0,50 $ par MTok, converti à 0,92
    expect(costs[0]?.costMicroEur).toBe(Math.ceil((1000 * 92_000 + 100 * 460_000) / 1_000_000));
  });

  it("recommandé : Sonnet, effort explicite par étape (low pour lire, medium pour traduire)", async () => {
    const { client, costs } = await run('fr');
    for (const call of client.calls) {
      expect(call.model).toBe('claude-sonnet-5-5');
      expect(call.max_tokens).toBe(MAX_OUTPUT_TOKENS);
      expect(call).not.toHaveProperty('thinking');
    }
    expect(client.calls.map((c) => c.output_config)).toEqual([{ effort: 'low' }, { effort: 'medium' }]);
    expect(costs.map((c) => c.model)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5']);
  });

  it('routage personnalisé et surcharge explicite du modèle', async () => {
    const routing = { ...DEFAULT_MODEL_ROUTING, beta: 'claude-opus-5-5', effortBeta: 'medium' as const };
    const a = await run('es', { modelRouting: routing });
    expect(a.client.calls[0]?.model).toBe('claude-opus-5-5');
    expect(a.client.calls[0]?.output_config).toEqual({ effort: 'medium' });
    const b = await run('es', { model: 'claude-sonnet-5-5' });
    expect(b.client.calls[0]?.model).toBe('claude-sonnet-5-5');
    expect(b.costs[0]?.model).toBe('claude-sonnet-5-5');
  });
});

describe('cache du prompt système', () => {
  it('cache_control ephemeral dès le minimum cacheable du fournisseur', () => {
    const long = 'x'.repeat(MIN_CACHEABLE_TOKENS * 3);
    expect(systemFor(long)).toEqual([{ type: 'text', text: long, cache_control: { type: 'ephemeral' } }]);
    expect(systemFor('court')).toBe('court');
  });

  it('les prompts de lecture et de traduction sont mis en cache pour les deux paliers', async () => {
    for (const lang of ['es', 'fr'] as const) {
      const { client } = await run(lang);
      for (const call of client.calls) expect(call.system).toEqual([expect.objectContaining({ cache_control: { type: 'ephemeral' } })]);
    }
  });

  it('coût : écriture du cache à 1,25 fois le prix, relecture au tarif du modèle, tokens tous comptés', () => {
    const usage = { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 2000, cache_read_input_tokens: 4000 };
    const pricing = { inputMicroEurPerMTok: 2_000_000, outputMicroEurPerMTok: 10_000_000 };
    expect(costOf(usage, 'm', { ...pricing, cacheReadMicroEurPerMTok: 100_000 })).toMatchObject({
      inputUnits: 7000,
      costMicroEur: 2000 + 5000 + 400 + 1000,
    });
    // Tarif de relecture inconnu : 10 % du prix d'entrée.
    expect(costOf(usage, 'm', pricing).costMicroEur).toBe(2000 + 5000 + 800 + 1000);
  });
});

describe('parseModelRouting (validation zod)', () => {
  it('défauts, valeurs vides ignorées, surcharges valides', () => {
    expect(parseModelRouting({})).toEqual(DEFAULT_MODEL_ROUTING);
    expect(parseModelRouting({ ANTHROPIC_MODEL_BETA: '' })).toEqual(DEFAULT_MODEL_ROUTING);
    expect(parseModelRouting({ ANTHROPIC_MODEL_BETA: 'claude-opus-5-5', ANTHROPIC_EFFORT_BETA: 'high' })).toMatchObject({
      beta: 'claude-opus-5-5',
      effortBeta: 'high',
    });
  });

  it('modèle absent de la table de tarifs : erreur, sauf surcharge de tarif', () => {
    expect(() => parseModelRouting({ ANTHROPIC_MODEL_BETA: 'claude-inconnu' })).toThrow(/ANTHROPIC_MODEL_BETA.*claude-inconnu/);
    expect(() => parseModelRouting({ ANTHROPIC_MODEL_RECOMMENDED: 'claude-inconnu' })).toThrow(/ANTHROPIC_MODEL_RECOMMENDED/);
    expect(
      parseModelRouting({
        ANTHROPIC_MODEL_BETA: 'claude-inconnu',
        ANTHROPIC_PRICE_INPUT_USD_PER_MTOK: '1',
        ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK: '2',
      }).beta,
    ).toBe('claude-inconnu');
  });

  it('effort invalide : erreur', () => {
    expect(() => parseModelRouting({ ANTHROPIC_EFFORT_BETA: 'turbo' })).toThrow(/ANTHROPIC_EFFORT_BETA/);
  });
});
