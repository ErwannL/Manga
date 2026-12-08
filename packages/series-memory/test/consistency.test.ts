import { beforeEach, describe, expect, it } from 'vitest';
import { InMemorySeriesMemoryStore, SeriesMemoryService } from '../src/index.js';

let memory: SeriesMemoryService;

beforeEach(async () => {
  const store = new InMemorySeriesMemoryStore();
  await store.upsertSeries({ id: 's', name: 'S' });
  await store.upsertGlossaryEntry({
    seriesId: 's',
    sourceTerm: '霊力',
    translations: { fr: 'puissance spirituelle' },
    locked: true,
    avoid: { fr: ['énergie spirituelle', 'reiryoku'] },
  });
  await store.upsertGlossaryEntry({ seriesId: 's', sourceTerm: '先輩', translations: { fr: 'senpai' } });
  memory = new SeriesMemoryService({ store, seriesId: 's' });
});

const item = (id: string, source: string, target: string) => ({ id, source, target });

describe('ConsistencyChecker', () => {
  it('ne signale rien quand le terme imposé est présent', async () => {
    const r = await memory.enforce({ targetLang: 'fr', items: [item('a', '霊力が', 'La puissance spirituelle monte')] });
    expect(r.warnings).toEqual([]);
  });

  it('terme non verrouillé : avertissement, texte inchangé', async () => {
    const r = await memory.enforce({ targetLang: 'fr', items: [item('a', '先輩！', 'Aîné !')] });
    expect(r.warnings).toEqual([{ itemId: 'a', term: '先輩', expected: 'senpai', locked: false, resolution: 'warned' }]);
    expect(r.items[0]?.target).toBe('Aîné !');
  });

  it('terme verrouillé : correction par remplacement des rendus proscrits', async () => {
    const r = await memory.enforce({ targetLang: 'fr', items: [item('a', '霊力が', 'Ton Énergie spirituelle est forte')] });
    expect(r.items[0]?.target).toBe('Ton puissance spirituelle est forte');
    expect(r.warnings[0]).toMatchObject({ locked: true, resolution: 'replaced' });
  });

  it('terme verrouillé : re-traduction ciblée avec les termes imposés', async () => {
    let hintsSeen: string[] = [];
    const r = await memory.enforce({
      targetLang: 'fr',
      items: [item('a', '霊力が', 'La force mystique'), item('b', 'x', 'y')],
      retranslate: (ids, hints) => {
        expect(ids).toEqual(['a']);
        hintsSeen = hints.map((h) => h.target);
        return Promise.resolve([{ id: 'a', text: 'La puissance spirituelle' }]);
      },
    });
    expect(hintsSeen).toEqual(['puissance spirituelle']);
    expect(r.items[0]?.target).toBe('La puissance spirituelle');
    expect(r.items[1]?.target).toBe('y');
    expect(r.warnings[0]?.resolution).toBe('retranslated');
  });

  it('re-traduction ratée ou en erreur : repli sur le remplacement, sinon non résolu', async () => {
    const failing = await memory.enforce({
      targetLang: 'fr',
      items: [item('a', '霊力が', 'reiryoku')],
      retranslate: () => Promise.reject(new Error('boom')),
    });
    expect(failing.warnings[0]?.resolution).toBe('replaced');
    expect(failing.items[0]?.target).toBe('puissance spirituelle');

    const unknown = await memory.enforce({
      targetLang: 'fr',
      items: [item('a', '霊力が', 'la force mystique')],
      retranslate: () => Promise.resolve([{ id: 'a', text: 'encore autre chose' }]),
    });
    expect(unknown.warnings[0]?.resolution).toBe('unresolved');
  });

  it('check ne modifie rien', async () => {
    const issues = await memory.checker.check('fr', [item('a', '霊力', 'force')]);
    expect(issues).toHaveLength(1);
  });
});
