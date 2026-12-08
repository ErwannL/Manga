import { availableActions, canEditBubbles } from '@manga/shared';
import type { HistoryEvent, PageAction, PageStatus, SeriesRole, WorkPage } from '@manga/shared';
import { z } from 'zod';

export const STATUS_LABELS: Record<PageStatus, string> = {
  draft: 'Brouillon',
  in_review: 'En relecture',
  changes_requested: 'Changements demandés',
  approved: 'Approuvée',
};

export const ROLE_LABELS: Record<SeriesRole, string> = {
  owner: 'Propriétaire',
  translator: 'Traducteur',
  proofreader: 'Correcteur',
};

export const ACTION_LABELS: Record<PageAction, string> = {
  submit: 'Soumettre en relecture',
  request_changes: 'Demander des changements',
  approve: 'Approuver',
};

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
export function workflowView(role: SeriesRole, page: Pick<WorkPage, 'status'> | undefined): WorkflowView {
  const roleLabel = ROLE_LABELS[role];
  if (!page) {
    return {
      summary: `Aucune traduction enregistrée pour cette page · Votre rôle : ${roleLabel}`,
      canSave: role !== 'proofreader',
      canLoad: false,
      actions: [],
    };
  }
  return {
    summary: `Statut : ${STATUS_LABELS[page.status]} · Votre rôle : ${roleLabel}`,
    canSave: canEditBubbles(role, page.status),
    canLoad: true,
    actions: availableActions(role, page.status),
  };
}

/** Ligne lisible d'un événement d'historique (texte brut : l'affichage passe par textContent). */
export function describeEvent(e: HistoryEvent): string {
  const who = e.authorLabel;
  const quote = (t: string | null): string => (t === null ? '∅' : `« ${t} »`);
  const date = e.createdAt.slice(0, 16).replace('T', ' ');
  let what: string;
  if (e.type === 'bubble_edit') what = `bulle ${(e.bubbleIndex ?? 0) + 1} : ${quote(e.before)} → ${quote(e.after)}`;
  else if (e.type === 'transition') {
    const from = e.fromStatus ? STATUS_LABELS[e.fromStatus] : '∅';
    what = `${from} → ${e.toStatus ? STATUS_LABELS[e.toStatus] : '∅'}${e.comment ? ` — ${e.comment}` : ''}`;
  } else what = `commentaire${e.bubbleIndex !== null ? ` (bulle ${e.bubbleIndex + 1})` : ''} : ${e.comment ?? ''}`;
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
