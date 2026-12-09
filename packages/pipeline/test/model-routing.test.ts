import { describe, expect, it } from 'vitest';
import { createPipeline, type PipelineConfig } from '../src/factory.js';
import { HAIKU_MIN_CACHEABLE_TOKENS, systemFor } from '../src/adapters/anthropic-common.js';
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
    expect(selectModel('fr')).toEqual({ tier: 'recommended', model: 'claude-sonnet-5-5' });
    expect(selectModel('es')).toEqual({ tier: 'beta', model: 'claude-haiku-5-5', effort: 'low' });
    expect(selectModel(undefined).model).toBe('claude-sonnet-5-5');
  });

  it('bêta : Haiku pour la vision ET la traduction, effort low, max_tokens resserré ; coût journalisé avec Haiku', async () => {
    const { client, costs } = await run('es');
    expect(client.calls).toHaveLength(2);
    for (const call of client.calls) {
      expect(call.model).toBe('claude-haiku-5-5');
      expect(call.output_config).toEqual({ effort: 'low' });
      expect(call).not.toHaveProperty('temperature');
      expect(call).not.toHaveProperty('thinking');
    }
    expect(client.calls[0]?.max_tokens).toBe(4096); // vision : nombre de bulles inconnu avant l'appel
    expect(client.calls[1]?.max_tokens).toBe(200 + 150 * 2); // traduction : selon le nombre de bulles
    expect(costs.map((c) => c.model)).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5']);
    // 1000 tokens entrée à 0,10 $ et 100 sortie à 0,50 $ par MTok, converti à 0,92
    expect(costs[0]?.costMicroEur).toBe(Math.ceil((1000 * 92_000 + 100 * 460_000) / 1_000_000));
  });

  it("recommandé : Sonnet, requêtes inchangées (pas d'output_config, max_tokens 4096, système en chaîne)", async () => {
    const { client, costs } = await run('fr');
    for (const call of client.calls) {
      expect(call.model).toBe('claude-sonnet-5-5');
      expect(call).not.toHaveProperty('output_config');
      expect(call.max_tokens).toBe(4096);
      expect(typeof call.system).toBe('string');
    }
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
  it('cache_control ephemeral seulement au-dessus du minimum cacheable, jamais hors mode lean', () => {
    const lean = { effort: 'low' as const, minCacheableTokens: HAIKU_MIN_CACHEABLE_TOKENS };
    const long = 'x'.repeat(HAIKU_MIN_CACHEABLE_TOKENS * 3);
    expect(systemFor(long, lean)).toEqual([{ type: 'text', text: long, cache_control: { type: 'ephemeral' } }]);
    expect(systemFor('court', lean)).toBe('court');
    expect(systemFor(long, undefined)).toBe(long);
  });

  it('les prompts actuels sont sous le minimum : aucun cache_control envoyé (documenté)', async () => {
    const { client } = await run('es');
    for (const call of client.calls) expect(typeof call.system).toBe('string');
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
