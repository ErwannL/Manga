import { describe, expect, it } from 'vitest';
import { AnthropicTranslator } from '../src/adapters/anthropic-translator.js';
import { AnthropicVisionAdapter } from '../src/adapters/anthropic-vision.js';
import { PipelineOutputError, extractFirstJsonObject, parseJsonResponse, removeTrailingCommas } from '../src/adapters/anthropic-common.js';
import type { CostReport } from '../src/types.js';
import { makePage, mockClient } from './helpers.js';

const good = { bubbles: [{ id: 'b1', bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, text: 'abc', lang: 'en', confidence: 0.9 }] };
const goodJson = JSON.stringify(good);
const resp = (text: string): Parameters<typeof parseJsonResponse>[0] => ({ content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } });

describe('analyse JSON tolérante', () => {
  it('clôtures, texte autour, virgules finales', () => {
    expect(parseJsonResponse(resp('```json\n{"a":[1,2,],}\n```'))).toEqual({ a: [1, 2] });
    expect(parseJsonResponse(resp('Voici le résultat : {"a":{"b":"x}"}} Bonne journée'))).toEqual({ a: { b: 'x}' } });
    expect(parseJsonResponse(resp('{"a":"1,]"  ,}'))).toEqual({ a: '1,]' });
  });
  it('ne touche pas aux virgules dans les chaînes', () => {
    expect(removeTrailingCommas('{"t":"a,}"}')).toBe('{"t":"a,}"}');
    expect(extractFirstJsonObject('x {"a":"\\"}"} y')).toBe('{"a":"\\"}"}');
  });
  it('illisible : PipelineOutputError', () => {
    expect(() => parseJsonResponse(resp('pas de json'))).toThrow(PipelineOutputError);
    expect(() => parseJsonResponse(resp('{"a":'))).toThrow(PipelineOutputError);
  });
});

describe('vision : JSON invalide', () => {
  it('réparé sans nouvel appel (virgule finale, texte autour)', async () => {
    const client = mockClient([{ text: `Voilà : ${goodJson.replace('"confidence":0.9}', '"confidence":0.9,}')}` }]);
    const adapter = new AnthropicVisionAdapter({ client });
    expect(await adapter.detect(makePage(0))).toHaveLength(1);
    expect(client.calls).toHaveLength(1);
  });

  it('illisible : un seul nouvel essai avec un rappel, sur la même demande ; les deux appels sont journalisés', async () => {
    const costs: CostReport[] = [];
    const client = mockClient([
      { text: 'Voici les textes : abc', input: 1000, output: 500 },
      { text: goodJson, input: 1000, output: 100 },
    ]);
    const adapter = new AnthropicVisionAdapter({ client, onCost: (c) => void costs.push(c) });
    expect(await adapter.detect(makePage(0))).toHaveLength(1);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]?.max_tokens).toBe(client.calls[0]?.max_tokens);
    expect(JSON.stringify(client.calls[1]?.messages)).toContain('RAPPEL');
    // Jamais de demande réduite : elle ferait oublier des répliques.
    expect(JSON.stringify(client.calls[1]?.messages)).not.toMatch(/régions les plus nettes|périmètre réduit/);
    expect(JSON.stringify(client.calls[0]?.messages)).not.toContain('RAPPEL');
    expect(costs).toHaveLength(2);
  });

  const region = (id: string, y: number): string => JSON.stringify({ id, kind: 'free_text', text_box: [100, y, 400, y + 60], text: `ligne ${id}`, lang: 'en' });

  it('réponse coupée en route : même demande avec plus de place, sans rappel', async () => {
    const client = mockClient([
      { text: `{"regions":[${region('r1', 100)},{"id":"r2","ki`, stop: 'max_tokens' },
      { text: `{"regions":[${region('r1', 100)},${region('r2', 300)}]}` },
    ]);
    expect(await new AnthropicVisionAdapter({ client }).detect(makePage(0))).toHaveLength(2);
    expect(client.calls[1]?.max_tokens).toBeGreaterThan(client.calls[0]?.max_tokens ?? 0);
    expect(client.calls[1]?.messages).toEqual(client.calls[0]?.messages);
  });

  it('encore coupée : les régions déjà écrites en entier sont gardées (les plus nombreuses des deux essais)', async () => {
    const client = mockClient([
      { text: `{"regions":[${region('r1', 100)},${region('r2', 300)},{"id":"r3","text":"a}`, stop: 'max_tokens' },
      { text: `{"regions":[${region('r1', 100)},{"id":"r2"`, stop: 'max_tokens' },
    ]);
    const adapter = new AnthropicVisionAdapter({ client });
    expect((await adapter.detect(makePage(0))).map((b) => b.id)).toEqual(['r1', 'r2']);
    expect(client.calls).toHaveLength(2);
  });

  it('refus du modèle : erreur tout de suite, sans payer un second appel identique', async () => {
    const client = mockClient([{ text: '', stop: 'refusal' }, { text: goodJson }]);
    const err = await new AnthropicVisionAdapter({ client }).detect(makePage(0)).catch((e: unknown) => e);
    expect((err as PipelineOutputError).code).toBe('PIPELINE_BAD_OUTPUT');
    expect(client.calls).toHaveLength(1);
  });

  it('toujours invalide : PIPELINE_BAD_OUTPUT, exactement 2 appels, 2 coûts, pas de boucle', async () => {
    const costs: CostReport[] = [];
    const client = mockClient([{ text: 'désolé' }, { text: 'encore désolé' }, { text: goodJson }]);
    const adapter = new AnthropicVisionAdapter({ client, onCost: (c) => void costs.push(c) });
    const err = await adapter.detect(makePage(0)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PipelineOutputError);
    expect((err as PipelineOutputError).code).toBe('PIPELINE_BAD_OUTPUT');
    expect(client.calls).toHaveLength(2);
    expect(costs).toHaveLength(2);
  });

  it('JSON valide mais schéma faux : pas de nouvel essai', async () => {
    const client = mockClient([{ text: '{"bubbles":[{"id":"b"}]}' }, { text: goodJson }]);
    const adapter = new AnthropicVisionAdapter({ client });
    await expect(adapter.detect(makePage(0))).rejects.toBeInstanceOf(PipelineOutputError);
    expect(client.calls).toHaveLength(1);
  });
});

describe('traducteur : JSON invalide', () => {
  const request = {
    page: makePage(0),
    items: [{ bubbleId: 'b1', text: 'abc', sourceLang: 'en' as const }],
    context: { targetLang: 'fr' as const, previousPages: [] },
  };
  it('un seul nouvel essai puis PIPELINE_BAD_OUTPUT', async () => {
    const client = mockClient([{ text: '{"translations":[' }, { text: 'non' }, { text: '{"translations":[{"bubbleId":"b1","text":"x"}]}' }]);
    const err = await new AnthropicTranslator({ client }).translate(request).catch((e: unknown) => e);
    expect((err as PipelineOutputError).code).toBe('PIPELINE_BAD_OUTPUT');
    expect(client.calls).toHaveLength(2);
  });
  it('réussit au nouvel essai', async () => {
    const client = mockClient([{ text: 'non' }, { text: '{"translations":[{"bubbleId":"b1","text":"x"}]}' }]);
    const out = await new AnthropicTranslator({ client }).translate(request);
    expect(out[0]?.text).toBe('x');
    expect(client.calls).toHaveLength(2);
  });
});
