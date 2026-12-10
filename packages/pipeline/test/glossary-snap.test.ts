import { describe, expect, it } from 'vitest';
import { snapOcrToGlossary } from '../src/glossary-snap.js';
import { StagedPipeline } from '../src/pipeline.js';
import { NoopCleaner } from '../src/adapters/noop.js';
import { NoopLetterer } from '../src/adapters/noop.js';
import type { Bubble, OcrResult, SeriesMemory, SeriesMemoryEntry } from '../src/types.js';
import { makePage } from './helpers.js';

const ocr = (text: string, id = 'b1'): OcrResult => ({ bubbleId: id, text, sourceLang: 'ko', confidence: 0.9 });
const gloss = (...sources: string[]): SeriesMemoryEntry[] => sources.map((source) => ({ source, target: 'x' }));

describe('snapOcrToGlossary : confusions d’OCR proches du glossaire', () => {
  it('사세… → 사제… (bulle réduite au terme), correction consignée', () => {
    const [r] = snapOcrToGlossary([ocr('사세…')], gloss('사제'));
    expect(r?.text).toBe('사제…');
    expect(r?.corrections).toEqual([{ from: '사세', to: '사제', reason: 'glossary' }]);
  });

  it('terme de 3 caractères : corrigé dans une phrase, particule conservée', () => {
    expect(snapOcrToGlossary([ocr('대마도세가 왔다')], gloss('대마법사'))[0]?.corrections).toBeUndefined(); // 2 confusions
    const [r2] = snapOcrToGlossary([ocr('대마법세가 왔다')], gloss('대마법사'));
    expect(r2?.text).toBe('대마법사가 왔다');
    expect(r2?.corrections?.[0]).toMatchObject({ from: '대마법세', to: '대마법사' });
  });

  it('insertion / suppression d’un caractère', () => {
    expect(snapOcrToGlossary([ocr('대마법')], gloss('대마법사'))[0]?.text).toBe('대마법사');
    // le terme exact est déjà présent : jamais « corrigé »
    expect(snapOcrToGlossary([ocr('대마법사사')], gloss('대마법사'))[0]?.corrections).toBeUndefined();
  });

  it('CJK (han) : 魔王城 / 魔玉城', () => {
    expect(snapOcrToGlossary([{ ...ocr('魔玉城'), sourceLang: 'zh' }], gloss('魔王城'))[0]?.text).toBe('魔王城');
  });

  it('un terme de 2 caractères n’est pas corrigé au milieu d’une phrase (사과 ≠ 사제)', () => {
    expect(snapOcrToGlossary([ocr('사과 먹을래?')], gloss('사제'))[0]?.corrections).toBeUndefined();
    expect(snapOcrToGlossary([ocr('사과')], gloss('사제'))[0]?.text).toBe('사제'); // bulle réduite au mot : voulu (distance 1)
  });

  it('texte déjà exact, distance ≥ 2, terme trop court ou non CJK : inchangé', () => {
    for (const [text, term] of [['사제…', '사제'], ['사부님', '사제'], ['abc', 'abd'], ['가', '나']] as const) {
      const [r] = snapOcrToGlossary([ocr(text)], gloss(term));
      expect(r?.corrections, `${text} / ${term}`).toBeUndefined();
      expect(r?.text).toBe(text);
    }
  });

  it('ambigu (deux termes à distance 1) : on ne devine pas ; fenêtre égale à un autre terme : intacte', () => {
    expect(snapOcrToGlossary([ocr('사세')], gloss('사제', '사세아'))[0]?.corrections).toBeUndefined();
    expect(snapOcrToGlossary([ocr('사세')], gloss('사제', '사세'))[0]?.corrections).toBeUndefined();
  });

  it('sans glossaire : même tableau', () => {
    const input = [ocr('사세')];
    expect(snapOcrToGlossary(input, [])).toBe(input);
  });
});

describe('pipeline : correction post-OCR avec mémoire de série', () => {
  const bubble: Bubble = { id: 'b1', bbox: { x: 0, y: 0, width: 10, height: 10 }, readingOrder: 0 };
  const build = (series: SeriesMemory, seenTexts: string[]) =>
    new StagedPipeline({
      detector: { detect: () => Promise.resolve([bubble]) },
      ocr: { recognize: () => Promise.resolve([ocr('사세…')]) },
      translator: {
        translate: (req) => {
          seenTexts.push(...req.items.map((i) => i.text));
          return Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: 'Maître…', targetLang: 'fr' as const })));
        },
      },
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    }, { series });

  it('le traducteur reçoit le terme corrigé ; la correction figure dans le résultat (sourceTerms)', async () => {
    const seen: string[] = [];
    const series: SeriesMemory = { recall: () => Promise.resolve([]), sourceTerms: () => Promise.resolve(['사제']) };
    const res = await build(series, seen).processPage(makePage(0, { sourceLang: 'ko' }), { targetLang: 'fr', previousPages: [] });
    expect(seen).toEqual(['사제…']);
    expect(res.ocr[0]?.corrections).toEqual([{ from: '사세', to: '사제', reason: 'glossary' }]);
  });

  it('repli sur recall quand sourceTerms n’existe pas', async () => {
    const seen: string[] = [];
    const series: SeriesMemory = { recall: () => Promise.resolve(gloss('사제')) };
    const res = await build(series, seen).processPage(makePage(0, { sourceLang: 'ko' }), { targetLang: 'fr', previousPages: [] });
    expect(res.ocr[0]?.text).toBe('사제…');
  });

  it('sans mémoire de série : texte tel que lu', async () => {
    const seen: string[] = [];
    const p = build({ recall: () => Promise.resolve([]) }, seen);
    const res = await p.processPage(makePage(0), { targetLang: 'fr', previousPages: [] });
    expect(res.ocr[0]?.corrections).toBeUndefined();
    expect(seen).toEqual(['사세…']);
  });
});
