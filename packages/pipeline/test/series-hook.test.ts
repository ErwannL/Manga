import { describe, expect, it } from 'vitest';
import { createPipeline } from '../src/factory.js';
import type { SeriesMemory } from '../src/types.js';
import { makePage } from './helpers.js';

describe('option series de createPipeline', () => {
  it('appelle enforce après la traduction et applique les corrections + avertissements', async () => {
    const seen: string[] = [];
    const series: SeriesMemory = {
      recall: () => Promise.resolve([]),
      enforce: (input) => {
        seen.push(...input.items.map((i) => i.id));
        return Promise.resolve({
          items: input.items.map((i) => ({ id: i.id, target: 'CORRIGÉ' })),
          warnings: [{ itemId: 'b1', term: 'x', expected: 'y', locked: true, resolution: 'replaced' }],
        });
      },
    };
    const pipeline = createPipeline({ mode: 'fake', series });
    const [res] = await pipeline.processChapter([makePage(0)], { targetLang: 'fr' });
    expect(seen.length).toBeGreaterThan(0);
    expect(res?.translations.every((t) => t.text === 'CORRIGÉ')).toBe(true);
    expect(res?.warnings).toHaveLength(1);
  });

  it('sans option series, le résultat est inchangé (pas de champ warnings)', async () => {
    const [res] = await createPipeline({ mode: 'fake' }).processChapter([makePage(0)], { targetLang: 'fr' });
    expect(res?.warnings).toBeUndefined();
  });
});
