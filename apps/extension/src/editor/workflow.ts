import type { PageAction, SeriesRole, WorkBubble, WorkPage } from '@manga/shared';
import { ApiClient, ApiError } from '@manga/client-core';
import { getSettings, getToken } from '../settings.js';
import { loadLink, saveLink } from './storage.js';
import { ACTION_LABELS, ROLE_LABELS, describeEvent, workflowView } from './workflow-model.js';
import type { WorkflowLink } from './workflow-model.js';

export interface WorkflowHost {
  imageUrl: string;
  /** Texte d'origine et texte traduit courants de chaque bulle de l'éditeur. */
  getBubbles(): WorkBubble[];
  /** Remplace les textes traduits ; false si le nombre de bulles diffère. */
  applyTexts(texts: string[]): boolean;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`élément #${id} manquant`);
  return el as T;
};

/**
 * Panneau « workflow » de l'éditeur : visible seulement si l'utilisateur est connecté. Il lie l'image à une
 * série/chapitre/page côté serveur, affiche le statut et propose les actions permises pour le rôle.
 * Le serveur revérifie tout (rôle, transition) : l'interface ne fait que masquer ce qui serait refusé.
 */
export async function initWorkflow(host: WorkflowHost): Promise<void> {
  const token = await getToken();
  if (!token) return;
  const settings = await getSettings();
  const client = new ApiClient({ baseUrl: settings.apiUrl, token });

  const section = $('workflow');
  const form = $<HTMLFormElement>('wf-link-form');
  const seriesSelect = $<HTMLSelectElement>('wf-series');
  const chapterInput = $<HTMLInputElement>('wf-chapter');
  const pageInput = $<HTMLInputElement>('wf-page');
  const stateEl = $('wf-state');
  const panel = $('wf-panel');
  const commentEl = $<HTMLTextAreaElement>('wf-comment');
  const saveBtn = $<HTMLButtonElement>('wf-save');
  const loadBtn = $<HTMLButtonElement>('wf-load');
  const historyEl = $<HTMLOListElement>('wf-history');
  const actionBtns: Record<PageAction, HTMLButtonElement> = {
    submit: $('wf-submit'),
    request_changes: $('wf-request_changes'),
    approve: $('wf-approve'),
  };

  const say = (text: string, error = false): void => {
    stateEl.textContent = text;
    stateEl.classList.toggle('error', error);
  };
  let refreshAfterConflict: () => Promise<void> = () => Promise.resolve();
  const fail = (e: unknown): void => {
    if (e instanceof ApiError && e.code === 'STALE_PAGE') {
      // Quelqu'un a modifié la page entre-temps : on met à jour statut, version et historique, sans écraser le texte local.
      void refreshAfterConflict()
        .catch(() => undefined)
        .then(() =>
          say(
            "La page a été modifiée par quelqu'un d'autre depuis votre dernier chargement. Cliquez sur « Charger le texte du serveur », vérifiez, puis réessayez.",
            true,
          ),
        );
      return;
    }
    say(e instanceof ApiError ? e.message : 'Erreur inattendue', true);
  };

  let link: WorkflowLink | undefined;
  let role: SeriesRole | undefined;
  let page: WorkPage | undefined;

  try {
    const series = await client.listSeries();
    if (series.length === 0) return; // aucune série : le panneau reste masqué
    for (const s of series) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.name} (${ROLE_LABELS[s.role]})`;
      seriesSelect.append(opt);
    }
  } catch {
    return; // API injoignable ou session expirée : l'éditeur local reste pleinement utilisable
  }
  section.hidden = false;

  const render = async (): Promise<void> => {
    if (!link || !role) return;
    const view = workflowView(role, page);
    say(view.summary);
    panel.hidden = false;
    saveBtn.disabled = !view.canSave;
    loadBtn.disabled = !view.canLoad;
    for (const action of Object.keys(actionBtns) as PageAction[]) {
      const btn = actionBtns[action];
      btn.hidden = !view.actions.includes(action);
      btn.textContent = ACTION_LABELS[action];
    }
    historyEl.replaceChildren();
    if (!page) return;
    try {
      for (const e of await client.workPageHistory(link.seriesId, link.chapterId, link.pageIndex)) {
        const li = document.createElement('li');
        li.textContent = describeEvent(e);
        historyEl.append(li);
      }
    } catch {
      /* l'historique est secondaire : le statut et les actions restent affichés */
    }
  };

  refreshAfterConflict = async (): Promise<void> => {
    if (!link) return;
    page = await client.getWorkPage(link.seriesId, link.chapterId, link.pageIndex);
    await render();
  };

  const refresh = async (next: WorkflowLink): Promise<void> => {
    link = next;
    role = await client.seriesRole(next.seriesId);
    page = await client.getWorkPage(next.seriesId, next.chapterId, next.pageIndex);
    await render();
  };

  const guarded = (fn: () => Promise<void>) => async (): Promise<void> => {
    try {
      await fn();
    } catch (e) {
      fail(e);
    }
  };

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const parsed = Number(pageInput.value);
    if (!Number.isInteger(parsed) || parsed < 1) return say('Numéro de page invalide', true);
    const next: WorkflowLink = { seriesId: seriesSelect.value, chapterId: chapterInput.value.trim(), pageIndex: parsed - 1 };
    void guarded(async () => {
      await refresh(next);
      await saveLink(host.imageUrl, next);
    })();
  });

  saveBtn.addEventListener(
    'click',
    guarded(async () => {
      if (!link) return;
      page = await client.saveWorkPage(link.seriesId, link.chapterId, link.pageIndex, host.getBubbles(), page?.version);
      await render();
      say(`Traduction enregistrée · ${stateEl.textContent ?? ''}`);
    }),
  );

  loadBtn.addEventListener(
    'click',
    guarded(async () => {
      if (!link) return;
      page = await client.getWorkPage(link.seriesId, link.chapterId, link.pageIndex);
      if (!page) return say('Aucune traduction sur le serveur', true);
      if (!host.applyTexts(page.bubbles.map((b) => b.translatedText))) {
        return say("Le nombre de bulles diffère de celui du serveur : texte non chargé", true);
      }
      await render();
      say(`Texte du serveur chargé · ${stateEl.textContent ?? ''}`);
    }),
  );

  for (const action of Object.keys(actionBtns) as PageAction[]) {
    actionBtns[action].addEventListener(
      'click',
      guarded(async () => {
        if (!link) return;
        const comment = commentEl.value.trim();
        if (action === 'request_changes' && comment === '') {
          commentEl.focus();
          return say('Un commentaire est obligatoire pour demander des changements', true);
        }
        // Le texte affiché dans l'éditeur doit être celui qui est soumis ou approuvé : on l'enregistre d'abord
        // quand le rôle peut le modifier.
        if (action === 'submit' && workflowView(role ?? 'translator', page).canSave) {
          page = await client.saveWorkPage(link.seriesId, link.chapterId, link.pageIndex, host.getBubbles(), page?.version);
        }
        page = await client.transitionWorkPage(link.seriesId, link.chapterId, link.pageIndex, action, comment || undefined);
        commentEl.value = '';
        await render();
      }),
    );
  }

  const saved = await loadLink(host.imageUrl);
  if (saved) {
    seriesSelect.value = saved.seriesId;
    chapterInput.value = saved.chapterId;
    pageInput.value = String(saved.pageIndex + 1);
    try {
      await refresh(saved);
    } catch (e) {
      fail(e); // série retirée ou accès perdu : l'utilisateur peut relier la page
    }
  }
}
