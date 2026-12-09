import type { BubbleReview, BubbleReviewStatus, HistoryEvent, PageStatus, SeriesRole, WorkPage } from '@manga/shared';
import { frTranslator } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';

/** Ce que le workflow serveur apporte à l'éditeur : rôle, page, historique, et l'envoi de commentaires. */
export interface ReviewContext {
  role: SeriesRole;
  /** Page enregistrée sur le serveur ; undefined tant qu'aucune traduction n'a été enregistrée. */
  page: WorkPage | undefined;
  history: HistoryEvent[];
  /** Publie un commentaire sur une bulle (0-based) puis recharge l'historique ; undefined : commentaire impossible. */
  comment: ((bubbleIndex: number, text: string) => Promise<void>) | undefined;
  /** Validations serveur à jour (non périmées) : indice de bulle (0-based) -> texte serveur validé. */
  validated: Map<number, string>;
  /** Bulles dont une modification a été demandée côté serveur (revue non périmée). */
  changesRequested: Set<number>;
  /**
   * Valide la bulle (0-based), demande une modification, ou retire la revue (null), sur le texte enregistré
   * sur le serveur, puis recharge les revues. undefined : pas d'écriture serveur possible (page non enregistrée,
   * rôle sans droit de relecture, revues indisponibles) : l'éditeur retombe sur la validation locale.
   */
  reviewBubble: ((bubbleIndex: number, status: BubbleReviewStatus | null) => Promise<void>) | undefined;
}

/** Revues serveur encore valables d'une page : texte validé par bulle et bulles à modifier (les revues périmées sont ignorées). */
export function serverReviewState(
  page: WorkPage | undefined,
  reviews: BubbleReview[],
): { validated: Map<number, string>; changesRequested: Set<number> } {
  const validated = new Map<number, string>();
  const changesRequested = new Set<number>();
  for (const r of reviews) {
    const text = page?.bubbles[r.bubbleIndex]?.translatedText;
    if (r.stale || text === undefined) continue;
    if (r.status === 'validated') validated.set(r.bubbleIndex, text);
    else changesRequested.add(r.bubbleIndex);
  }
  return { validated, changesRequested };
}

/** Logique pure de l'éditeur de relecture (aucun accès au DOM) : différences, statuts, navigation, raccourcis. */

// --- Différences de texte -----------------------------------------------------------------

export interface DiffOp {
  kind: 'same' | 'ins' | 'del';
  text: string;
}

/** Découpe en mots, espaces et ponctuation (la concaténation des jetons redonne le texte). */
export function tokenize(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_'’-]/gu) ?? [];
}

/** Au-delà, on ne calcule pas de différence fine (table de 600 × 600 au pire) : tout l'ancien texte barré, tout le nouveau inséré. */
const MAX_TOKENS = 600;

/** Différence au niveau des mots (plus longue sous-suite commune) ; les suites de même nature sont fusionnées. */
export function diffWords(before: string, after: string): DiffOp[] {
  if (before === after) return before === '' ? [] : [{ kind: 'same', text: before }];
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    return [...(before ? [{ kind: 'del' as const, text: before }] : []), ...(after ? [{ kind: 'ins' as const, text: after }] : [])];
  }
  const w = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] =
        a[i] === b[j] ? (lcs[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(lcs[(i + 1) * w + j] ?? 0, lcs[i * w + j + 1] ?? 0);
    }
  }
  const ops: DiffOp[] = [];
  const push = (kind: DiffOp['kind'], text: string): void => {
    const last = ops[ops.length - 1];
    if (last && last.kind === kind) last.text += text;
    else ops.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push('same', a[i] as string);
      i++;
      j++;
    } else if (j < b.length && (i === a.length || (lcs[i * w + j + 1] ?? 0) > (lcs[(i + 1) * w + j] ?? 0))) {
      push('ins', b[j] as string);
      j++;
    } else {
      push('del', a[i] as string);
      i++;
    }
  }
  return ops;
}

export const hasChanges = (ops: DiffOp[]): boolean => ops.some((o) => o.kind !== 'same');

// --- Statut d'une bulle -------------------------------------------------------------------

export type BubbleStatus = 'todo' | 'translated' | 'review' | 'validated' | 'untranslated';

/** Libellé d'un statut de bulle dans la langue de l'interface. */
export const bubbleStatusLabel = (status: BubbleStatus, tr: AppTranslator = frTranslator): string => tr.t(`ed.status.${status}`);

export interface StatusInput {
  text: string;
  sourceText: string;
  /** La traduction automatique a échoué pour cette bulle : `text` est le texte d'origine. */
  untranslated: boolean;
  /** Texte validé localement par l'utilisateur (undefined : pas de validation). */
  validatedText: string | undefined;
  /** Statut de la page liée côté serveur ; undefined si la page n'est pas liée ou pas encore enregistrée. */
  pageStatus: PageStatus | undefined;
  /** Un relecteur a demandé une modification sur cette bulle (commentaire de bulle depuis la dernière soumission). */
  changeRequested: boolean;
}

/** Statut affiché d'une bulle, dérivé du texte, des validations locales et de l'état de la page. */
export function deriveStatus(i: StatusInput): BubbleStatus {
  const text = i.text.trim();
  if (i.untranslated && text === i.sourceText.trim()) return 'untranslated';
  if (text === '') return 'todo';
  if (i.pageStatus === 'approved' || i.validatedText === i.text) return 'validated';
  if (i.changeRequested || i.pageStatus === 'in_review') return 'review';
  return 'translated';
}

export function progress(statuses: BubbleStatus[]): { done: number; total: number; ratio: number } {
  const done = statuses.filter((s) => s === 'validated').length;
  return { done, total: statuses.length, ratio: statuses.length === 0 ? 0 : done / statuses.length };
}

// --- Historique ---------------------------------------------------------------------------

/** Ordre chronologique (le serveur ne le garantit pas) ; l'identifiant départage les dates égales. */
export function chronological(events: HistoryEvent[]): HistoryEvent[] {
  return [...events].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function lastSubmitIndex(events: HistoryEvent[]): number {
  for (let k = events.length - 1; k >= 0; k--) {
    const e = events[k];
    if (e?.type === 'transition' && e.toStatus === 'in_review') return k;
  }
  return -1;
}

/**
 * Texte de chaque bulle au moment de la dernière soumission en relecture : on remonte les modifications
 * enregistrées depuis (les plus récentes d'abord) en restaurant leur « avant ». Sans soumission connue,
 * le texte du serveur sert de référence.
 */
export function baselineTexts(serverTexts: string[], history: HistoryEvent[]): string[] {
  const events = chronological(history);
  const texts = [...serverTexts];
  const from = lastSubmitIndex(events);
  if (from < 0) return texts;
  for (let k = events.length - 1; k > from; k--) {
    const e = events[k];
    if (e?.type === 'bubble_edit' && e.bubbleIndex !== null && e.before !== null && e.bubbleIndex < texts.length) {
      texts[e.bubbleIndex] = e.before;
    }
  }
  return texts;
}

/** Bulles sur lesquelles un relecteur a demandé une modification depuis la dernière soumission. */
export function changeRequests(history: HistoryEvent[]): Set<number> {
  const events = chronological(history);
  const out = new Set<number>();
  for (const e of events.slice(lastSubmitIndex(events) + 1)) {
    if (e.type === 'comment' && e.bubbleIndex !== null && e.authorRole !== 'translator') out.add(e.bubbleIndex);
  }
  return out;
}

/** Commentaires d'une bulle, du plus ancien au plus récent. */
export function bubbleThread(history: HistoryEvent[], index: number): HistoryEvent[] {
  return chronological(history).filter((e) => e.type === 'comment' && e.bubbleIndex === index);
}

/** Interface de relecture : un relecteur ou le propriétaire, sur une page soumise. */
export function isReviewMode(role: SeriesRole | undefined, status: PageStatus | undefined): boolean {
  return role !== undefined && role !== 'translator' && status === 'in_review';
}

// --- Navigation et raccourcis -------------------------------------------------------------

/** Indice voisin, sans boucle : on reste sur la première / dernière bulle ; -1 si aucune bulle. */
export function stepIndex(current: number | undefined, count: number, dir: 1 | -1): number {
  if (count === 0) return -1;
  if (current === undefined || current < 0) return dir === 1 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + dir));
}

export type ShortcutAction = 'next' | 'prev' | 'validate' | 'help' | 'edit' | 'leave' | 'close-help';

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Raccourci correspondant à une touche. `typing` : le focus est dans un champ de saisie, où les touches simples
 * (j, k, ?, Entrée) restent de la saisie ; Ctrl+Entrée et Échap y restent actifs.
 */
export function shortcutFor(e: KeyLike, typing: boolean): ShortcutAction | undefined {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && e.key === 'Enter') return 'validate';
  if (e.key === 'Escape') return typing ? 'leave' : 'close-help';
  if (mod || e.altKey || typing) return undefined;
  switch (e.key) {
    case 'j':
      return 'next';
    case 'k':
      return 'prev';
    case '?':
      return 'help';
    case 'Enter':
      return 'edit';
    default:
      return undefined;
  }
}

/** Raccourcis affichés dans l'aide (touches et libellés dans la langue de l'interface). */
export function shortcuts(tr: AppTranslator = frTranslator): ReadonlyArray<{ keys: string[]; label: string }> {
  const enter = tr.t('ed.key.enter');
  return [
    { keys: ['j'], label: tr.t('ed.shortcut.next') },
    { keys: ['k'], label: tr.t('ed.shortcut.prev') },
    { keys: [enter], label: tr.t('ed.shortcut.edit') },
    { keys: ['Ctrl', enter], label: tr.t('ed.shortcut.validate') },
    { keys: [tr.t('ed.key.escape')], label: tr.t('ed.shortcut.leave') },
    { keys: ['Ctrl', 'Z'], label: tr.t('ed.shortcut.undo') },
    { keys: ['Ctrl', 'Y'], label: tr.t('ed.shortcut.redo') },
    { keys: ['?'], label: tr.t('ed.shortcut.help') },
  ];
}
