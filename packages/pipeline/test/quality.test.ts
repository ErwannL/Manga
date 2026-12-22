import { describe, expect, it } from 'vitest';
import { AnthropicVisionAdapter, legacyStyle, normalizeVisionRaw } from '../src/adapters/anthropic-vision.js';
import { resizedSize, visionLimits } from '../src/adapters/vision-size.js';
import { createPipeline } from '../src/factory.js';
import { translateComplete } from '../src/pipeline.js';
import type { TranslateRequest, Translation, Translator } from '../src/types.js';
import { makePage, mockClient } from './helpers.js';

const compact = JSON.stringify({
  regions: [
    { id: 'r1', kind: 'bubble', shape: 'jagged', voice: 'demonic', box: [0.1, 0.1, 0.4, 0.2], text_box: [0.15, 0.15, 0.3, 0.1], fill: '#000000', ink: '#ffffff', dir: 'h', text: '지옥', lang: 'ko', conf: 0.9 },
    { id: 'r2', kind: 'narration', shape: 'none', voice: 'normal', box: [0.05, 0.6, 0.9, 0.05], text_box: [0.06, 0.61, 0.8, 0.03], dir: 'v', text: '눈', lang: 'ko', conf: 0.8 },
    { id: 'r3', kind: 'sfx', box: [0.5, 0.7, 0.3, 0.1], text_box: [2, 0, 0, 0], text: '하아…', lang: 'ko', conf: 0.7, fill: 'rouge', shape: 'zigzag' },
  ],
});

describe('détection : forme compacte avec nature, contour, voix, couleurs et boîte serrée', () => {
  it('convertit tout en pixels et déduit le style historique', async () => {
    const client = mockClient([{ text: compact }]);
    const adapter = new AnthropicVisionAdapter({ client });
    const page = makePage(0, { width: 1000, height: 2000 });
    const bubbles = await adapter.detect(page);
    expect(bubbles).toHaveLength(3);
    expect(bubbles[0]).toMatchObject({
      id: 'r1',
      bbox: { x: 100, y: 200, width: 400, height: 400 },
      textBox: { x: 150, y: 300, width: 300, height: 200 },
      kind: 'bubble',
      shape: 'jagged',
      voice: 'demonic',
      fill: '#000000',
      ink: '#ffffff',
      orientation: 'horizontal',
      style: 'shout',
      confidence: 0.9,
    });
    expect(bubbles[1]).toMatchObject({ kind: 'narration', orientation: 'vertical', style: 'narration' });
    // Boîte serrée hors 0..1, couleur et contour invalides : champs ignorés, la région n'est pas rejetée.
    expect(bubbles[2]?.textBox).toBeUndefined();
    expect(bubbles[2]?.fill).toBeUndefined();
    expect(bubbles[2]?.shape).toBeUndefined();
    expect(bubbles[2]?.style).toBe('sfx');
    const ocr = await adapter.recognize(page, bubbles);
    expect(ocr.map((o) => o.text)).toEqual(['지옥', '눈', '하아…']);
  });

  it('coordonnées en pixels : coins ramenés à la page, valeurs sous-entendues rétablies', async () => {
    const text = JSON.stringify({
      regions: [
        { id: 'r1', kind: 'bubble', shape: 'oval', box: [100, 200, 500, 600], text_box: [150, 300, 450, 500], text: 'HUH?!', lang: 'en' },
        { id: 'r2', kind: 'SFX', text_box: [600, 1900, 1010, 2100], text: 'バキッ', lang: 'ja', conf: 0.5 },
        { id: 'r3', kind: 'free_text', text_box: [700, 50, 600, 90], text: 'coins inversés', lang: 'en' },
      ],
    });
    const client = mockClient([{ text }]);
    const bubbles = await new AnthropicVisionAdapter({ client }).detect(makePage(0, { width: 1000, height: 2000 }));
    expect(bubbles).toHaveLength(2);
    expect(bubbles[0]).toMatchObject({ bbox: { x: 100, y: 200, width: 400, height: 400 }, textBox: { x: 150, y: 300, width: 300, height: 200 }, voice: 'normal', orientation: 'horizontal', confidence: 0.95 });
    // Sans "box" : celle du texte ; débordement ramené au bord de l'image.
    expect(bubbles[1]).toMatchObject({ kind: 'sfx', shape: 'none', bbox: { x: 600, y: 1900, width: 400, height: 100 }, confidence: 0.5 });
    expect(JSON.stringify(client.calls[0]?.messages)).toContain('Image de 1000 × 2000 pixels.');
  });

  it("image réduite par le modèle : la taille annoncée et l'échelle sont celles de l'image qu'il voit", async () => {
    const page = makePage(0, { width: 2000, height: 4000 });
    const seen = resizedSize(page, visionLimits('claude-sonnet-5-5'));
    expect(seen.height).toBeLessThanOrEqual(2576);
    const text = JSON.stringify({ regions: [{ id: 'r1', kind: 'sfx', text_box: [0, 0, seen.width / 2, seen.height / 2], text: 'x', lang: 'ja' }] });
    const client = mockClient([{ text }]);
    const [bubble] = await new AnthropicVisionAdapter({ client }).detect(page);
    expect(bubble?.bbox).toEqual({ x: 0, y: 0, width: 1000, height: 2000 });
    expect(JSON.stringify(client.calls[0]?.messages)).toContain(`Image de ${seen.width} × ${seen.height} pixels.`);
  });

  it('taille vue par le modèle : exemple de la documentation, paliers par version', () => {
    const standard = visionLimits('claude-haiku-4-5');
    expect(resizedSize({ width: 1075, height: 1520 }, standard)).toEqual({ width: 924, height: 1307 });
    expect(resizedSize({ width: 800, height: 1568 }, visionLimits('claude-sonnet-5-5'))).toEqual({ width: 800, height: 1568 });
    expect(standard.maxEdge).toBe(1568);
    expect(visionLimits('claude-haiku-5-5').maxEdge).toBe(2576);
  });

  it('une page sans texte donne zéro région', async () => {
    const client = mockClient([{ text: '{"regions":[]}' }]);
    const adapter = new AnthropicVisionAdapter({ client });
    expect(await adapter.detect(makePage(0))).toEqual([]);
  });

  it('l’ancienne forme (bubbles, bbox objet, style) reste acceptée et déduit nature et voix', () => {
    const norm = normalizeVisionRaw({ bubbles: [{ id: 'a', bbox: { x: 0, y: 0, width: 1, height: 1 }, style: 'thought', text: 'x', lang: 'ko', confidence: 1 }, { id: 'b', bbox: { x: 0, y: 0, width: 1, height: 1 }, style: 'sfx', text: 'x', lang: 'ko', confidence: 1 }] }) as {
      bubbles: Array<Record<string, unknown>>;
    };
    expect(norm.bubbles[0]).toMatchObject({ voice: 'thought', confidence: 1 });
    expect(norm.bubbles[1]).toMatchObject({ kind: 'sfx' });
  });

  it('style historique selon nature et voix', () => {
    expect(legacyStyle('sfx', 'normal')).toBe('sfx');
    expect(legacyStyle('narration', undefined)).toBe('narration');
    expect(legacyStyle('bubble', 'thought')).toBe('thought');
    expect(legacyStyle('bubble', 'whisper')).toBe('speech');
    expect(legacyStyle('free_text', 'sign')).toBe('speech');
  });
});

/** Traducteur qui oublie des identifiants au premier appel. */
class ForgetfulTranslator implements Translator {
  readonly requests: string[][] = [];
  constructor(private readonly forgetFirst: Set<string>, private readonly neverTranslate: Set<string> = new Set()) {}
  translate(request: TranslateRequest): Promise<Translation[]> {
    this.requests.push(request.items.map((i) => i.bubbleId));
    const first = this.requests.length === 1;
    return Promise.resolve(
      request.items.map((i): Translation => {
        const skip = this.neverTranslate.has(i.bubbleId) || (first && this.forgetFirst.has(i.bubbleId));
        return skip
          ? { bubbleId: i.bubbleId, text: i.text, targetLang: 'fr', status: 'untranslated' }
          : { bubbleId: i.bubbleId, text: `fr:${i.text}`, targetLang: 'fr' };
      }),
    );
  }
}

const reqOf = (...ids: string[]): TranslateRequest => ({
  page: makePage(0),
  items: ids.map((id) => ({ bubbleId: id, text: id.toUpperCase(), sourceLang: 'ko' as const })),
  context: { targetLang: 'fr', previousPages: [] },
});

describe('complétude de la traduction', () => {
  it('un seul second appel groupé, limité aux identifiants manquants', async () => {
    const t = new ForgetfulTranslator(new Set(['b', 'd']));
    const out = await translateComplete(t, reqOf('a', 'b', 'c', 'd'));
    expect(t.requests).toEqual([['a', 'b', 'c', 'd'], ['b', 'd']]);
    expect(out.map((x) => x.status ?? 'translated')).toEqual(['translated', 'translated', 'translated', 'translated']);
    expect(out.map((x) => x.text)).toEqual(['fr:A', 'fr:B', 'fr:C', 'fr:D']);
  });

  it('toujours manquant après la relance : marqué non traduit (texte d’origine), jamais abandonné, pas de troisième appel', async () => {
    const t = new ForgetfulTranslator(new Set(['b']), new Set(['b']));
    const out = await translateComplete(t, reqOf('a', 'b'));
    expect(t.requests).toHaveLength(2);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ bubbleId: 'b', status: 'untranslated', text: 'B' });
  });

  it('pas de relance quand tout est traduit ; une erreur de la relance laisse les régions non traduites', async () => {
    const ok = new ForgetfulTranslator(new Set());
    await translateComplete(ok, reqOf('a', 'b'));
    expect(ok.requests).toHaveLength(1);
    let calls = 0;
    const flaky: Translator = {
      translate(r) {
        if (++calls === 2) return Promise.reject(new Error('réseau'));
        return Promise.resolve(r.items.map((i): Translation => (i.bubbleId === 'a' ? { bubbleId: 'a', text: 'fr', targetLang: 'fr' } : { bubbleId: i.bubbleId, text: i.text, targetLang: 'fr', status: 'untranslated' })));
      },
    };
    const out = await translateComplete(flaky, reqOf('a', 'b'));
    expect(out.map((x) => x.status ?? 'translated')).toEqual(['translated', 'untranslated']);
  });

  it('un identifiant absent de la réponse est ajouté comme non traduit', async () => {
    const dropper: Translator = { translate: (r) => Promise.resolve(r.items.filter((i) => i.bubbleId === 'a').map((i): Translation => ({ bubbleId: i.bubbleId, text: 'x', targetLang: 'fr' }))) };
    const out = await translateComplete(dropper, reqOf('a', 'b'));
    expect(out).toHaveLength(2);
    expect(out[1]?.status).toBe('untranslated');
  });

  it('le pipeline complet relance une fois les régions que le modèle a omises (appels vision, traduction, relance)', async () => {
    const client = mockClient([
      { text: compact },
      { text: JSON.stringify({ translations: [{ bubbleId: 'r1', text: 'Enfer' }] }) },
      { text: JSON.stringify({ translations: [{ bubbleId: 'r2', text: 'Œil' }, { bubbleId: 'r3', text: 'Haa…' }] }) },
    ]);
    const pipeline = createPipeline({ mode: 'real', client });
    const res = await pipeline.processPage(makePage(0, { sourceLang: 'ko' }), { targetLang: 'fr', previousPages: [] });
    expect(client.calls).toHaveLength(3);
    const retry = JSON.parse(String(client.calls[2]?.messages[0]?.content)) as { bubbles: Array<{ bubbleId: string; voice?: string }> };
    expect(retry.bubbles.map((b) => b.bubbleId)).toEqual(expect.arrayContaining(['r2', 'r3']));
    expect(retry.bubbles).toHaveLength(2);
    expect(res.translations.every((t) => t.status !== 'untranslated')).toBe(true);
    const first = JSON.parse(String(client.calls[1]?.messages[0]?.content)) as { bubbles: Array<{ bubbleId: string; voice?: string }> };
    expect(first.bubbles.find((b) => b.bubbleId === 'r1')?.voice).toBe('demonic');
  });
});
