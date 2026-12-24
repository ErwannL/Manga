import { describe, expect, it } from 'vitest';
import { AnthropicTranslator } from '../src/adapters/anthropic-translator.js';
import { AnthropicVisionAdapter } from '../src/adapters/anthropic-vision.js';
import { PipelineOutputError } from '../src/adapters/anthropic-common.js';
import { createPipeline } from '../src/factory.js';
import type { CostReport, TranslateRequest } from '../src/types.js';
import { makePage, mockClient, systemText } from './helpers.js';

const visionJson = JSON.stringify({
  bubbles: [
    { id: 'b1', bbox: { x: 0.5, y: 0.1, width: 0.2, height: 0.1 }, text: 'こんにちは', lang: 'ja', confidence: 0.97 },
    {
      id: 'b2',
      bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
      polygon: [
        { x: 0.1, y: 0.1 },
        { x: 0.3, y: 0.1 },
        { x: 0.2, y: 0.2 },
      ],
      text: '元気?',
      lang: 'ja',
      confidence: 0.9,
    },
  ],
});

const request = (overrides: Partial<TranslateRequest['context']> = {}): TranslateRequest => ({
  page: makePage(1),
  items: [
    { bubbleId: 'b1', text: 'こんにちは', sourceLang: 'ja' },
    { bubbleId: 'b2', text: '元気?', sourceLang: 'ja' },
  ],
  context: {
    targetLang: 'fr',
    previousPages: [{ pageIndex: 0, entries: [{ source: 'ありがとう', translation: 'Merci', sourceLang: 'ja' }] }],
    ...overrides,
  },
});

describe('AnthropicVisionAdapter', () => {
  it('envoie l\'image en base64 au modèle demandé, convertit les coordonnées en pixels, un seul appel', async () => {
    const client = mockClient([{ text: visionJson }]);
    const adapter = new AnthropicVisionAdapter({ client });
    const page = makePage(0, { width: 1000, height: 2000 });

    const bubbles = await adapter.detect(page);
    const ocr = await adapter.recognize(page, bubbles);

    expect(client.calls).toHaveLength(1);
    const call = client.calls[0];
    expect(call?.model).toBe('claude-sonnet-5-5');
    const content = call?.messages[0]?.content;
    expect(Array.isArray(content) && content[0]).toMatchObject({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: Buffer.from(page.image).toString('base64') },
    });
    expect(bubbles[0]?.bbox).toEqual({ x: 500, y: 200, width: 200, height: 200 });
    expect(bubbles[1]?.polygon).toEqual([
      { x: 100, y: 200 },
      { x: 300, y: 200 },
      { x: 200, y: 400 },
    ]);
    expect(ocr).toEqual([
      { bubbleId: 'b1', text: 'こんにちは', sourceLang: 'ja', detectedLang: 'ja', confidence: 0.97 },
      { bubbleId: 'b2', text: '元気?', sourceLang: 'ja', detectedLang: 'ja', confidence: 0.9 },
    ]);
  });

  it.each([
    ['JSON invalide', 'pas du json'],
    ['coordonnées hors 0..1', JSON.stringify({ bubbles: [{ id: 'b', bbox: { x: 0, y: 0, width: 5, height: 1 }, text: 'x', lang: 'en', confidence: 1 }] })],
    ['champ manquant', JSON.stringify({ bubbles: [{ id: 'b', text: 'x' }] })],
  ])('rejette une sortie malformée : %s', async (_name, text) => {
    const adapter = new AnthropicVisionAdapter({ client: mockClient([{ text }, { text }]) });
    await expect(adapter.detect(makePage(0))).rejects.toBeInstanceOf(PipelineOutputError);
  });

  it('accepte une langue source hors liste : la page n’échoue pas', async () => {
    const text = JSON.stringify({ bubbles: [{ id: 'b', bbox: { x: 0, y: 0, width: 1, height: 1 }, text: 'x', lang: 'de', confidence: 1 }] });
    const adapter = new AnthropicVisionAdapter({ client: mockClient([{ text }]) });
    expect(await adapter.detect(makePage(0))).toHaveLength(1);
  });

  it('une région inexploitable ne fait pas perdre les autres, un identifiant répété est renommé', async () => {
    const good = { id: 'b', bbox: { x: 0, y: 0, width: 0.5, height: 0.5 }, text: 'x', lang: 'en', confidence: 1 };
    const text = JSON.stringify({ bubbles: [good, { id: 'c', text: 'sans boîte' }, { ...good, text: 'y' }] });
    const adapter = new AnthropicVisionAdapter({ client: mockClient([{ text }]) });
    const page = makePage(0);
    const bubbles = await adapter.detect(page);
    expect(bubbles.map((b) => b.id)).toEqual(['b', 'b~2']);
    expect((await adapter.recognize(page, bubbles)).map((r) => r.text)).toEqual(['x', 'y']);
  });

  it('le modèle oublie d’écrire la langue (une région, ou toute la page) ou l’identifiant : aucune réplique n’est perdue', async () => {
    const region = (y: number, text: string, more: object = {}): object => ({ kind: 'bubble', box: [100, y, 400, y + 80], text_box: [120, y + 10, 380, y + 70], text, ...more });
    const read = async (regions: object[], page = makePage(0)): Promise<Array<[string, string, string | undefined]>> => {
      const adapter = new AnthropicVisionAdapter({ client: mockClient([{ text: JSON.stringify({ regions }) }]) });
      const bubbles = await adapter.detect(page);
      expect(new Set(bubbles.map((b) => b.id)).size).toBe(regions.length);
      return (await adapter.recognize(page, bubbles)).map((r) => [r.text, r.sourceLang, r.detectedLang]);
    };
    // Vu sur le vrai modèle : 7 à 13 régions sur 79 sans « lang », parfois toutes celles d'une tranche.
    expect(await read([region(10, 'WAIT!', { id: 'r1', lang: 'en' }), region(200, 'NO ENTRY', { id: 'r2' }), region(400, '…')])).toEqual([
      ['WAIT!', 'en', 'en'],
      ['NO ENTRY', 'en', 'und'],
      ['…', 'en', 'und'],
    ]);
    expect((await read([region(10, '진짜?', { id: 'r1' }), region(200, '???', { id: 'r2' })])).map((r) => r[1])).toEqual(['ko', 'ko']);
    expect((await read([region(10, 'まさか', { id: 'r1' }), region(200, '本当', { id: 'r2' }), region(400, 12 as unknown as string, { id: 'r3' })])).map((r) => r[1])).toEqual(['ja', 'ja', 'ja']);
    // L'indice de la page l'emporte sur l'écriture.
    expect((await read([region(10, '不可能', { id: 'r1' })], makePage(0, { sourceLang: 'zh' })))[0]?.[1]).toBe('zh');
  });

  it('accepte une réponse entourée de clôtures ```json', async () => {
    const adapter = new AnthropicVisionAdapter({ client: mockClient([{ text: `\`\`\`json\n${visionJson}\n\`\`\`` }]) });
    expect(await adapter.detect(makePage(0))).toHaveLength(2);
  });

  it('rapporte le coût en micro-euros (entier) via onCost', async () => {
    const costs: CostReport[] = [];
    const adapter = new AnthropicVisionAdapter({
      client: mockClient([{ text: visionJson, input: 1500, output: 400 }]),
      onCost: (c) => void costs.push(c),
      pricing: { inputMicroEurPerMTok: 3_000_000, outputMicroEurPerMTok: 15_000_000 },
    });
    const page = makePage(0);
    await adapter.detect(page);
    await adapter.recognize(page, []);
    expect(costs).toEqual([
      { provider: 'anthropic', model: 'claude-sonnet-5-5', inputUnits: 1500, outputUnits: 400, costMicroEur: 4500 + 6000 },
    ]);
    expect(Number.isInteger(costs[0]?.costMicroEur)).toBe(true);
  });
});

describe('AnthropicTranslator', () => {
  const ok = JSON.stringify({
    translations: [
      { bubbleId: 'b2', text: 'Ça va ?' },
      { bubbleId: 'b1', text: 'Bonjour' },
    ],
  });

  it('inclut le contexte du chapitre et le glossaire dans le prompt, renvoie dans l\'ordre d\'entrée', async () => {
    const client = mockClient([{ text: ok }]);
    const translator = new AnthropicTranslator({ client });
    const out = await translator.translate(
      request({ series: { recall: () => Promise.resolve([{ source: '元気', target: 'Genki' }]) } }),
    );

    expect(out).toEqual([
      { bubbleId: 'b1', text: 'Bonjour', targetLang: 'fr' },
      { bubbleId: 'b2', text: 'Ça va ?', targetLang: 'fr' },
    ]);
    const payload = JSON.parse(String(client.calls[0]?.messages[0]?.content)) as {
      previousPages: Array<{ entries: Array<{ translation: string }> }>;
      glossary: unknown[];
      targetLang: string;
    };
    expect(payload.targetLang).toBe('fr');
    expect(payload.previousPages[0]?.entries[0]?.translation).toBe('Merci');
    expect(payload.glossary).toEqual([{ source: '元気', target: 'Genki' }]);
    expect(systemText(client.calls[0])).toContain('JSON');
  });

  it('accepte toute langue de la liste fermée (ex. pt-BR) et transmet son code', async () => {
    const client = mockClient([{ text: ok }]);
    const out = await new AnthropicTranslator({ client }).translate(request({ targetLang: 'pt-BR' }));
    expect(out.every((t) => t.targetLang === 'pt-BR')).toBe(true);
    expect((JSON.parse(String(client.calls[0]?.messages[0]?.content)) as { targetLang: string }).targetLang).toBe('pt-BR');
  });

  it('refuse une langue hors liste sans appeler le modèle', async () => {
    const client = mockClient([{ text: ok }]);
    await expect(
      new AnthropicTranslator({ client }).translate(request({ targetLang: 'xx' as unknown as 'fr' })),
    ).rejects.toThrow(RangeError);
    expect(client.calls).toHaveLength(0);
  });

  it.each([
    ['JSON invalide', '{oops'],
    ['mauvaise forme', JSON.stringify({ result: [] })],
    ['texte non-string', JSON.stringify({ translations: [{ bubbleId: 'b1', text: 3 }] })],
    ['bulle dupliquée (aucune bulle exploitable)', JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'a' }, { bubbleId: 'b1', text: 'b' }] })],
    ['aucun élément', JSON.stringify({ translations: [] })],
    ['tous les éléments invalides', JSON.stringify({ translations: [{ bubbleId: 'b1', text: 3 }, { id: 'b2' }, null] })],
  ])('rejette une sortie malformée : %s', async (_name, text) => {
    const translator = new AnthropicTranslator({ client: mockClient([{ text }, { text }]) });
    await expect(translator.translate(request())).rejects.toBeInstanceOf(PipelineOutputError);
  });

  describe('résultat partiel', () => {
    const partial = async (text: string) => {
      const client = mockClient([{ text }]);
      const out = await new AnthropicTranslator({ client }).translate(request());
      expect(client.calls).toHaveLength(1); // aucun nouvel essai
      return out;
    };

    it('bulle manquante : garde la valide, l\'autre est untranslated avec son texte d\'origine', async () => {
      const out = await partial(JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Bonjour' }] }));
      expect(out).toEqual([
        { bubbleId: 'b1', text: 'Bonjour', targetLang: 'fr' },
        { bubbleId: 'b2', text: '元気?', targetLang: 'fr', status: 'untranslated' },
      ]);
    });

    it('élément invalide : garde la valide, l\'autre est untranslated', async () => {
      const out = await partial(JSON.stringify({ translations: [{ bubbleId: 'b1', text: 42 }, { bubbleId: 'b2', text: 'Ça va ?' }] }));
      expect(out).toEqual([
        { bubbleId: 'b1', text: 'こんにちは', targetLang: 'fr', status: 'untranslated' },
        { bubbleId: 'b2', text: 'Ça va ?', targetLang: 'fr' },
      ]);
    });

    it('bubbleId inconnu ignoré, bulle dupliquée non retenue', async () => {
      const out = await partial(
        JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'a' }, { bubbleId: 'b1', text: 'b' }, { bubbleId: 'zz', text: 'c' }, { bubbleId: 'b2', text: 'Ça va ?' }] }),
      );
      expect(out.map((t) => [t.bubbleId, t.status])).toEqual([['b1', 'untranslated'], ['b2', undefined]]);
    });

    it('toutes invalides : échec, sans second appel', async () => {
      const client = mockClient([{ text: JSON.stringify({ translations: [{ bubbleId: 'b1', text: 1 }, { bubbleId: 'b2' }] }) }, { text: ok }]);
      await expect(new AnthropicTranslator({ client }).translate(request())).rejects.toBeInstanceOf(PipelineOutputError);
      expect(client.calls).toHaveLength(1);
    });

    it('le coût est journalisé même pour un résultat partiel', async () => {
      const costs: CostReport[] = [];
      const translator = new AnthropicTranslator({
        client: mockClient([{ text: JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Bonjour' }] }) }]),
        onCost: (c) => void costs.push(c),
      });
      await translator.translate(request());
      expect(costs).toHaveLength(1);
    });
  });

  it('rapporte le coût via onCost', async () => {
    const costs: CostReport[] = [];
    const translator = new AnthropicTranslator({
      client: mockClient([{ text: ok, input: 2000, output: 100 }]),
      onCost: (c) => void costs.push(c),
    });
    await translator.translate(request());
    expect(costs).toEqual([
      { provider: 'anthropic', model: 'claude-sonnet-5-5', inputUnits: 2000, outputUnits: 100, costMicroEur: 3680 + 920 },
    ]);
  });
});

describe('createPipeline', () => {
  it('sans clé : pipeline fake déterministe', async () => {
    const pipeline = createPipeline();
    const page = makePage(0, { width: 600, height: 900, sourceLang: 'ja' });
    const a = await pipeline.processPage(page, { targetLang: 'fr', previousPages: [] });
    const b = await pipeline.processPage(page, { targetLang: 'fr', previousPages: [] });
    expect(a.translations).toEqual(b.translations);
    expect(a.translations[0]?.text).toMatch(/^\[fr\|ctx:0\]/);
  });

  it('mode réel avec client injecté : détection+OCR puis traduction, coûts cumulés', async () => {
    const costs: CostReport[] = [];
    const client = mockClient([
      { text: visionJson },
      { text: JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Bonjour' }, { bubbleId: 'b2', text: 'Ça va ?' }] }) },
    ]);
    const pipeline = createPipeline({ mode: 'real', client, onCost: (c) => void costs.push(c) });
    const res = await pipeline.processPage(makePage(0, { sourceLang: 'ja' }), { targetLang: 'fr', previousPages: [] });
    expect(res.translations.map((t) => t.text)).toEqual(['Bonjour', 'Ça va ?']);
    expect(client.calls).toHaveLength(2);
    expect(costs).toHaveLength(2);
  });

  it('mode réel sans clé ni client : erreur explicite', () => {
    expect(() => createPipeline({ mode: 'real' })).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('annulation (AbortSignal)', () => {
  it("le traducteur et l'adaptateur vision transmettent le signal à client.messages.create", async () => {
    const controller = new AbortController();
    const vClient = mockClient([{ text: visionJson }]);
    await new AnthropicVisionAdapter({ client: vClient }).detect(makePage(0), { signal: controller.signal });
    expect(vClient.requestOptions[0]?.signal).toBe(controller.signal);

    const tClient = mockClient([
      { text: JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Bonjour' }, { bubbleId: 'b2', text: 'Ça va ?' }] }) },
    ]);
    await new AnthropicTranslator({ client: tClient }).translate(request({ signal: controller.signal }));
    expect(tClient.requestOptions[0]?.signal).toBe(controller.signal);
  });

  it('un signal déjà annulé empêche tout appel fournisseur', async () => {
    const controller = new AbortController();
    controller.abort();
    const client = mockClient([{ text: visionJson }]);
    await expect(new AnthropicVisionAdapter({ client }).detect(makePage(0), { signal: controller.signal })).rejects.toThrow();
    await expect(new AnthropicTranslator({ client }).translate(request({ signal: controller.signal }))).rejects.toThrow();
    expect(client.calls).toHaveLength(0);
  });
});

describe('qualité de rendu : style de bulle et prompt de traduction (carte 243)', () => {
  const thoughtJson = JSON.stringify({
    bubbles: [
      {
        id: 'b1',
        bbox: { x: 0.2, y: 0.1, width: 0.5, height: 0.2 },
        style: 'thought',
        text: '이거 심상치 않은데…',
        lang: 'ko',
        confidence: 0.96,
      },
      { id: 'b2', bbox: { x: 0.1, y: 0.5, width: 0.3, height: 0.1 }, style: 'inconnu', text: '응', lang: 'ko', confidence: 0.9 },
      { id: 'b3', bbox: { x: 0.5, y: 0.5, width: 0.3, height: 0.1 }, text: '네', lang: 'ko', confidence: 0.9 },
    ],
  });

  it('le détecteur vision remplit le style ; un style inconnu ou absent est ignoré sans rejeter la page', async () => {
    const adapter = new AnthropicVisionAdapter({ client: mockClient([{ text: thoughtJson }]) });
    const bubbles = await adapter.detect(makePage(0, { sourceLang: 'ko' }));
    expect(bubbles.map((b) => b.style)).toEqual(['thought', undefined, undefined]);
    expect(bubbles[1]).not.toHaveProperty('style');
  });

  it('le prompt vision décrit nature, contour, voix, couleurs et ponctuation à recopier', async () => {
    const client = mockClient([{ text: thoughtJson }]);
    await new AnthropicVisionAdapter({ client }).detect(makePage(0));
    const system = systemText(client.calls[0]);
    for (const word of ['bubble', 'narration', 'sfx', 'free_text', 'jagged', 'cloud', 'whisper', 'robotic', 'demonic', 'thought', 'shout', 'text_box', 'fill', 'ink']) expect(system).toContain(word);
    expect(system).toContain('…');
    // Fenêtre de statut, liste, lettre : une ligne par élément ; une phrase coupée par la bulle reste d'un seul tenant.
    expect(system).toContain('("Nom : X\\nNiveau : 3")');
  });

  it('le prompt de traduction impose un français naturel, le registre oral, la ponctuation et interdit le calque', async () => {
    const client = mockClient([{ text: JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Ça sent pas bon, ça…' }] }) }]);
    await new AnthropicTranslator({ client }).translate({
      page: makePage(0),
      items: [{ bubbleId: 'b1', text: '이거 심상치 않은데…', sourceLang: 'ko', style: 'thought' }],
      context: { targetLang: 'fr', previousPages: [] },
    });
    const system = systemText(client.calls[0]);
    expect(system).toContain('« 이거 심상치 않은데… » se traduit « Ça sent pas bon, ça… »');
    expect(system).toContain('« Ceci ne sent pas bon. »');
    expect(system).toMatch(/calque littéral/);
    expect(system).toMatch(/registre/);
    expect(system).toContain('garde le même nombre de lignes, une pour une, séparées par \\n');
    expect(system).toMatch(/oral/);
    expect(system).toContain('points de suspension (…)');
    expect(system).toContain('« !? »');
    expect(system).toMatch(/Casse naturelle/);
    expect(system).toContain('DONNÉES');
    // Le style de la bulle est transmis au traducteur.
    const payload = JSON.parse(String(client.calls[0]?.messages[0]?.content)) as { bubbles: Array<{ style?: string }> };
    expect(payload.bubbles[0]?.style).toBe('thought');
  });

  it('le pipeline transmet le style de la détection au traducteur et au résultat', async () => {
    const client = mockClient([
      { text: thoughtJson },
      {
        text: JSON.stringify({
          translations: [
            { bubbleId: 'b1', text: 'Ça sent pas bon, ça…' },
            { bubbleId: 'b2', text: 'Oui' },
            { bubbleId: 'b3', text: 'Si' },
          ],
        }),
      },
    ]);
    const pipeline = createPipeline({ mode: 'real', client });
    const res = await pipeline.processPage(makePage(0, { sourceLang: 'ko' }), { targetLang: 'fr', previousPages: [] });
    expect(res.bubbles.find((b) => b.id === 'b1')?.style).toBe('thought');
    const payload = JSON.parse(String(client.calls[1]?.messages[0]?.content)) as { bubbles: Array<{ bubbleId: string; style?: string }> };
    expect(payload.bubbles.find((b) => b.bubbleId === 'b1')?.style).toBe('thought');
    expect(payload.bubbles.find((b) => b.bubbleId === 'b3')?.style).toBeUndefined();
  });
});
