import { describe, expect, it } from 'vitest';
import type { BubbleReview, HistoryEvent, WorkPage } from '@manga/shared';
import {
  baselineTexts,
  bubbleThread,
  changeRequests,
  deriveStatus,
  diffWords,
  hasChanges,
  isReviewMode,
  progress,
  serverReviewState,
  shortcutFor,
  stepIndex,
  tokenize,
} from '../src/editor/review-model.js';
import type { KeyLike, StatusInput } from '../src/editor/review-model.js';
import { timelineEntry } from '../src/editor/workflow-model.js';

const apply = (ops: ReturnType<typeof diffWords>, side: 'before' | 'after'): string =>
  ops.filter((o) => o.kind === 'same' || o.kind === (side === 'before' ? 'del' : 'ins')).map((o) => o.text).join('');

describe('diffWords (différence au niveau des mots)', () => {
  it('textes identiques : un seul bloc inchangé, pas de changement', () => {
    expect(diffWords('Bonjour le monde', 'Bonjour le monde')).toEqual([{ kind: 'same', text: 'Bonjour le monde' }]);
    expect(hasChanges(diffWords('a', 'a'))).toBe(false);
    expect(diffWords('', '')).toEqual([]);
  });

  it('remplacement d’un mot : suppression puis insertion, le reste est conservé', () => {
    const ops = diffWords('Je suis content', 'Je suis heureux');
    expect(ops).toEqual([
      { kind: 'same', text: 'Je suis ' },
      { kind: 'del', text: 'content' },
      { kind: 'ins', text: 'heureux' },
    ]);
  });

  it('insertion pure et suppression pure', () => {
    expect(diffWords('Salut', 'Salut tout le monde')).toEqual([
      { kind: 'same', text: 'Salut' },
      { kind: 'ins', text: ' tout le monde' },
    ]);
    expect(diffWords('Salut tout le monde', 'Salut')).toEqual([
      { kind: 'same', text: 'Salut' },
      { kind: 'del', text: ' tout le monde' },
    ]);
  });

  it('texte vide d’un côté : tout est inséré ou supprimé', () => {
    expect(diffWords('', 'Neuf')).toEqual([{ kind: 'ins', text: 'Neuf' }]);
    expect(diffWords('Ancien', '')).toEqual([{ kind: 'del', text: 'Ancien' }]);
  });

  it('reconstitue toujours l’ancien et le nouveau texte (accents, apostrophes, ponctuation, retours à la ligne)', () => {
    const pairs: Array<[string, string]> = [
      ["Qu'est-ce que c'est ?", "Qu’est-ce que c’était ?!"],
      ['Hé !\nAttends…', 'Hé ! Attends un peu…'],
      ['Où es-tu allé ?', 'Où êtes-vous allés ?'],
      ['un deux trois quatre', 'trois un quatre deux'],
    ];
    for (const [a, b] of pairs) {
      const ops = diffWords(a, b);
      expect(apply(ops, 'before')).toBe(a);
      expect(apply(ops, 'after')).toBe(b);
    }
  });

  it('textes énormes : repli borné sans table quadratique', () => {
    const a = 'mot '.repeat(1000);
    const b = 'autre '.repeat(1000);
    expect(diffWords(a, b)).toEqual([
      { kind: 'del', text: a },
      { kind: 'ins', text: b },
    ]);
  });

  it('tokenize : la concaténation redonne le texte', () => {
    const t = "L'été, c’est   chaud !\n";
    expect(tokenize(t).join('')).toBe(t);
  });
});

describe('deriveStatus (statut d’une bulle)', () => {
  const base: StatusInput = {
    text: 'Bonjour',
    sourceText: 'こんにちは',
    untranslated: false,
    validatedText: undefined,
    pageStatus: undefined,
    changeRequested: false,
  };
  it('à traduire : texte vide', () => {
    expect(deriveStatus({ ...base, text: '   ' })).toBe('todo');
  });
  it('traduit : texte présent, aucune relecture en cours', () => {
    expect(deriveStatus(base)).toBe('translated');
    expect(deriveStatus({ ...base, pageStatus: 'draft' })).toBe('translated');
  });
  it('non traduit : traduction automatique absente et texte d’origine conservé', () => {
    expect(deriveStatus({ ...base, untranslated: true, text: 'こんにちは' })).toBe('untranslated');
  });
  it('non traduit disparaît dès que l’utilisateur traduit à la main', () => {
    expect(deriveStatus({ ...base, untranslated: true, text: 'Salut' })).toBe('translated');
  });
  it('à relire : page en relecture ou modification demandée', () => {
    expect(deriveStatus({ ...base, pageStatus: 'in_review' })).toBe('review');
    expect(deriveStatus({ ...base, pageStatus: 'changes_requested', changeRequested: true })).toBe('review');
  });
  it('validé : validation locale du même texte, ou page approuvée', () => {
    expect(deriveStatus({ ...base, validatedText: 'Bonjour' })).toBe('validated');
    expect(deriveStatus({ ...base, validatedText: 'Bonjour', pageStatus: 'in_review' })).toBe('validated');
    expect(deriveStatus({ ...base, pageStatus: 'approved' })).toBe('validated');
  });
  it('une modification du texte retire la validation locale', () => {
    expect(deriveStatus({ ...base, text: 'Bonjour !', validatedText: 'Bonjour' })).toBe('translated');
  });
  it('un texte vidé n’est jamais validé, même si la page est approuvée', () => {
    expect(deriveStatus({ ...base, text: '', pageStatus: 'approved', validatedText: '' })).toBe('todo');
  });
});

describe('progress', () => {
  it('compte les bulles validées', () => {
    expect(progress(['validated', 'todo', 'validated', 'review'])).toEqual({ done: 2, total: 4, ratio: 0.5 });
  });
  it('aucune bulle : 0/0, sans division par zéro', () => {
    expect(progress([])).toEqual({ done: 0, total: 0, ratio: 0 });
  });
});

const ev = (n: number, over: Partial<HistoryEvent>): HistoryEvent => ({
  id: `e${n}`, seriesId: 's', chapterId: 'c', pageIndex: 0, type: 'comment', authorId: null, authorLabel: 'Alice',
  authorRole: 'translator', createdAt: `2026-12-08T10:0${n}:00.000Z`, bubbleIndex: null, before: null, after: null,
  fromStatus: null, toStatus: null, comment: null, ...over,
});

describe('historique : référence de relecture, demandes, fil', () => {
  const submit = ev(2, { type: 'transition', fromStatus: 'draft', toStatus: 'in_review' });
  const history = [
    ev(1, { type: 'bubble_edit', bubbleIndex: 0, before: 'brouillon', after: 'v1' }),
    submit,
    ev(3, { type: 'bubble_edit', bubbleIndex: 0, before: 'v1', after: 'v2', authorRole: 'proofreader' }),
    ev(4, { type: 'bubble_edit', bubbleIndex: 0, before: 'v2', after: 'v3', authorRole: 'proofreader' }),
    ev(5, { type: 'comment', bubbleIndex: 1, comment: 'Trop littéral', authorRole: 'proofreader' }),
    ev(6, { type: 'comment', bubbleIndex: 1, comment: 'Corrigé', authorRole: 'translator' }),
  ];

  it('baselineTexts : texte au moment de la soumission, quel que soit l’ordre reçu', () => {
    expect(baselineTexts(['v3', 'b'], history)).toEqual(['v1', 'b']);
    expect(baselineTexts(['v3', 'b'], [...history].reverse())).toEqual(['v1', 'b']);
  });
  it('baselineTexts : sans soumission connue, le texte du serveur sert de référence', () => {
    expect(baselineTexts(['x'], [history[0] as HistoryEvent])).toEqual(['x']);
  });
  it('baselineTexts : ignore une bulle hors limites', () => {
    expect(baselineTexts(['v3'], [submit, ev(3, { type: 'bubble_edit', bubbleIndex: 9, before: 'z', after: 'y' })])).toEqual(['v3']);
  });
  it('changeRequests : seuls les commentaires de bulle du relecteur depuis la dernière soumission', () => {
    expect([...changeRequests(history)]).toEqual([1]);
    expect(changeRequests([ev(1, { type: 'comment', bubbleIndex: 0, comment: 'avant', authorRole: 'proofreader' }), submit]).size).toBe(0);
  });
  it('bubbleThread : commentaires d’une bulle, du plus ancien au plus récent', () => {
    expect(bubbleThread(history, 1).map((e) => e.comment)).toEqual(['Trop littéral', 'Corrigé']);
    expect(bubbleThread(history, 0)).toEqual([]);
  });
  it('isReviewMode : relecteur ou propriétaire sur une page en relecture', () => {
    expect(isReviewMode('proofreader', 'in_review')).toBe(true);
    expect(isReviewMode('owner', 'in_review')).toBe(true);
    expect(isReviewMode('translator', 'in_review')).toBe(false);
    expect(isReviewMode('proofreader', 'draft')).toBe(false);
    expect(isReviewMode(undefined, undefined)).toBe(false);
  });
  it('timelineEntry : titre, différence de texte et auteur', () => {
    const edit = timelineEntry(history[2] as HistoryEvent);
    expect(edit).toMatchObject({ type: 'bubble_edit', title: 'Texte modifié de la bulle 1', edit: { before: 'v1', after: 'v2' } });
    expect(edit.meta).toBe('Alice · Correcteur · 2026-12-08 10:03');
    expect(timelineEntry({ ...(history[2] as HistoryEvent), authorLabel: 'Correcteur' }).meta).toBe('Correcteur · 2026-12-08 10:03');
    expect(timelineEntry(submit).title).toBe('Brouillon → En relecture');
    expect(timelineEntry(history[4] as HistoryEvent)).toMatchObject({ title: 'Commentaire de la bulle 2', detail: 'Trop littéral' });
  });
});

describe('navigation clavier entre bulles (j / k)', () => {
  it('avance et recule sans boucler', () => {
    expect(stepIndex(0, 3, 1)).toBe(1);
    expect(stepIndex(1, 3, -1)).toBe(0);
    expect(stepIndex(2, 3, 1)).toBe(2);
    expect(stepIndex(0, 3, -1)).toBe(0);
  });
  it('sans sélection : j va à la première bulle, k à la dernière', () => {
    expect(stepIndex(undefined, 3, 1)).toBe(0);
    expect(stepIndex(undefined, 3, -1)).toBe(2);
    expect(stepIndex(-1, 3, 1)).toBe(0);
  });
  it('aucune bulle : -1', () => {
    expect(stepIndex(undefined, 0, 1)).toBe(-1);
    expect(stepIndex(0, 0, -1)).toBe(-1);
  });
});

describe('shortcutFor (raccourcis)', () => {
  const key = (k: string, over: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });
  it('hors saisie : j, k, ?, Entrée', () => {
    expect(shortcutFor(key('j'), false)).toBe('next');
    expect(shortcutFor(key('k'), false)).toBe('prev');
    expect(shortcutFor(key('?', { shiftKey: true }), false)).toBe('help');
    expect(shortcutFor(key('Enter'), false)).toBe('edit');
  });
  it('dans un champ de saisie : les touches simples restent de la saisie', () => {
    for (const k of ['j', 'k', '?', 'Enter']) expect(shortcutFor(key(k), true)).toBeUndefined();
  });
  it('Ctrl+Entrée (ou Cmd+Entrée) valide, y compris dans un champ', () => {
    expect(shortcutFor(key('Enter', { ctrlKey: true }), true)).toBe('validate');
    expect(shortcutFor(key('Enter', { metaKey: true }), false)).toBe('validate');
  });
  it('Échap quitte le champ de saisie', () => {
    expect(shortcutFor(key('Escape'), true)).toBe('leave');
    expect(shortcutFor(key('Escape'), false)).toBe('close-help');
  });
  it('les combinaisons avec Ctrl ou Alt n’activent pas j / k', () => {
    expect(shortcutFor(key('j', { ctrlKey: true }), false)).toBeUndefined();
    expect(shortcutFor(key('k', { altKey: true }), false)).toBeUndefined();
  });
});

describe('serverReviewState (validations par bulle venues du serveur)', () => {
  const page: WorkPage = {
    id: '5f6f2b7e-7b6a-4d6e-8f55-0a1b2c3d4e5f',
    seriesId: 's',
    chapterId: 'c',
    pageIndex: 0,
    status: 'in_review',
    version: 1,
    bubbles: [
      { sourceText: 'a', translatedText: 'Bonjour' },
      { sourceText: 'b', translatedText: 'Salut' },
      { sourceText: 'c', translatedText: 'Ciao' },
    ],
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
  };
  const review = (bubbleIndex: number, status: BubbleReview['status'], stale = false): BubbleReview => ({
    bubbleIndex, status, textHash: 'a'.repeat(64), reviewerId: null, updatedAt: '2026-12-09T10:00:00.000Z', stale,
  });

  it('restitue le texte serveur validé et les bulles à modifier', () => {
    const state = serverReviewState(page, [review(0, 'validated'), review(2, 'changes_requested')]);
    expect([...state.validated]).toEqual([[0, 'Bonjour']]);
    expect([...state.changesRequested]).toEqual([2]);
  });

  it('ignore les revues périmées et celles d’une bulle qui n’existe plus', () => {
    const state = serverReviewState(page, [review(1, 'validated', true), review(2, 'changes_requested', true), review(7, 'validated')]);
    expect(state.validated.size).toBe(0);
    expect(state.changesRequested.size).toBe(0);
  });

  it('sans page enregistrée : aucune revue', () => {
    const state = serverReviewState(undefined, [review(0, 'validated')]);
    expect(state.validated.size + state.changesRequested.size).toBe(0);
  });

  it('une revue validée sert de texte validé à deriveStatus : valide tant que le texte local est celui du serveur', () => {
    const base: StatusInput = {
      text: 'Bonjour', sourceText: 'a', untranslated: false, validatedText: undefined, pageStatus: 'in_review', changeRequested: false,
    };
    const validatedText = serverReviewState(page, [review(0, 'validated')]).validated.get(0);
    expect(deriveStatus({ ...base, validatedText })).toBe('validated');
    expect(deriveStatus({ ...base, text: 'Bonjour à toi', validatedText })).toBe('review'); // modifié localement : plus validé
  });
});
