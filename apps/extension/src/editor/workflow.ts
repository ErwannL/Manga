import { canReviewBubbles } from '@manga/shared';
import type { BubbleReview, HistoryEvent, PageAction, SeriesRole, WorkBubble, WorkPage } from '@manga/shared';
import { ApiClient, ApiError } from '@manga/client-core';
import { getSettings, getToken } from '../settings.js';
import { loadLink, saveLink } from './storage.js';
import { ACTION_LABELS, ROLE_LABELS, STATUS_LABELS, timelineEntry, workflowView } from './workflow-model.js';
import type { WorkflowLink } from './workflow-model.js';
import { chronological, diffWords, serverReviewState } from './review-model.js';
import type { ReviewContext } from './review-model.js';

export interface WorkflowHost {
  imageUrl: string;
  /** Texte d'origine et texte traduit courants de chaque bulle de l'éditeur. */
  getBubbles(): WorkBubble[];
  /** Remplace les textes traduits ; false si le nombre de bulles diffère. */
  applyTexts(texts: string[]): boolean;
  /** Transmet à l'éditeur le rôle, la page serveur et l'historique (undefined : page non liée). */
  setReview(ctx: ReviewContext | undefined): void;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`élément #${id} manquant`);
  return el as T;
};

/**
 * Workflow de l'éditeur : visible seulement si l'utilisateur est connecté. Il lie l'image à une
 * série/chapitre/page côté serveur, affiche statut, rôle et historique, et propose les actions permises pour le rôle.
 * Le serveur revérifie tout (rôle, transition) : l'interface ne fait que masquer ce qui serait refusé.
 */
export async function initWorkflow(host: WorkflowHost): Promise<void> {
  const token = await getToken();
  if (!token) return;
  const settings = await getSettings();
  const client = new ApiClient({ baseUrl: settings.apiUrl, token });

  const context = $('wf-context');
  const crumbs = $<HTMLOListElement>('crumbs');
  const roleBadge = $('wf-role');
  const pageChip = $('wf-page-status');
  const linkOpen = $<HTMLButtonElement>('wf-link-open');
  const dialog = $<HTMLDialogElement>('wf-link-dialog');
  const form = $<HTMLFormElement>('wf-link-form');
  const linkError = $('wf-link-error');
  const seriesSelect = $<HTMLSelectElement>('wf-series');
  const chapterInput = $<HTMLInputElement>('wf-chapter');
  const pageInput = $<HTMLInputElement>('wf-page');
  const stateEl = $('wf-state');
  const panel = $('wf-panel');
  const commentEl = $<HTMLTextAreaElement>('wf-comment');
  const saveBtn = $<HTMLButtonElement>('wf-save');
  const loadBtn = $<HTMLButtonElement>('wf-load');
  const historyEl = $<HTMLOListElement>('wf-history');
  const historyEmpty = $('wf-history-empty');
  const historyTab = $('tab-history');
  const actionBtns: Record<PageAction, HTMLButtonElement> = {
    submit: $('wf-submit'),
    request_changes: $('wf-request_changes'),
    approve: $('wf-approve'),
  };

  let clearTimer = 0;
  /** Message dans la zone live ; les confirmations s'effacent seules, les erreurs restent jusqu'à la prochaine action. */
  const say = (text: string, error = false): void => {
    window.clearTimeout(clearTimer);
    stateEl.textContent = text;
    stateEl.classList.toggle('error', error);
    if (!error && text) clearTimer = window.setTimeout(() => (stateEl.textContent = ''), 6000);
  };
  let refreshAfterConflict: () => Promise<void> = () => Promise.resolve();
  const fail = (e: unknown): void => {
    if (e instanceof ApiError && (e.code === 'STALE_PAGE' || e.code === 'STALE_BUBBLE')) {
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
  let events: HistoryEvent[] = [];
  let reviews: BubbleReview[] = [];
  /** Les revues serveur ont pu être lues : sinon l'éditeur garde la validation locale. */
  let reviewsLoaded = false;
  const seriesNames = new Map<string, string>();

  try {
    const series = await client.listSeries();
    if (series.length === 0) return; // aucune série : le workflow reste masqué
    for (const s of series) {
      seriesNames.set(s.id, s.name);
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.name} (${ROLE_LABELS[s.role]})`;
      seriesSelect.append(opt);
    }
  } catch {
    return; // API injoignable ou session expirée : l'éditeur local reste pleinement utilisable
  }
  context.hidden = false;

  const li = (text: string, current = false): HTMLLIElement => {
    const item = document.createElement('li');
    item.textContent = text;
    if (current) item.setAttribute('aria-current', 'page');
    return item;
  };
  const renderCrumbs = (): void => {
    if (!link) {
      crumbs.replaceChildren(li('Page locale, non liée à une série', true));
      linkOpen.textContent = 'Lier à une série';
      return;
    }
    crumbs.replaceChildren(
      li(seriesNames.get(link.seriesId) ?? 'Série'),
      li(`Chapitre ${link.chapterId}`),
      li(`Page ${link.pageIndex + 1}`, true),
    );
    linkOpen.textContent = 'Changer';
  };
  renderCrumbs();

  const pushReview = (): void => {
    if (!link || !role) return host.setReview(undefined);
    const l = link;
    const p = page;
    const r = role;
    host.setReview({
      role,
      page,
      history: events,
      ...serverReviewState(page, reviews),
      reviewBubble:
        p && reviewsLoaded && canReviewBubbles(r)
          ? async (bubbleIndex, status) => {
              try {
                const text = p.bubbles[bubbleIndex]?.translatedText;
                if (text === undefined) throw new Error('Bulle inconnue du serveur');
                if (status === null) await client.clearBubbleReview(p.id, bubbleIndex);
                else await client.reviewBubble(p.id, bubbleIndex, status, text);
                await loadReviews();
                pushReview();
              } catch (e) {
                fail(e);
                throw e;
              }
            }
          : undefined,
      comment: page
        ? async (bubbleIndex, text) => {
            try {
              await client.commentWorkPage(l.seriesId, l.chapterId, l.pageIndex, text, bubbleIndex);
              await loadHistory();
              pushReview();
              say(`Commentaire ajouté à la bulle ${bubbleIndex + 1}`);
            } catch (e) {
              fail(e);
              throw e;
            }
          }
        : undefined,
    });
  };

  const renderTimeline = (): void => {
    historyEmpty.hidden = events.length > 0;
    historyEl.replaceChildren(
      ...chronological(events)
        .reverse()
        .map((e) => {
          const entry = timelineEntry(e);
          const item = document.createElement('li');
          item.dataset['type'] = entry.type;
          const title = document.createElement('div');
          title.className = 'ev';
          title.textContent = entry.title;
          item.append(title);
          if (entry.edit) {
            const detail = document.createElement('p');
            detail.className = 'detail';
            for (const op of diffWords(entry.edit.before, entry.edit.after)) {
              const node = document.createElement(op.kind === 'ins' ? 'ins' : op.kind === 'del' ? 'del' : 'span');
              node.textContent = op.text;
              detail.append(node);
            }
            item.append(detail);
          } else if (entry.detail) {
            const detail = document.createElement('p');
            detail.className = 'detail';
            detail.textContent = entry.detail;
            item.append(detail);
          }
          const meta = document.createElement('time');
          meta.dateTime = e.createdAt;
          meta.textContent = entry.meta;
          item.append(meta);
          return item;
        }),
    );
  };

  const loadHistory = async (): Promise<void> => {
    events = [];
    if (link && page) {
      try {
        events = await client.workPageHistory(link.seriesId, link.chapterId, link.pageIndex);
      } catch {
        /* l'historique est secondaire : le statut et les actions restent affichés */
      }
    }
    renderTimeline();
  };

  const loadReviews = async (): Promise<void> => {
    reviews = [];
    reviewsLoaded = false;
    if (link && page) {
      try {
        reviews = await client.bubbleReviews(page.id);
        reviewsLoaded = true;
      } catch {
        /* revues indisponibles : validation locale */
      }
    }
  };

  const render = async (): Promise<void> => {
    if (!link || !role) return;
    const view = workflowView(role, page);
    renderCrumbs();
    roleBadge.hidden = false;
    roleBadge.textContent = ROLE_LABELS[role];
    pageChip.hidden = false;
    pageChip.textContent = page ? STATUS_LABELS[page.status] : 'Non enregistrée';
    pageChip.dataset['status'] = page?.status ?? 'todo';
    pageChip.title = view.summary;
    say('');
    panel.hidden = false;
    historyTab.hidden = false;
    saveBtn.disabled = !view.canSave;
    loadBtn.disabled = !view.canLoad;
    for (const action of Object.keys(actionBtns) as PageAction[]) {
      const btn = actionBtns[action];
      btn.hidden = !view.actions.includes(action);
      btn.textContent = ACTION_LABELS[action];
    }
    await loadHistory();
    await loadReviews();
    pushReview();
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

  linkOpen.addEventListener('click', () => {
    linkError.textContent = '';
    dialog.showModal();
  });
  $('wf-link-cancel').addEventListener('click', () => dialog.close());

  form.addEventListener('submit', (ev) => {
    ev.preventDefault(); // le dialogue ne se ferme qu'après un lien réussi
    linkError.textContent = '';
    const parsed = Number(pageInput.value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      linkError.textContent = 'Numéro de page invalide';
      return say('Numéro de page invalide', true);
    }
    const next: WorkflowLink = { seriesId: seriesSelect.value, chapterId: chapterInput.value.trim(), pageIndex: parsed - 1 };
    void (async () => {
      try {
        await refresh(next);
        await saveLink(host.imageUrl, next);
        dialog.close();
        linkOpen.focus();
      } catch (e) {
        linkError.textContent = e instanceof ApiError ? e.message : 'Erreur inattendue';
        fail(e);
      }
    })();
  });

  saveBtn.addEventListener(
    'click',
    guarded(async () => {
      if (!link) return;
      page = await client.saveWorkPage(link.seriesId, link.chapterId, link.pageIndex, host.getBubbles(), page?.version);
      await render();
      say('Traduction enregistrée sur le serveur');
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
      say('Texte du serveur chargé');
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
        say(`${ACTION_LABELS[action]} : fait`);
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
