import trial from '../../../../packages/memory-trial/fixtures/results/memory-trial.json';

/**
 * Textes de la section « mémoire de série » : issus de l'essai réel (packages/memory-trial, pages CC0 créées par le projet).
 * Rien n'est inventé ici : on ne fait que piocher des phrases et des chiffres dans memory-trial.json.
 */
export interface TrialBubble {
  chapter: number;
  source: string;
  translation: string;
}

const typo = (s: string): string => s.replaceAll("'", '’');

function bubble(chapterIndex: number, pageIndex: number, bubbleIndex: number): TrialBubble {
  const b = trial.chapters[chapterIndex]?.pages[pageIndex]?.bubbles[bubbleIndex];
  if (!b) throw new Error(`bulle introuvable dans l’essai : ${chapterIndex}/${pageIndex}/${bubbleIndex}`);
  return { chapter: chapterIndex + 1, source: b.source.replaceAll('\n', ''), translation: typo(b.translation) };
}

/** Une bulle par chapitre où le sabre apparaît ; les coordonnées de rognage sont dans la page d'accueil. */
export const SEQUENCE = [bubble(0, 0, 0), bubble(1, 1, 1), bubble(2, 0, 1)] as const;

const term = trial.verdict.terms[0];
if (!term) throw new Error('terme de glossaire absent de l’essai');

export const GLOSSARY = {
  source: term.term,
  expected: typo(term.expected),
  chapters: term.chapters.length,
  occurrences: term.chapters.reduce((n, c) => n + c.occurrences, 0),
  conforming: term.chapters.reduce((n, c) => n + c.conforming, 0),
  success: term.success,
} as const;

/** Variantes de politesse de Kotetsu, rendues pour le « ござる » japonais, avec leur chapitre. */
export const VOICE_SAMPLES = [
  { chapter: 1, text: typo(trial.chapters[0]?.pages[1]?.bubbles[1]?.translation ?? '') },
  { chapter: 2, text: typo(trial.chapters[1]?.pages[0]?.bubbles[0]?.translation ?? '') },
  { chapter: 3, text: typo(trial.chapters[2]?.pages[1]?.bubbles[2]?.translation ?? '') },
] as const;

export const CHAPTER_COUNT = trial.chapters.length;
