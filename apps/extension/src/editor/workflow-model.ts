import { availableActions, canEditBubbles } from '@manga/shared';
import type { HistoryEvent, PageAction, PageStatus, SeriesRole, WorkPage } from '@manga/shared';
import { frTranslator } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';
import { z } from 'zod';

/** Libellés (dans la langue de l'interface) du statut d'une page, du rôle de l'utilisateur et des actions du workflow. */
export const statusLabel = (status: PageStatus, tr: AppTranslator = frTranslator): string => tr.t(`wf.status.${status}`);
export const roleLabel = (role: SeriesRole, tr: AppTranslator = frTranslator): string => tr.t(`wf.role.${role}`);
export const actionLabel = (action: PageAction, tr: AppTranslator = frTranslator): string => tr.t(`wf.action.${action}`);

export interface WorkflowView {
  /** « Statut : … · Votre rôle : … » ou message d'absence de traduction. */
  summary: string;
  /** Enregistrer le texte sur le serveur (création, ou modification autorisée pour ce rôle et ce statut). */
  canSave: boolean;
  /** Récupérer le texte du serveur dans l'éditeur. */
  canLoad: boolean;
  actions: PageAction[];
}

/** Ce que l'interface propose selon le rôle et le statut ; le serveur reste l'autorité (il revérifie tout). */
export function workflowView(role: SeriesRole, page: Pick<WorkPage, 'status'> | undefined, tr: AppTranslator = frTranslator): WorkflowView {
  const roleName = roleLabel(role, tr);
  if (!page) {
    return {
      summary: tr.t('wf.summary.noPage', { role: roleName }),
      canSave: role !== 'proofreader',
      canLoad: false,
      actions: [],
    };
  }
  return {
    summary: tr.t('wf.summary.page', { status: statusLabel(page.status, tr), role: roleName }),
    canSave: canEditBubbles(role, page.status),
    canLoad: true,
    actions: availableActions(role, page.status),
  };
}

/** « 2026-12-08 10:00 » (UTC, tel que renvoyé par le serveur). */
export const formatEventDate = (iso: string): string => iso.slice(0, 16).replace('T', ' ');

/** Ligne lisible d'un événement d'historique (texte brut : l'affichage passe par textContent). */
export function describeEvent(e: HistoryEvent, tr: AppTranslator = frTranslator): string {
  const who = e.authorLabel;
  const quote = (t: string | null): string => (t === null ? '∅' : tr.t('wf.quote', { text: t }));
  const date = formatEventDate(e.createdAt);
  let what: string;
  if (e.type === 'bubble_edit') what = tr.t('wf.event.edit', { n: (e.bubbleIndex ?? 0) + 1, before: quote(e.before), after: quote(e.after) });
  else if (e.type === 'transition') {
    const from = e.fromStatus ? statusLabel(e.fromStatus, tr) : '∅';
    const to = e.toStatus ? statusLabel(e.toStatus, tr) : '∅';
    what = e.comment ? tr.t('wf.event.transitionComment', { from, to, comment: e.comment }) : tr.t('wf.event.transition', { from, to });
  } else what = e.bubbleIndex !== null ? tr.t('wf.event.commentBubble', { n: e.bubbleIndex + 1, comment: e.comment ?? '' }) : tr.t('wf.event.comment', { comment: e.comment ?? '' });
  return `${date} · ${who} · ${what}`;
}

/** Lien persistant (chrome.storage.local) entre l'image éditée et une page de série côté serveur. */
export const workflowLinkSchema = z.object({
  seriesId: z.string().min(1).max(64),
  chapterId: z.string().trim().min(1).max(128),
  /** Index 0-based côté serveur ; l'interface affiche le numéro de page (1-based). */
  pageIndex: z.number().int().min(0).max(9999),
});
export type WorkflowLink = z.infer<typeof workflowLinkSchema>;

/** Entrée de la frise d'historique : titre court, détail éventuel, auteur et date. */
export interface TimelineEntry {
  type: HistoryEvent['type'];
  title: string;
  /** Modification de texte : avant / après, à afficher en différence. */
  edit: { before: string; after: string } | undefined;
  detail: string | undefined;
  meta: string;
}

export function timelineEntry(e: HistoryEvent, tr: AppTranslator = frTranslator): TimelineEntry {
  // Le serveur peut déjà étiqueter l'auteur par son rôle (« Correcteur ») : on ne le répète pas.
  const authorRole = roleLabel(e.authorRole, tr);
  const meta = [e.authorLabel, ...(e.authorLabel === authorRole ? [] : [authorRole]), formatEventDate(e.createdAt)].join(' · ');
  const bubbleN = e.bubbleIndex === null ? undefined : e.bubbleIndex + 1;
  if (e.type === 'bubble_edit') {
    const title = bubbleN === undefined ? tr.t('wf.timeline.edit') : tr.t('wf.timeline.editBubble', { n: bubbleN });
    return { type: e.type, title, edit: { before: e.before ?? '', after: e.after ?? '' }, detail: undefined, meta };
  }
  if (e.type === 'transition') {
    const from = e.fromStatus ? statusLabel(e.fromStatus, tr) : '∅';
    const to = e.toStatus ? statusLabel(e.toStatus, tr) : '∅';
    return { type: e.type, title: tr.t('wf.event.transition', { from, to }), edit: undefined, detail: e.comment ?? undefined, meta };
  }
  const title = bubbleN === undefined ? tr.t('wf.timeline.comment') : tr.t('wf.timeline.commentBubble', { n: bubbleN });
  return { type: e.type, title, edit: undefined, detail: e.comment ?? undefined, meta };
}
