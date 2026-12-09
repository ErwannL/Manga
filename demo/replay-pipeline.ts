import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bubble, ChapterContext, OcrResult, Page, PipelineResult, Translation, TranslationPipeline } from '@manga/pipeline';

/**
 * Pipeline « rejeu » : renvoie les VRAIS résultats Claude enregistrés dans le dépôt, sans aucun appel réseau ni IA.
 * L'image reçue est reconnue par son empreinte SHA-256 parmi les fixtures (CC0) ; la langue cible choisit le fichier :
 * - `fr` : packages/pipeline/fixtures/results/anthropic-fr.json (Sonnet) et memory-trial.json (Sonnet, 3 chapitres) ;
 * - `es` : packages/pipeline/fixtures/results/anthropic-es.json (Haiku, page-01-ja seulement).
 * Toute autre combinaison est une erreur explicite : la démo ne fabrique jamais de résultat.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PIPELINE_FIXTURES = join(ROOT, 'packages/pipeline/fixtures');
const TRIAL_FIXTURES = join(ROOT, 'packages/memory-trial/fixtures');

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

interface RecordedPage {
  name: string;
  pageIndex: number;
  bubbles: Bubble[];
  ocr: OcrResult[];
  translations: Translation[];
}
interface PipelineResults {
  pages: RecordedPage[];
}
interface TrialResults {
  chapters: Array<{ chapterId: string; pages: Array<{ name: string; bubbles: Array<{ bubbleId: string; source: string; translation: string }> }> }>;
  verdict: TrialVerdict;
}
export interface TrialVerdict {
  verdict: string;
  terms: Array<{
    term: string;
    expected: string;
    chapters: Array<{ chapterId: string; occurrences: number; conforming: number }>;
    success: boolean;
    reason: string;
  }>;
}
interface TrialLayout {
  chapterId: string;
  pages: Array<{ name: string; sourceLang: string; bubbles: Array<{ cx: number; cy: number; rx: number; ry: number }> }>;
}

export interface DemoPageInfo {
  name: string;
  /** Fichier PNG (CC0) dans les fixtures. */
  file: string;
  sourceLang: string;
  chapterId?: string;
}

const pipelineResults = {
  fr: readJson<PipelineResults>(join(PIPELINE_FIXTURES, 'results/anthropic-fr.json')),
  es: readJson<PipelineResults>(join(PIPELINE_FIXTURES, 'results/anthropic-es.json')),
};
const trialResults = readJson<TrialResults>(join(TRIAL_FIXTURES, 'results/memory-trial.json'));
const trialLayout = readJson<TrialLayout[]>(join(TRIAL_FIXTURES, 'chapters.json'));
const pipelinePages = readJson<Array<{ name: string; sourceLang: string }>>(join(PIPELINE_FIXTURES, 'pages.json'));

/** Toutes les pages que la démo sait afficher (images CC0 du dépôt). */
export const DEMO_PAGES: DemoPageInfo[] = [
  ...pipelinePages.map((p) => ({ name: p.name, file: join(PIPELINE_FIXTURES, `${p.name}.png`), sourceLang: p.sourceLang })),
  ...trialLayout.flatMap((c) =>
    c.pages.map((p) => ({ name: p.name, file: join(TRIAL_FIXTURES, `${p.name}.png`), sourceLang: p.sourceLang, chapterId: c.chapterId })),
  ),
];

/** Verdict enregistré de l'essai « mémoire de série » (terme du glossaire constant sur 3 chapitres). */
export const TRIAL_VERDICT: TrialVerdict = trialResults.verdict;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const nameByHash = new Map(DEMO_PAGES.map((p) => [sha256(readFileSync(p.file)), p.name]));

type Recorded = Pick<PipelineResult, 'bubbles' | 'ocr' | 'translations'>;

/** Résultat enregistré d'une page pour une langue cible, ou undefined s'il n'en existe pas. */
function recorded(name: string, targetLang: string): Recorded | undefined {
  if (targetLang === 'fr' || targetLang === 'es') {
    const found = pipelineResults[targetLang].pages.find((p) => p.name === name);
    if (found) return { bubbles: found.bubbles, ocr: found.ocr, translations: found.translations };
  }
  if (targetLang === 'fr') {
    const layout = trialLayout.flatMap((c) => c.pages).find((p) => p.name === name);
    const page = trialResults.chapters.flatMap((c) => c.pages).find((p) => p.name === name);
    if (!page || !layout) return undefined;
    // L'essai enregistre le texte, pas les boîtes : on reprend l'ellipse de chaque bulle dessinée par le gabarit.
    const bubbles: Bubble[] = page.bubbles.map((b, i) => {
      const e = layout.bubbles[i];
      if (!e) throw new Error(`Bulle ${b.bubbleId} sans gabarit pour ${name}`);
      return { id: b.bubbleId, bbox: { x: e.cx - e.rx, y: e.cy - e.ry, width: e.rx * 2, height: e.ry * 2 }, readingOrder: i };
    });
    return {
      bubbles,
      ocr: page.bubbles.map((b) => ({ bubbleId: b.bubbleId, text: b.source, sourceLang: layout.sourceLang as OcrResult['sourceLang'], confidence: 1 })),
      translations: page.bubbles.map((b) => ({ bubbleId: b.bubbleId, text: b.translation, targetLang: 'fr' as const })),
    };
  }
  return undefined;
}

/** Textes traduits enregistrés d'une page, dans l'ordre de lecture (la démo vérifie que l'overlay les affiche tels quels). */
export function recordedTranslations(name: string, targetLang: string): string[] {
  const r = recorded(name, targetLang);
  if (!r) throw new Error(`Aucun résultat enregistré pour ${name} → ${targetLang}`);
  return [...r.bubbles].sort((a, b) => a.readingOrder - b.readingOrder).map((b) => r.translations.find((t) => t.bubbleId === b.id)?.text ?? '');
}

export interface ReplayPipeline extends TranslationPipeline {
  /** Pages rejouées (« nom:langue »), dans l'ordre : aucun résultat ne sort du processus ni n'est fabriqué. */
  readonly replayed: string[];
}

export function createReplayPipeline(): ReplayPipeline {
  const replayed: string[] = [];
  return {
    replayed,
    processPage(page: Page, context: ChapterContext): Promise<PipelineResult> {
      const name = nameByHash.get(sha256(page.image));
      if (!name) return Promise.reject(new Error('Image inconnue du rejeu : seules les fixtures CC0 du dépôt sont rejouables'));
      const result = recorded(name, context.targetLang);
      if (!result) return Promise.reject(new Error(`Aucun résultat enregistré pour ${name} → ${context.targetLang}`));
      replayed.push(`${name}:${context.targetLang}`);
      return Promise.resolve({ pageIndex: page.index, ...result, output: page });
    },
    processChapter: () => Promise.reject(new Error('Non utilisé par la démo')),
  };
}
