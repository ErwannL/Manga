import { describe, expect, it } from 'vitest';
import { MAX_REMEMBERED_FILES, loadSeriesChoice, normalizeChapter, saveSeriesChoice, seriesRequestFields } from '../src/series-choice.js';

const A = '3f0f7d0e-3c1a-4a54-9f55-0a2d2f1d9c11';
const B = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

function fakeStorage(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('série mémorisée par nom de fichier', () => {
  it('se retrouve à la réouverture du même fichier, pas pour un autre', () => {
    const st = fakeStorage();
    saveSeriesChoice(st, 'tome-1.cbz', { seriesId: A, chapter: '12' });
    saveSeriesChoice(st, 'tome-2.cbz', { seriesId: B });
    expect(loadSeriesChoice(st, 'tome-1.cbz')).toEqual({ seriesId: A, chapter: '12' });
    expect(loadSeriesChoice(st, 'tome-2.cbz')).toEqual({ seriesId: B });
    expect(loadSeriesChoice(st, 'autre.cbz')).toEqual({});
  });

  it('un choix vide efface l’entrée', () => {
    const st = fakeStorage();
    saveSeriesChoice(st, 'a.cbz', { seriesId: A });
    saveSeriesChoice(st, 'a.cbz', {});
    expect(loadSeriesChoice(st, 'a.cbz')).toEqual({});
  });

  it('ignore un stockage corrompu ou des valeurs invalides', () => {
    const st = fakeStorage();
    st.data.set('manga.mobile.seriesChoice', '{pas du json');
    expect(loadSeriesChoice(st, 'a.cbz')).toEqual({});
    st.data.set('manga.mobile.seriesChoice', JSON.stringify({ 'a.cbz': { s: 'pas-un-uuid', c: 'x/y' } }));
    expect(loadSeriesChoice(st, 'a.cbz')).toEqual({});
    expect(loadSeriesChoice(st, 'toString')).toEqual({});
  });

  it('garde les derniers fichiers seulement', () => {
    const st = fakeStorage();
    for (let i = 0; i < MAX_REMEMBERED_FILES + 5; i++) saveSeriesChoice(st, `f${i}.cbz`, { seriesId: A });
    expect(loadSeriesChoice(st, 'f0.cbz')).toEqual({});
    expect(loadSeriesChoice(st, `f${MAX_REMEMBERED_FILES + 4}.cbz`)).toEqual({ seriesId: A });
  });

  it('stockage qui lève : pas d’exception', () => {
    const broken = {
      getItem: (): string | null => {
        throw new Error('privé');
      },
      setItem: (): void => {
        throw new Error('privé');
      },
    };
    expect(() => saveSeriesChoice(broken, 'a', { seriesId: A })).not.toThrow();
    expect(loadSeriesChoice(broken, 'a')).toEqual({});
  });
});

describe('numéro de chapitre', () => {
  it('normalisé pour l’API (chapterId)', () => {
    expect(normalizeChapter(' 12 ')).toBe('12');
    expect(normalizeChapter('Ch 12.5')).toBe('Ch-12.5');
    expect(normalizeChapter('')).toBeUndefined();
    expect(normalizeChapter(undefined)).toBeUndefined();
    expect(normalizeChapter('12/3')).toBeUndefined();
    expect(normalizeChapter('x'.repeat(129))).toBeUndefined();
  });
});

describe('champs de requête', () => {
  it('seriesId et chapterId seulement quand ils sont choisis', () => {
    expect(seriesRequestFields({})).toEqual({});
    expect(seriesRequestFields({ seriesId: A })).toEqual({ seriesId: A });
    expect(seriesRequestFields({ seriesId: A, chapter: '3' })).toEqual({ seriesId: A, chapterId: '3' });
  });
});
