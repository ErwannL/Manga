import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePricing } from '@manga/pipeline';
import { DEFAULT_MAX_COST_MICROEUR, assertWithinCap, CostCapError } from '../src/guard.js';
import { estimateRun, loadTrialChapters, runMemoryTrial, type TrialReport } from '../src/trial.js';
import { cannedClient, fixturesDir, loadCanned } from './helpers.js';

async function outFile(): Promise<string> {
  return path.join(await mkdtemp(path.join(tmpdir(), 'memory-trial-')), 'memory-trial.json');
}

const FAKE_SECRET = 'sk-ant-test-0123456789abcdef';

describe('essai mémoire de série (client mocké, hors réseau)', () => {
  it('verdict réussi : terme verrouillé présent et identique dans les 3 chapitres', async () => {
    const client = cannedClient(await loadCanned('consistent'));
    const resultsFile = await outFile();
    const report = await runMemoryTrial({ fixturesDir, resultsFile, client, maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR });

    expect(report.error).toBeUndefined();
    expect(report.verdict.verdict).toBe('oui');
    const term = report.verdict.terms[0]!;
    expect(term).toMatchObject({ term: '月影の刃', expected: "Lame d'Ombre-Lune", success: true });
    expect(term.chapters.map((c) => [c.chapterId, c.occurrences, c.gaps.length])).toEqual([
      ['chapitre-1', 3, 0],
      ['chapitre-2', 2, 0],
      ['chapitre-3', 2, 0],
    ]);
    // 6 pages x (1 vision + 1 traduction), pas un appel de plus : ni réessai ni re-traduction.
    expect(client.calls).toHaveLength(12);
    expect(report.totals).toMatchObject({ pages: 6, calls: 12, inputTokens: 6 * 2400, outputTokens: 6 * 380 });
    expect(report.totals.costMicroEur).toBe(report.chapters.reduce((n, c) => n + c.usage.costMicroEur, 0));
    expect(report.totals.costMicroEur).toBeLessThan(DEFAULT_MAX_COST_MICROEUR);

    // Le JSON écrit reflète le rapport, avec le tarif de la grille pricing.ts.
    const written = JSON.parse(await readFile(resultsFile, 'utf8')) as TrialReport;
    expect(written).toEqual(report);
    expect(written.pricing).toMatchObject(resolvePricing(written.model));
    expect(written.chapters.map((c) => c.chapterId)).toEqual(['chapitre-1', 'chapitre-2', 'chapitre-3']);
  });

  it('transmet la mémoire (glossaire verrouillé + fiche personnage) et le contexte du chapitre au traducteur', async () => {
    const client = cannedClient(await loadCanned('consistent'));
    await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client, maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR });
    const translateCalls = client.calls.filter((c) => typeof c.messages[0]?.content === 'string');
    expect(translateCalls).toHaveLength(6);
    const payload = (i: number): { glossary: Array<{ source: string; target: string; note?: string }>; previousPages: unknown[] } =>
      JSON.parse(translateCalls[i]!.messages[0]!.content as string);
    const first = payload(0);
    expect(first.glossary).toContainEqual(expect.objectContaining({ source: '月影の刃', target: "Lame d'Ombre-Lune", note: expect.stringContaining('verrouillé') }));
    expect(first.glossary.some((g) => g.source === '小鉄' && g.note?.includes('でござる'))).toBe(true);
    expect(first.previousPages).toHaveLength(0);
    expect(payload(1).previousPages).toHaveLength(1); // 2e page du chapitre 1
    expect(payload(2).previousPages).toHaveLength(0); // le contexte repart à zéro au chapitre suivant, la mémoire reste
    expect(payload(2).glossary.some((g) => g.source === '月影の刃')).toBe(true);
  });

  it('verdict avec écart : variantes non imposées listées par chapitre, sans correction automatique', async () => {
    const client = cannedClient(await loadCanned('gap'));
    const report = await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client, maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR });

    expect(client.calls).toHaveLength(12); // pas de re-traduction malgré l'écart
    expect(report.verdict.verdict).toBe('non');
    const term = report.verdict.terms[0]!;
    expect(term.success).toBe(false);
    expect(term.chapters.map((c) => c.gaps.length)).toEqual([0, 1, 1]);
    expect(term.chapters[1]!.gaps[0]).toMatchObject({ page: 'ch2-p2', translation: expect.stringContaining('Lame de lune') });
    expect(term.chapters[2]!.gaps[0]).toMatchObject({ page: 'ch3-p1', translation: expect.stringContaining('Lame du clair de lune') });
    expect(term.reason).toContain('chapitre-2 : 1 écart');
    // La traduction fautive est conservée telle quelle dans le JSON.
    const texts = report.chapters.flatMap((c) => c.pages.flatMap((p) => p.bubbles.map((b) => b.translation)));
    expect(texts).toContain('Voilà la puissance de la Lame de lune, ma foi.');
  });

  it("terme absent du texte lu dans un chapitre : verdict négatif, rien n'est inventé", async () => {
    const replies = await loadCanned('consistent');
    // L'OCR « rate » le terme du chapitre 3 (pages 5 et 6, réponses vision aux indices 8 et 10).
    for (const i of [8, 10]) {
      const r = replies[i]!;
      const json = r.json as { bubbles: Array<{ text: string }> };
      for (const b of json.bubbles) b.text = b.text.replaceAll('月影の刃', '？？？');
    }
    const report = await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client: cannedClient(replies), maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR });
    expect(report.verdict.verdict).toBe('non');
    expect(report.verdict.terms[0]!.reason).toBe('chapitre-3 : terme absent du texte lu');
    expect(report.verdict.terms[0]!.chapters[2]!.occurrences).toBe(0);
  });
});

describe('plafond de coût', () => {
  it("abandonne avant tout appel si l'estimation dépasse le plafond", async () => {
    const client = cannedClient(await loadCanned('consistent'));
    const report = await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client, maxCostMicroEur: 1_000 });
    expect(client.calls).toHaveLength(0);
    expect(report.error).toMatch(/Abandon avant appel : estimation \d+ micro-EUR > plafond 1000/);
    expect(report.totals).toMatchObject({ calls: 0, costMicroEur: 0, pages: 0 });
    expect(report.skipped).toHaveLength(6);
    expect(report.verdict.verdict).toBe('non');
  });

  it("l'estimation de l'essai complet reste très en dessous de 1 EUR", async () => {
    const chapters = await loadTrialChapters(fixturesDir);
    const e = estimateRun(chapters.map((c) => c.pages), resolvePricing('claude-sonnet-5-5'));
    expect(e.calls).toBe(12);
    expect(e.costMicroEur).toBeGreaterThan(0);
    expect(e.costMicroEur).toBeLessThan(DEFAULT_MAX_COST_MICROEUR / 4);
  });

  it("abandonne avant l'appel qui ferait dépasser le plafond (pire cas : entrée estimée + max_tokens)", async () => {
    const chapters = await loadTrialChapters(fixturesDir);
    const estimate = estimateRun(chapters.map((c) => c.pages), resolvePricing('claude-sonnet-5-5'));
    const client = cannedClient(await loadCanned('consistent'));
    // Juste au-dessus de l'estimation globale, mais sous le pire cas cumulé : l'essai s'arrête en cours de route.
    const report = await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client, maxCostMicroEur: estimate.costMicroEur + 1 });
    expect(report.error).toMatch(/Abandon avant appel : \d+ \+ \d+ micro-EUR estimés dépasseraient le plafond/);
    expect(client.calls.length).toBeLessThan(12);
    expect(report.totals.calls).toBe(client.calls.length); // aucun appel émis après l'abandon
    expect(report.totals.costMicroEur).toBeLessThanOrEqual(estimate.costMicroEur + 1);
    expect(report.skipped.length).toBeGreaterThan(0);
  });

  it('arrête dès que le cumul réel dépasse le plafond', async () => {
    const client = cannedClient(await loadCanned('consistent'), { scale: 200 }); // usage énorme rapporté par le fournisseur
    const report = await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client, maxCostMicroEur: 900_000 });
    expect(report.error).toBeDefined();
    expect(client.calls.length).toBeLessThan(12);
    expect(report.totals.costMicroEur).toBeGreaterThan(900_000);
    expect(report.verdict.verdict).toBe('non');
  });

  it('assertWithinCap lève CostCapError après dépassement uniquement', () => {
    expect(() => assertWithinCap(100, 100)).not.toThrow();
    expect(() => assertWithinCap(101, 100)).toThrow(CostCapError);
  });
});

describe('aucun réessai, aucune fuite de clé', () => {
  it('une erreur du fournisseur arrête tout : un seul appel, pas de relance, JSON écrit', async () => {
    const client = cannedClient(await loadCanned('consistent'), { failAt: 0 });
    const resultsFile = await outFile();
    const report = await runMemoryTrial({ fixturesDir, resultsFile, client, maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR });
    expect(client.calls).toHaveLength(1);
    expect(report.error).toBe('ch1-p1 : panne fournisseur');
    expect(report.skipped).toEqual(['ch1-p2', 'ch2-p1', 'ch2-p2', 'ch3-p1', 'ch3-p2']);
    expect(report.verdict.verdict).toBe('non');
    expect(JSON.parse(await readFile(resultsFile, 'utf8'))).toEqual(report);
  });

  it('une réponse JSON invalide : un seul nouvel essai, puis arrêt', async () => {
    const client = cannedClient(await loadCanned('consistent'), { rawAt: { 1: 'pas du json', 2: 'toujours pas du json' } });
    const report = await runMemoryTrial({ fixturesDir, resultsFile: await outFile(), client, maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR });
    expect(client.calls).toHaveLength(3);
    expect(report.error).toContain('ch1-p1');
    expect(report.totals.calls).toBe(3); // le coût de chaque appel invalide est compté
  });

  it("masque la clé dans les erreurs écrites et n'écrit jamais de clé dans le JSON", async () => {
    const client = cannedClient(await loadCanned('consistent'), { failAt: 0, failWith: new Error(`401 invalid x-api-key ${FAKE_SECRET}`) });
    const resultsFile = await outFile();
    const report = await runMemoryTrial({
      fixturesDir,
      resultsFile,
      client,
      maxCostMicroEur: DEFAULT_MAX_COST_MICROEUR,
      secrets: [FAKE_SECRET],
    });
    const raw = await readFile(resultsFile, 'utf8');
    expect(raw).not.toContain(FAKE_SECRET);
    expect(raw).not.toMatch(/sk-ant/);
    expect(report.error).toContain('***');
  });
});
