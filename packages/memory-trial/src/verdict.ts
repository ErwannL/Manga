import { ConsistencyChecker, containsTerm, type GlossaryEntry } from '@manga/series-memory';

/** Une bulle traduite, telle qu'enregistrée dans le JSON de résultats. */
export interface TrialBubble {
  bubbleId: string;
  /** Texte lu par l'OCR (source réelle de la vérification : rien n'est supposé). */
  source: string;
  translation: string;
}

export interface TrialPage {
  name: string;
  pageIndex: number;
  bubbles: TrialBubble[];
}

export interface TrialChapterResult {
  chapterId: string;
  pages: TrialPage[];
}

export interface TermGap {
  page: string;
  bubbleId: string;
  source: string;
  translation: string;
}

export interface ChapterVerdict {
  chapterId: string;
  /** Bulles dont le texte lu contient le terme source verrouillé. */
  occurrences: number;
  /** Occurrences dont la traduction contient exactement le rendu imposé. */
  conforming: number;
  gaps: TermGap[];
}

export interface TermVerdict {
  term: string;
  expected: string;
  chapters: ChapterVerdict[];
  /** Vrai si, dans CHAQUE chapitre attendu, le terme est présent au moins une fois et toujours rendu à l'identique. */
  success: boolean;
  reason: string;
}

export interface Verdict {
  /** `oui` seulement si tous les termes verrouillés sont constants dans tous les chapitres. */
  verdict: 'oui' | 'non';
  terms: TermVerdict[];
}

/**
 * Verdict de cohérence du glossaire verrouillé via `ConsistencyChecker.check` (aucune correction), sur les
 * textes réellement lus (OCR) et traduits. Un chapitre sans occurrence du terme (OCR manqué, chapitre non
 * traité) rend le verdict négatif : on n'invente rien.
 */
export async function computeVerdict(
  glossary: GlossaryEntry[],
  targetLang: string,
  chapters: TrialChapterResult[],
  expectedChapterIds: string[],
): Promise<Verdict> {
  const locked = glossary.filter((g) => g.locked && g.translations[targetLang] !== undefined);
  const checker = new ConsistencyChecker(async () => locked);
  const terms: TermVerdict[] = [];

  for (const entry of locked) {
    const expected = entry.translations[targetLang] as string;
    const perChapter: ChapterVerdict[] = [];
    const problems: string[] = [];

    for (const chapterId of expectedChapterIds) {
      const chapter = chapters.find((c) => c.chapterId === chapterId);
      const items = (chapter?.pages ?? []).flatMap((p) =>
        p.bubbles.map((b) => ({ id: `${p.name}#${b.bubbleId}`, source: b.source, target: b.translation })),
      );
      const where = (id: string): { page: string; bubbleId: string } => {
        const [page = '', bubbleId = ''] = id.split('#');
        return { page, bubbleId };
      };
      const occurrenceItems = items.filter((i) => containsTerm(i.source, entry.sourceTerm));
      // Détection du ConsistencyChecker (insensible à la casse) + contrôle de la forme exacte (identique).
      const issues = (await checker.check(targetLang, items)).filter((i) => i.term === entry.sourceTerm);
      const gapIds = new Set(issues.map((i) => i.itemId));
      for (const i of occurrenceItems) if (!i.target.includes(expected)) gapIds.add(i.id);
      const gaps: TermGap[] = occurrenceItems
        .filter((i) => gapIds.has(i.id))
        .map((i) => ({ ...where(i.id), source: i.source, translation: i.target }));
      perChapter.push({
        chapterId,
        occurrences: occurrenceItems.length,
        conforming: occurrenceItems.length - gaps.length,
        gaps,
      });
      if (chapter === undefined) problems.push(`${chapterId} : chapitre non traité`);
      else if (occurrenceItems.length === 0) problems.push(`${chapterId} : terme absent du texte lu`);
      else if (gaps.length > 0) problems.push(`${chapterId} : ${gaps.length} écart(s)`);
    }

    const success = problems.length === 0;
    terms.push({
      term: entry.sourceTerm,
      expected,
      chapters: perChapter,
      success,
      reason: success ? `« ${expected} » présent et identique dans les ${expectedChapterIds.length} chapitres` : problems.join(' ; '),
    });
  }

  return { verdict: terms.length > 0 && terms.every((t) => t.success) ? 'oui' : 'non', terms };
}
