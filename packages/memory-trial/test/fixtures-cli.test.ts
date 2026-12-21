import { existsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePricing, pngSize } from '@manga/pipeline';
import { parseGlossaryEntry } from '@manga/series-memory';
import { GLOSSARY, LOCKED_TERM, TRIAL_CHAPTERS, chaptersTruth } from '../src/chapters.js';
import { parseCliArgs, resolveApiKey } from '../src/cli/args.js';
import { replayVerdict, type TrialReport } from '../src/trial.js';
import { computeVerdict } from '../src/verdict.js';
import { fixturesDir } from './helpers.js';

describe('fixtures de l\'essai', () => {
  it('3 chapitres japonais de 2 pages max, avec le terme verrouillé dans chacun', () => {
    expect(TRIAL_CHAPTERS).toHaveLength(3);
    for (const c of TRIAL_CHAPTERS) {
      expect(c.pages.length).toBeGreaterThanOrEqual(1);
      expect(c.pages.length).toBeLessThanOrEqual(2);
      const text = c.pages.flatMap((p) => p.bubbles.map((b) => b.text)).join('');
      expect(text).toContain(LOCKED_TERM.source);
      expect(text).toContain('でござる'); // tic verbal du personnage
      expect(text).toMatch(/[぀-ゟ]/);
    }
    for (const p of TRIAL_CHAPTERS.flatMap((c) => c.pages)) {
      for (const b of p.bubbles) expect(b.lines.join('')).toBe(b.text);
    }
  });

  it('chapters.json correspond aux définitions ; PNG valides, légers ; dossier propre', async () => {
    expect(JSON.parse(await readFile(path.join(fixturesDir, 'chapters.json'), 'utf8'))).toEqual(chaptersTruth());
    for (const p of TRIAL_CHAPTERS.flatMap((c) => c.pages)) {
      const file = path.join(fixturesDir, `${p.name}.png`);
      expect(pngSize(new Uint8Array(await readFile(file)))).toEqual({ width: p.width, height: p.height });
      expect((await stat(file)).size).toBeLessThan(300_000);
    }
    const names = (await readdir(fixturesDir)).sort();
    expect(names).toEqual(['LICENSE.md', 'chapters.json', 'ch1-p1.png', 'ch1-p2.png', 'ch2-p1.png', 'ch2-p2.png', 'ch3-p1.png', 'ch3-p2.png', 'results'].sort());
    expect(await readFile(path.join(fixturesDir, 'LICENSE.md'), 'utf8')).toContain('CC0');
  });

  it('le glossaire est valide : terme verrouillé avec rendu français', () => {
    const entries = GLOSSARY.map((g) => parseGlossaryEntry(g));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ sourceTerm: LOCKED_TERM.source, locked: true, translations: { fr: LOCKED_TERM.target } });
  });
});

describe('verdict (ConsistencyChecker)', () => {
  const glossary = GLOSSARY.map((g) => parseGlossaryEntry(g));
  const chapter = (chapterId: string, translation: string): { chapterId: string; pages: Array<{ name: string; pageIndex: number; bubbles: Array<{ bubbleId: string; source: string; translation: string }> }> } => ({
    chapterId,
    pages: [{ name: `${chapterId}-p1`, pageIndex: 0, bubbles: [{ bubbleId: 'b1', source: '月影の刃を見せて', translation }] }],
  });

  it('la casse compte : « lame d\'ombre-lune » n\'est pas identique', async () => {
    const v = await computeVerdict(glossary, 'fr', [chapter('a', "Montre la lame d'ombre-lune")], ['a']);
    expect(v.verdict).toBe('non');
    expect(v.terms[0]!.chapters[0]!.gaps).toHaveLength(1);
  });

  it('un chapitre attendu mais non traité rend le verdict négatif', async () => {
    const v = await computeVerdict(glossary, 'fr', [chapter('a', "Montre la Lame d'Ombre-Lune")], ['a', 'b']);
    expect(v.verdict).toBe('non');
    expect(v.terms[0]!.reason).toBe('b : chapitre non traité');
  });
});

describe('CLI : arguments et clé', () => {
  it('plafond par défaut 1 EUR, jamais au-dessus', () => {
    expect(parseCliArgs([]).maxCostMicroEur).toBe(1_000_000);
    expect(parseCliArgs(['--max-cost-microeur', '250000']).maxCostMicroEur).toBe(250_000);
    expect(() => parseCliArgs(['--max-cost-microeur', '1000001'])).toThrow(RangeError);
    expect(() => parseCliArgs(['--max-cost-microeur', 'abc'])).toThrow(RangeError);
    expect(parseCliArgs([]).target).toBe('fr');
    expect(parseCliArgs(['--target', 'es']).target).toBe('es');
    expect(() => parseCliArgs(['--target', 'xx'])).toThrow(RangeError);
  });

  it('--base-url, --model, --dry-run', () => {
    expect(parseCliArgs(['--base-url', 'https://api.anthropic.com', '--model', 'claude-haiku-5-5', '--dry-run'])).toMatchObject({
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-haiku-5-5',
      dryRun: true,
    });
  });

  it("clé : ANTHROPIC_API_KEY, repli CLAUDE_API_KEY, sinon proxy ou rien (env fourni, jamais process.env)", () => {
    expect(resolveApiKey({ ANTHROPIC_API_KEY: ' a ', CLAUDE_API_KEY: 'b' }, false)).toBe('a');
    expect(resolveApiKey({ CLAUDE_API_KEY: 'b' }, false)).toBe('b');
    expect(resolveApiKey({}, false)).toBeUndefined();
    expect(resolveApiKey({}, true)).toBe('proxy-injected');
  });
});

describe('rejeu du JSON réel (après l\'essai réel)', () => {
  const file = path.join(fixturesDir, 'results', 'memory-trial.json');
  it.skipIf(!existsSync(file))('le JSON enregistré est cohérent : verdict recalculé, totaux, tarif, aucune clé', async () => {
    const raw = await readFile(file, 'utf8');
    const report = JSON.parse(raw) as TrialReport;
    expect(raw).not.toMatch(/sk-ant|x-api-key|proxy-injected/i);
    expect(report.trial).toBe('memory-trial');
    expect(report.maxCostMicroEur).toBeLessThanOrEqual(1_000_000);
    expect(report.totals.costMicroEur).toBeLessThanOrEqual(report.maxCostMicroEur);
    expect(report.totals.calls).toBe(report.chapters.reduce((n, c) => n + c.usage.calls, 0));
    expect(report.totals.costMicroEur).toBe(report.chapters.reduce((n, c) => n + c.usage.costMicroEur, 0));
    // L'enregistrement précède le tarif de relecture du cache : seuls les deux prix d'alors sont comparés.
    const { inputMicroEurPerMTok, outputMicroEurPerMTok } = resolvePricing(report.model, {});
    expect(report.pricing).toMatchObject({ inputMicroEurPerMTok, outputMicroEurPerMTok });
    expect(await replayVerdict(report)).toEqual(report.verdict);
  });
});
