import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateFormat, type DetectedBubble, type FormatMetrics, type FormatTruth } from '../src/fixtures/formats-eval.js';

/** Rejoue l'essai réel enregistré (`fixtures/results/formats-haiku.json`) : aucun réseau, aucune clé. */
interface Trial {
  model: string;
  effort: string;
  targetLang: string;
  maxRetries: number;
  hardCapMicroEur: number;
  totals: { calls: number; inputTokens: number; outputTokens: number; costMicroEur: number };
  stopped?: string;
  formats: Array<{
    name: string;
    processed: boolean;
    expectedBubbles: number;
    detected: DetectedBubble[];
    usage: { calls: number; inputTokens: number; outputTokens: number; costMicroEur: number };
    metrics: FormatMetrics;
  }>;
}

const read = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')) as T;
const trial = read<Trial>('../fixtures/results/formats-haiku.json');
const truth = read<Array<FormatTruth & { sourceLang: string }>>('../fixtures/formats/formats.json');

afterEach(() => vi.unstubAllGlobals());

describe('essai réel enregistré : formats, Haiku, cible fr', () => {
  it('rejoue sans réseau', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('réseau interdit')));
    vi.stubGlobal('fetch', fetchSpy);
    for (const f of trial.formats) {
      const t = truth.find((x) => x.name === f.name);
      expect(t).toBeDefined();
      if (t) evaluateFormat(t, f.detected);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('les métriques enregistrées correspondent à la vérité terrain', () => {
    expect(trial.formats.map((f) => f.name).sort()).toEqual(truth.map((t) => t.name).sort());
    for (const f of trial.formats) {
      const t = truth.find((x) => x.name === f.name);
      if (!t) throw new Error(`vérité terrain absente : ${f.name}`);
      expect(f.expectedBubbles).toBe(t.bubbles.length);
      expect(evaluateFormat(t, f.detected)).toEqual(f.metrics);
    }
  });

  it('une bande, trois pages : traduction française non vide pour chaque bulle détectée', () => {
    expect(trial.targetLang).toBe('fr');
    for (const f of trial.formats) {
      expect(f.processed).toBe(true);
      for (const b of f.detected) {
        expect(b.sourceText.trim()).not.toBe('');
        expect(b.translatedText.trim()).not.toBe('');
        expect(b.translatedText).not.toBe(b.sourceText);
      }
    }
  });

  it('respecte le budget : modèle Haiku, effort low, sans relance, coût sous le plafond de 0,02 €', () => {
    expect(trial.model).toBe('claude-haiku-5-5');
    expect(trial.effort).toBe('low');
    expect(trial.maxRetries).toBe(0);
    expect(trial.hardCapMicroEur).toBe(20_000);
    expect(trial.stopped).toBeUndefined();
    const sum = (k: 'calls' | 'inputTokens' | 'outputTokens' | 'costMicroEur'): number => trial.formats.reduce((n, f) => n + f.usage[k], 0);
    expect(trial.totals).toEqual({ calls: sum('calls'), inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), costMicroEur: sum('costMicroEur') });
    expect(trial.totals.costMicroEur).toBeLessThanOrEqual(trial.hardCapMicroEur);
  });
});
