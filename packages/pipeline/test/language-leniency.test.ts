import { describe, expect, it } from 'vitest';
import { StagedPipeline } from '../src/pipeline.js';
import { NoopCleaner, NoopLetterer } from '../src/adapters/noop.js';
import { isTargetLangTag, normalizeLangTag, toKnownLang } from '../src/langs.js';
import type { Bubble, BubbleDetector, OcrEngine, Translator } from '../src/types.js';
import { makePage } from './helpers.js';

const bubble = (id: string, x: number): Bubble => ({ id, bbox: { x, y: 0, width: 100, height: 100 }, readingOrder: 0 });

describe('langue source inattendue', () => {
  const detector: BubbleDetector = { detect: () => Promise.resolve([bubble('a', 0), bubble('b', 500)]) };

  it('les étiquettes sont normalisées, les langues inconnues acceptées', () => {
    expect(normalizeLangTag('FR-ca')).toBe('fr');
    expect(normalizeLangTag(42)).toBe('und');
    expect(normalizeLangTag('klingon!!')).toBe('und');
    expect(toKnownLang('es')).toBeUndefined();
    expect(toKnownLang('ko')).toBe('ko');
    expect(isTargetLangTag('fr', 'fr')).toBe(true);
    expect(isTargetLangTag('und', 'und')).toBe(false);
  });

  it('une région déjà dans la langue cible est conservée sans traduction ; les autres sont traduites', async () => {
    const asked: string[] = [];
    const ocr: OcrEngine = {
      recognize: (_p, b) =>
        Promise.resolve(b.map((x) => ({ bubbleId: x.id, text: `src-${x.id}`, sourceLang: 'ja' as const, detectedLang: x.id === 'a' ? 'fr' : 'es', confidence: 1 }))),
    };
    const translator: Translator = {
      translate: (req) => {
        asked.push(...req.items.map((i) => i.bubbleId));
        return Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: `fr-${i.text}`, targetLang: 'fr' as const })));
      },
    };
    const pipeline = new StagedPipeline({ detector, ocr, translator, cleaner: new NoopCleaner(), letterer: new NoopLetterer() });
    const res = await pipeline.processPage(makePage(0, { sourceLang: 'ja' }), { targetLang: 'fr', previousPages: [] });
    expect(asked).toEqual(['b']);
    expect(res.translations.find((t) => t.bubbleId === 'a')).toMatchObject({ status: 'untranslated', text: 'src-a' });
    expect(res.translations.find((t) => t.bubbleId === 'b')).toMatchObject({ text: 'fr-src-b' });
  });
});
