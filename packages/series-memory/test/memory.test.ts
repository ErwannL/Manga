import { beforeEach, describe, expect, it } from 'vitest';
import { InMemorySeriesMemoryStore, SeriesMemoryService } from '../src/index.js';

let store: InMemorySeriesMemoryStore;
let memory: SeriesMemoryService;

beforeEach(async () => {
  store = new InMemorySeriesMemoryStore();
  await store.upsertSeries({ id: 's1', name: 'Test', sourceLang: 'ja' });
  await store.upsertSeries({ id: 's2', name: 'Autre' });
  memory = new SeriesMemoryService({ store, seriesId: 's1' });
});

describe('store en mémoire', () => {
  it('valide les entrées et isole les séries', async () => {
    await expect(store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: '', translations: {} })).rejects.toThrow();
    await expect(store.upsertGlossaryEntry({ seriesId: 'inconnue', sourceTerm: 'a', translations: {} })).rejects.toThrow(/inconnue/);
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'a', translations: { fr: 'A' } });
    expect(await store.listGlossary('s1')).toHaveLength(1);
    expect(await store.listGlossary('s2')).toHaveLength(0);
  });

  it('un terme est unique par série (casse ignorée) : la réinsertion met à jour', async () => {
    const a = await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'Ken', translations: { fr: 'Ken' } });
    const b = await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'KEN', translations: { fr: 'Kenji' }, locked: true });
    expect(b.id).toBe(a.id);
    const all = await store.listGlossary('s1');
    expect(all).toHaveLength(1);
    expect(all[0]?.translations.fr).toBe('Kenji');
  });

  it('supprime en cascade et ne supprime que dans la bonne série', async () => {
    const g = await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'a', translations: { fr: 'A' } });
    expect(await store.deleteGlossaryEntry('s2', g.id)).toBe(false);
    expect(await store.deleteSeries('s1')).toBe(true);
    expect(await store.listGlossary('s1')).toHaveLength(0);
    expect(await store.getSeries('s1')).toBeUndefined();
  });
});

describe('recall', () => {
  it('renvoie les termes présents, insensible à la casse, avec frontières de mot', async () => {
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'Chakra', translations: { fr: 'Chakra' } });
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'Ken', translations: { fr: 'Ken-san' } });
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: '魔法', translations: { fr: 'magie' } });
    const out = await memory.recall({ sourceLang: 'ja', targetLang: 'fr', texts: ['le CHAKRA monte', 'a token', '強い魔法だ'] });
    expect(out.map((e) => e.source).sort()).toEqual(['Chakra', '魔法'].sort());
  });

  it('ignore les termes sans traduction dans la langue cible', async () => {
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'Aura', translations: { en: 'Aura' } });
    expect(await memory.recall({ targetLang: 'fr', texts: ['Aura'] })).toEqual([]);
  });

  it('reconnaît les personnages par nom et par alias, avec leurs notes de ton', async () => {
    await store.upsertCharacter({
      seriesId: 's1',
      sourceName: 'タクミ',
      names: { fr: 'Takumi' },
      aliases: ['タク'],
      register: 'tutoiement',
      verbalTics: ['dattebayo'],
    });
    const out = await memory.recall({ targetLang: 'fr', texts: ['タク、行くぞ'] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: 'タク', target: 'Takumi' });
    expect(out[0]?.note).toContain('tutoiement');
    expect(out[0]?.note).toContain('dattebayo');
  });

  it("n'injecte que les entrées de la langue cible (glossaire, expressions, personnages)", async () => {
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: '霊力', translations: { fr: 'énergie spirituelle', en: 'spirit power' }, locked: true });
    await store.upsertExpression({ seriesId: 's1', source: 'やれやれ', renderings: { fr: 'Pfff' } });
    await store.upsertCharacter({ seriesId: 's1', sourceName: 'タクミ', names: { fr: 'Takumi' }, register: 'tutoiement' });
    const texts = ['霊力 やれやれ タクミ'];
    const targets = async (lang: string): Promise<string[]> => (await memory.recall({ targetLang: lang, texts })).map((e) => e.target);
    expect(await targets('fr')).toEqual(expect.arrayContaining(['énergie spirituelle', 'Pfff', 'Takumi']));
    expect(await targets('en')).toEqual(expect.arrayContaining(['spirit power', 'タクミ']));
    expect(await targets('en')).not.toContain('énergie spirituelle');
    // Langue sans aucune entrée (ni nom de personnage traduit) : rien n'est injecté.
    expect(await targets('es')).toEqual([]);
    expect(await targets('ja')).toEqual([]);
  });

  it('inclut les expressions récurrentes', async () => {
    await store.upsertExpression({ seriesId: 's1', source: 'やれやれ', renderings: { fr: 'Pfff, quelle galère' } });
    expect((await memory.recall({ targetLang: 'fr', texts: ['やれやれ…'] }))[0]?.target).toBe('Pfff, quelle galère');
  });

  it('est borné en nombre et en taille, les termes verrouillés passent en premier', async () => {
    for (let i = 0; i < 10; i++) {
      await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: `term${i}`, translations: { fr: `T${i}` }, locked: i === 9 });
    }
    const texts = [Array.from({ length: 10 }, (_, i) => `term${i}`).join(' ')];
    const small = new SeriesMemoryService({ store, seriesId: 's1', maxEntries: 3 });
    const out = await small.recall({ targetLang: 'fr', texts });
    expect(out).toHaveLength(3);
    expect(out[0]?.source).toBe('term9');
    const tiny = new SeriesMemoryService({ store, seriesId: 's1', maxChars: 40 });
    const total = (await tiny.recall({ targetLang: 'fr', texts })).reduce((n, e) => n + e.source.length + e.target.length + (e.note?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(40);
  });
});

describe('learn', () => {
  it('propose des candidats répétés et inconnus sans rien enregistrer', async () => {
    await store.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'チャクラ', translations: { fr: 'chakra' } });
    const out = await memory.learn(['チャクラとカイザー', 'カイザーが来た', 'Zorg arrive. Il voit Zorg.']);
    expect(out.map((c) => c.term).sort()).toEqual(['Zorg', 'カイザー'].sort());
    expect(await store.listGlossary('s1')).toHaveLength(1);
  });
});
