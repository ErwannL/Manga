import { bubbleSchema } from '@manga/shared';
import { z } from 'zod';
import { base64ToBlob } from '../image-capture.js';
import type { FetchImageReply } from '../messages.js';
import { ensureFonts, ensureLightFont } from '../fonts.js';
import { PageRenderer } from './canvas-surface.js';
import { overflowingIds } from './page-render.js';
import { getSettings, getTranslator } from '../settings.js';
import { applyI18n, errorText, frTranslator, isRtlLang } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';
import { initWorkflow } from './workflow.js';
import { clearEdits, loadEdits, loadValidated, saveEdits, saveValidated } from './storage.js';
import { boxToPx, docFromApi, History, mergeSaved, normalizeFontSize, setBoxPx, updateBubble } from './state.js';
import type { EditBubble, EditDoc } from './state.js';
import { markUntranslated } from './untranslated.js';
import {
  baselineTexts,
  bubbleThread,
  changeRequests,
  deriveStatus,
  diffWords,
  hasChanges,
  isReviewMode,
  bubbleStatusLabel,
  progress,
  shortcutFor,
  shortcuts,
  stepIndex,
} from './review-model.js';
import type { BubbleStatus, ReviewContext } from './review-model.js';
import { formatEventDate } from './workflow-model.js';

const sessionSchema = z.object({ imageUrl: z.string(), bubbles: z.array(bubbleSchema) });

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`élément #${id} manquant`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>('preview');
const selection = $('selection');
const pinsEl = $('pins');
const list = $<HTMLOListElement>('bubble-list');
const statusEl = $('status');
const saveStateEl = $('save-state');
const undoBtn = $<HTMLButtonElement>('undo');
const redoBtn = $<HTMLButtonElement>('redo');
const resetBtn = $<HTMLButtonElement>('reset');
const exportBtn = $<HTMLButtonElement>('export');

/** Traducteur courant, fixé au démarrage (`main`) selon le réglage « Langue de l'interface ». */
let tr: AppTranslator = frTranslator;

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let statusTimer = 0;
/** Message dans la zone live ; les confirmations s'effacent seules, les erreurs restent. */
function setStatus(text: string, error = false): void {
  window.clearTimeout(statusTimer);
  statusEl.textContent = text;
  statusEl.classList.toggle('error', error);
  if (!error && text) statusTimer = window.setTimeout(() => (statusEl.textContent = ''), 5000);
}

/** Télécharge l'image : data: directement, http(s) via le service worker (évite un canvas « tainted »). */
async function fetchImageBlob(url: string): Promise<Blob> {
  if (url.startsWith('data:')) return (await fetch(url)).blob();
  const reply = (await chrome.runtime.sendMessage({ type: 'fetch-image', url })) as FetchImageReply | undefined;
  if (!reply?.ok) throw new Error(reply?.message ?? tr.t('ed.msg.imageDownloadFailed'));
  return base64ToBlob(reply.data, reply.mimeType);
}

function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(tr.t('ed.msg.imageUnreadable')));
    img.src = objectUrl;
  });
}

function fileName(imageUrl: string): string {
  const suffix = tr.t('ed.fileSuffix');
  const fallback = tr.t('ed.defaultFileName');
  try {
    const last = new URL(imageUrl).pathname.split('/').filter(Boolean).pop() ?? '';
    const base = last.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_');
    return `${base || fallback}-${suffix}.png`;
  } catch {
    return `${fallback}-${suffix}.png`;
  }
}

/** Ajuste la hauteur d'un champ à son contenu (field-sizing n'existe pas avant Chrome 123). */
function autosize(el: HTMLTextAreaElement): void {
  el.style.height = 'auto';
  if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + 2}px`;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

interface Controls {
  id: string;
  fieldset: HTMLFieldSetElement;
  warning: HTMLElement;
  text: HTMLTextAreaElement;
  x: HTMLInputElement;
  y: HTMLInputElement;
  width: HTMLInputElement;
  height: HTMLInputElement;
  font: HTMLInputElement;
  chip: HTMLElement;
  pin: HTMLButtonElement;
  validate: HTMLButtonElement;
  diff: HTMLElement;
  reviewActions: HTMLElement;
  requestForm: HTMLFormElement;
  requestText: HTMLTextAreaElement;
  thread: HTMLElement;
  threadList: HTMLOListElement;
  threadForm: HTMLFormElement;
  threadInput: HTMLInputElement;
  untranslatedNote: HTMLElement | undefined;
}

async function main(): Promise<void> {
  tr = await getTranslator();
  applyI18n(document, tr);
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return setStatus(tr.t('ed.msg.noPage'), true);
  const stored = (await chrome.storage.session.get(`editor:${id}`))[`editor:${id}`] as unknown;
  const session = sessionSchema.safeParse(stored);
  if (!session.success) return setStatus(tr.t('ed.msg.sessionExpired'), true);
  const { imageUrl } = session.data;

  setStatus(tr.t('ed.msg.loadingImage'));
  let image: HTMLImageElement;
  try {
    image = await decodeImage(await fetchImageBlob(imageUrl));
  } catch (e) {
    return setStatus(e instanceof Error ? errorText(e, tr) : tr.t('ed.msg.imageLoadFailed'), true);
  }
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  canvas.width = size.width;
  canvas.height = size.height;

  const original = docFromApi(session.data.bubbles);
  const saved = await loadEdits(imageUrl);
  // Les corrections locales ne valent que si elles décrivent le même nombre de bulles.
  const initial = saved && saved.bubbles.length === original.bubbles.length ? mergeSaved(saved, original) : original;
  await ensureFonts(); // polices BD embarquées : mesures et dessin identiques à l'overlay
  if (original.bubbles.some((b) => b.voice === 'whisper')) await ensureLightFont();
  const { targetLang } = await getSettings();
  const renderer = new PageRenderer(canvas, image, targetLang);
  const history = new History<EditDoc>(initial);
  const controls = new Map<string, Controls>();
  const order: string[] = history.present.bubbles.map((b) => b.id);
  let validated = await loadValidated(imageUrl);
  let review: ReviewContext | undefined;
  let selected: string | undefined;

  const indexOf = (bid: string): number => order.indexOf(bid);

  // --- Rendu de la page et indicateurs de débordement -----------------------------------------

  const drawSelection = (): void => {
    const b = history.present.bubbles.find((x) => x.id === selected);
    selection.hidden = !b;
    if (!b) return;
    selection.style.left = `${b.bbox.x * 100}%`;
    selection.style.top = `${b.bbox.y * 100}%`;
    selection.style.width = `${b.bbox.w * 100}%`;
    selection.style.height = `${b.bbox.h * 100}%`;
  };
  const placePins = (): void => {
    for (const b of history.present.bubbles) {
      const c = controls.get(b.id);
      if (!c) continue;
      c.pin.style.left = `${b.bbox.x * 100}%`;
      c.pin.style.top = `${b.bbox.y * 100}%`;
    }
  };

  /** Rend la page et signale les bulles dont le texte ne tient pas (indicateur visuel + aria). */
  const render = (): void => {
    const doc = history.present;
    const overflow = overflowingIds(doc, renderer.render(doc));
    for (const b of doc.bubbles) {
      const c = controls.get(b.id);
      if (!c) continue;
      const tooLong = overflow.has(b.id);
      c.fieldset.classList.toggle('overflow', tooLong);
      if (tooLong) c.text.setAttribute('aria-invalid', 'true');
      else c.text.removeAttribute('aria-invalid');
      c.warning.textContent = tooLong
        ? b.fontSize
          ? tr.t('ed.overflow.fixedFont')
          : tr.t('ed.overflow.autoFont')
        : '';
    }
    canvas.dataset['overflow'] = String(overflow.size);
  };

  // --- Statuts, diff, progression -------------------------------------------------------------

  /** Texte validé : côté serveur quand la page est liée et relisible, sinon validation locale (ou serveur en lecture seule). */
  const validatedTextOf = (b: EditBubble): string | undefined => {
    const server = review?.validated.get(indexOf(b.id));
    return review?.reviewBubble ? server : (server ?? validated[b.id]);
  };
  /** Bulles à modifier : commentaires de bulle du relecteur depuis la dernière soumission, et revues serveur. */
  const requestsOf = (): Set<number> =>
    review ? new Set([...changeRequests(review.history), ...review.changesRequested]) : new Set<number>();

  const statusOf = (b: EditBubble, requests: Set<number>): BubbleStatus =>
    deriveStatus({
      text: b.text,
      sourceText: b.sourceText,
      untranslated: b.untranslated === true,
      validatedText: validatedTextOf(b),
      pageStatus: review?.page?.status,
      changeRequested: requests.has(indexOf(b.id)),
    });

  const renderDiff = (c: Controls, before: string | undefined, after: string): void => {
    const ops = before === undefined ? [] : diffWords(before, after);
    c.diff.hidden = !hasChanges(ops);
    if (c.diff.hidden) return c.diff.replaceChildren();
    const label = el('span', 'field-label', tr.t('ed.diff.label'));
    const body = document.createElement('div');
    for (const op of ops) {
      const node = op.kind === 'ins' ? el('ins') : op.kind === 'del' ? el('del') : el('span');
      node.textContent = op.text;
      body.append(node);
    }
    c.diff.replaceChildren(label, body);
  };

  /** Met à jour puces, repères, diff, boutons et progression. Ne touche pas aux champs de saisie. */
  const refreshReview = (): void => {
    const requests = requestsOf();
    const reviewMode = isReviewMode(review?.role, review?.page?.status);
    const serverTexts = review?.page?.bubbles.map((b) => b.translatedText);
    const baseline = serverTexts && serverTexts.length === order.length && review ? baselineTexts(serverTexts, review.history) : undefined;
    const statuses: BubbleStatus[] = [];
    history.present.bubbles.forEach((b, i) => {
      const c = controls.get(b.id);
      if (!c) return;
      const status = statusOf(b, requests);
      statuses.push(status);
      c.chip.textContent = bubbleStatusLabel(status, tr);
      c.chip.dataset['status'] = status;
      c.pin.dataset['status'] = status;
      c.pin.setAttribute('aria-label', tr.t('ed.bubble.status', { n: i + 1, status: bubbleStatusLabel(status, tr).toLowerCase() }));
      c.fieldset.dataset['status'] = status;
      if (c.untranslatedNote) {
        c.untranslatedNote.hidden = status !== 'untranslated';
        c.fieldset.setAttribute('aria-label', status === 'untranslated' ? tr.t('ed.bubble.untranslated', { n: i + 1 }) : tr.t('ed.bubble', { n: i + 1 }));
      }
      const isValidated = status === 'validated';
      c.validate.setAttribute('aria-pressed', String(isValidated));
      c.validate.textContent = isValidated ? tr.t('ed.validated') : tr.t('ed.validate');
      renderDiff(c, reviewMode ? baseline?.[i] : undefined, b.text);
      c.reviewActions.hidden = !(reviewMode && review?.comment);
      if (c.reviewActions.hidden) c.requestForm.hidden = true;
    });
    const p = progress(statuses);
    $('progress-text').textContent = tr.t('ed.progress.text', { done: p.done, total: p.total });
    const bar = $('progress');
    bar.setAttribute('aria-valuemax', String(p.total));
    bar.setAttribute('aria-valuenow', String(p.done));
    bar.setAttribute('aria-valuetext', tr.tn('ed.progress.value', p.done, { done: p.done, total: p.total }));
    $('progress-bar').style.width = `${Math.round(p.ratio * 100)}%`;
    $('bubble-count').textContent = String(p.total);
  };

  const renderThreads = (): void => {
    history.present.bubbles.forEach((b, i) => {
      const c = controls.get(b.id);
      if (!c) return;
      const events = review ? bubbleThread(review.history, i) : [];
      c.threadList.replaceChildren(
        ...events.map((e) => {
          const li = el('li', 'msg');
          const head = el('div');
          head.append(el('span', 'who', e.authorLabel));
          const time = el('time', undefined, formatEventDate(e.createdAt));
          time.dateTime = e.createdAt;
          head.append(time);
          li.append(head, el('p', undefined, e.comment ?? ''));
          return li;
        }),
      );
      c.threadList.hidden = events.length === 0;
      c.threadForm.hidden = !review?.comment;
      c.thread.hidden = events.length === 0 && !review?.comment;
    });
  };

  // --- Enregistrement local -------------------------------------------------------------------

  let raf = 0;
  let saveTimer = 0;
  const redraw = (): void => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render();
      drawSelection();
      placePins();
    });
  };
  const persist = (): void => {
    window.clearTimeout(saveTimer);
    saveStateEl.dataset['state'] = 'saving';
    saveStateEl.textContent = tr.t('ed.msg.saving');
    saveTimer = window.setTimeout(() => {
      void Promise.all([saveEdits(imageUrl, history.present), saveValidated(imageUrl, validated)]).then(() => {
        saveStateEl.dataset['state'] = 'saved';
        const time = new Date().toLocaleTimeString(tr.locale === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
        saveStateEl.textContent = tr.t('ed.msg.savedAt', { time });
      });
    }, 250);
  };
  const syncButtons = (): void => {
    undoBtn.disabled = !history.canUndo;
    redoBtn.disabled = !history.canRedo;
  };
  const syncFields = (): void => {
    for (const b of history.present.bubbles) {
      const c = controls.get(b.id);
      if (!c) continue;
      const px = boxToPx(b.bbox, size);
      c.text.value = b.text;
      autosize(c.text);
      c.x.value = String(px.x);
      c.y.value = String(px.y);
      c.width.value = String(px.width);
      c.height.value = String(px.height);
      c.font.value = String(b.fontSize ?? 0);
    }
    refreshReview();
  };
  const commit = (next: EditDoc, key: string): void => {
    history.commit(next, key);
    syncButtons();
    redraw();
    persist();
    refreshReview();
  };
  const jump = (done: boolean, message: string): void => {
    if (!done) return;
    syncFields();
    syncButtons();
    redraw();
    persist();
    setStatus(message);
  };

  // --- Sélection : repère <-> carte -----------------------------------------------------------

  /** Sélectionne une bulle ; `focusCard` déplace le focus clavier sur la carte (clic sur un repère, j / k). */
  const select = (bid: string, opts: { focusCard?: boolean; scroll?: boolean } = {}): void => {
    const c = controls.get(bid);
    if (!c) return;
    selected = bid;
    for (const [cid, other] of controls) {
      const on = cid === bid;
      other.fieldset.classList.toggle('current', on);
      if (on) other.pin.setAttribute('aria-current', 'true');
      else other.pin.removeAttribute('aria-current');
    }
    drawSelection();
    const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth';
    if (opts.focusCard) c.fieldset.focus({ preventScroll: true });
    if (opts.scroll !== false) {
      c.fieldset.scrollIntoView({ block: 'nearest', behavior });
      selection.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
    }
  };

  // --- Construction des cartes et des repères -------------------------------------------------

  const makeField = (parent: HTMLElement, labelText: string, input: HTMLInputElement | HTMLTextAreaElement, inputId: string, cls?: string): void => {
    const label = document.createElement('label');
    label.htmlFor = inputId;
    label.textContent = labelText;
    if (cls) label.className = cls;
    input.id = inputId;
    parent.append(label, input);
  };
  const numberInput = (min: number, max: number): HTMLInputElement => {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.step = '1';
    return input;
  };

  history.present.bubbles.forEach((b: EditBubble, i: number) => {
    const li = document.createElement('li');
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'card';
    fieldset.tabIndex = -1; // focalisable par programme (repère, j / k) sans s'ajouter à l'ordre de tabulation
    const legend = el('legend', undefined, tr.t('ed.bubble', { n: i + 1 }));
    const head = el('div', 'card-head');
    const chip = el('span', 'chip');
    const validate = el('button', 'validate sm secondary', tr.t('ed.validate'));
    validate.type = 'button';
    validate.setAttribute('aria-pressed', 'false');
    validate.setAttribute('aria-keyshortcuts', 'Control+Enter');
    head.append(el('span', 'num', String(i + 1)), chip, el('span', 'spacer'), validate);
    (head.firstElementChild as HTMLElement).setAttribute('aria-hidden', 'true');

    const source = el('p', 'source');
    source.append(el('span', 'k', tr.t('ed.sourceText')), document.createTextNode(b.sourceText || tr.t('ed.sourceEmpty')));
    const text = document.createElement('textarea');
    text.lang = targetLang;
    text.rows = 1;
    if (isRtlLang(targetLang)) text.dir = 'rtl';
    fieldset.append(legend, head, source);
    let untranslatedNote: HTMLElement | undefined;
    if (b.untranslated) {
      markUntranslated(document, fieldset, i, tr);
      untranslatedNote = fieldset.lastElementChild as HTMLElement;
    }
    makeField(fieldset, tr.t('ed.translatedText'), text, `t-${b.id}`, 'field-label');
    // Région live permanente (vide tant que le texte tient) : le lecteur d'écran annonce l'alerte à son apparition.
    const warning = el('p', 'warn');
    warning.id = `warn-${b.id}`;
    warning.setAttribute('role', 'status');
    text.setAttribute('aria-describedby', warning.id);
    const diff = el('div', 'diff');
    diff.hidden = true;
    diff.setAttribute('role', 'group');
    diff.setAttribute('aria-label', tr.t('ed.bubble.diffLabel', { n: i + 1 }));

    // Relecture : demander une modification = commentaire de bulle (route existante), jamais d'effet sur le statut de la page.
    const reviewActions = el('div', 'actions-row');
    reviewActions.hidden = true;
    const requestBtn = el('button', 'sm secondary', tr.t('ed.requestChange'));
    requestBtn.type = 'button';
    reviewActions.append(requestBtn);
    const requestForm = el('form', 'request-form');
    requestForm.hidden = true;
    const requestText = document.createElement('textarea');
    requestText.maxLength = 2000;
    requestText.rows = 2;
    makeField(requestForm, tr.t('ed.requestedChange'), requestText, `rq-${b.id}`, 'field-label');
    const requestSend = el('button', 'sm primary', tr.t('ed.sendRequest'));
    requestSend.type = 'submit';
    const requestRow = el('div', 'actions-row');
    requestRow.append(requestSend);
    requestForm.append(requestRow);

    const thread = el('div', 'thread');
    thread.hidden = true;
    const threadList = el('ol');
    threadList.setAttribute('aria-label', tr.t('ed.bubble.thread', { n: i + 1 }));
    const threadForm = el('form');
    threadForm.hidden = true;
    const threadInput = document.createElement('input');
    threadInput.type = 'text';
    threadInput.maxLength = 2000;
    threadInput.placeholder = tr.t('ed.addComment');
    threadInput.id = `cm-${b.id}`;
    threadInput.setAttribute('aria-label', tr.t('ed.bubble.commentAria', { n: i + 1 }));
    const threadSend = el('button', 'sm secondary', tr.t('ed.comment'));
    threadSend.type = 'submit';
    threadForm.append(threadInput, threadSend);
    thread.append(threadList, threadForm);

    const geometry = el('details', 'geometry');
    geometry.append(el('summary', undefined, tr.t('ed.geometry')));
    const grid = el('div', 'grid');
    const x = numberInput(0, size.width);
    const y = numberInput(0, size.height);
    const width = numberInput(1, size.width);
    const height = numberInput(1, size.height);
    const font = numberInput(0, 200);
    makeField(grid, tr.t('ed.field.x'), x, `x-${b.id}`);
    makeField(grid, tr.t('ed.field.y'), y, `y-${b.id}`);
    makeField(grid, tr.t('ed.field.width'), width, `w-${b.id}`);
    makeField(grid, tr.t('ed.field.height'), height, `h-${b.id}`);
    makeField(grid, tr.t('ed.field.font'), font, `f-${b.id}`);
    geometry.append(grid);
    fieldset.append(warning, diff, reviewActions, requestForm, thread, geometry);
    li.append(fieldset);
    list.append(li);

    const pin = el('button', 'pin', String(i + 1));
    pin.type = 'button';
    pinsEl.append(pin);
    controls.set(b.id, {
      id: b.id, fieldset, warning, text, x, y, width, height, font, chip, pin, validate, diff, reviewActions,
      requestForm, requestText, thread, threadList, threadForm, threadInput, untranslatedNote,
    });

    fieldset.addEventListener('focusin', () => select(b.id, { scroll: false }));
    fieldset.addEventListener('click', () => {
      if (selected !== b.id) select(b.id, { scroll: false });
    });
    pin.addEventListener('click', () => select(b.id, { focusCard: true }));
    fieldset.addEventListener('change', () => history.seal());

    text.addEventListener('input', () => {
      autosize(text);
      commit(updateBubble(history.present, b.id, { text: text.value }), `${b.id}:text`);
    });
    font.addEventListener('input', () => {
      if (font.value === '') return;
      commit(updateBubble(history.present, b.id, { fontSize: normalizeFontSize(Number(font.value)) }), `${b.id}:font`);
    });
    const box = (field: 'x' | 'y' | 'width' | 'height', input: HTMLInputElement) =>
      input.addEventListener('input', () => {
        if (input.value === '' || !Number.isFinite(Number(input.value))) return;
        commit(setBoxPx(history.present, b.id, { [field]: Number(input.value) }, size), `${b.id}:${field}`);
      });
    box('x', x);
    box('y', y);
    box('width', width);
    box('height', height);
    // Après une saisie hors limites, on réaffiche la valeur bornée.
    fieldset.addEventListener('focusout', () => syncFields());

    validate.addEventListener('click', () => toggleValidated(b.id));
    requestBtn.addEventListener('click', () => {
      requestForm.hidden = !requestForm.hidden;
      requestBtn.setAttribute('aria-expanded', String(!requestForm.hidden));
      if (!requestForm.hidden) requestText.focus();
    });
    const post = async (input: HTMLInputElement | HTMLTextAreaElement, after: () => void): Promise<void> => {
      const value = input.value.trim();
      if (!value || !review?.comment) return;
      try {
        await review.comment(i, value);
        input.value = '';
        after();
      } catch {
        /* le message d'erreur est affiché par le workflow ; le texte saisi est conservé */
      }
    };
    requestForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void post(requestText, () => {
        delete validated[b.id]; // une modification demandée retire la validation locale
        // Côté serveur, la revue de la bulle passe à « modification demandée » (le fil de commentaires est déjà posté).
        if (review?.reviewBubble) void review.reviewBubble(i, 'changes_requested').catch(() => undefined);
        requestForm.hidden = true;
        requestBtn.setAttribute('aria-expanded', 'false');
        persist();
        refreshReview();
        requestBtn.focus();
      });
    });
    threadForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void post(threadInput, () => threadInput.focus());
    });
  });

  // --- Validation locale ----------------------------------------------------------------------

  function canValidate(bid: string): boolean {
    const b = history.present.bubbles.find((x) => x.id === bid);
    if (!b) return false;
    const s = statusOf(b, requestsOf());
    return s !== 'todo' && s !== 'untranslated';
  }
  function setValidated(bid: string, on: boolean): boolean {
    const b = history.present.bubbles.find((x) => x.id === bid);
    if (!b) return false;
    if (on && !canValidate(bid)) {
      setStatus(tr.t('ed.msg.nothingToValidate', { n: indexOf(bid) + 1 }), true);
      return false;
    }
    if (review?.reviewBubble) {
      // Page liée : la validation est enregistrée sur le serveur, pour le texte déjà enregistré.
      const idx = indexOf(bid);
      if (review.page?.bubbles[idx]?.translatedText !== b.text) {
        setStatus(tr.t('ed.msg.saveBeforeValidate', { n: idx + 1 }), true);
        return false;
      }
      void review.reviewBubble(idx, on ? 'validated' : null).catch(() => undefined); // l'erreur est affichée par le workflow
      return true;
    }
    if (on) validated[bid] = b.text;
    else delete validated[bid];
    persist();
    refreshReview();
    return true;
  }
  function toggleValidated(bid: string): void {
    const b = history.present.bubbles.find((x) => x.id === bid);
    if (!b) return;
    const on = validatedTextOf(b) !== b.text;
    if (setValidated(bid, on)) setStatus(tr.t(on ? 'ed.msg.bubbleValidated' : 'ed.msg.bubbleUnvalidated', { n: indexOf(bid) + 1 }));
  }

  // --- Onglets du panneau ---------------------------------------------------------------------

  const tabs = [$('tab-bubbles'), $('tab-history')];
  const panes = [$('pane-bubbles'), $('pane-history')];
  const showTab = (k: number): void => {
    tabs.forEach((t, j) => {
      t.setAttribute('aria-selected', String(j === k));
      t.tabIndex = j === k ? 0 : -1;
    });
    panes.forEach((p, j) => (p.hidden = j !== k));
    if (k === 0) for (const c of controls.values()) autosize(c.text);
  };
  tabs.forEach((t, k) => {
    t.addEventListener('click', () => showTab(k));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const visible = tabs.map((_, j) => j).filter((j) => !tabs[j]?.hidden);
      const next = visible[(visible.indexOf(k) + (e.key === 'ArrowRight' ? 1 : visible.length - 1)) % visible.length];
      if (next === undefined) return;
      e.preventDefault();
      showTab(next);
      tabs[next]?.focus();
    });
  });

  // --- Dialogue des raccourcis ----------------------------------------------------------------

  const helpDialog = $<HTMLDialogElement>('help-dialog');
  const shortcutList = $('shortcut-list');
  for (const s of shortcuts(tr)) {
    const dt = el('dt');
    s.keys.forEach((k) => dt.append(el('kbd', undefined, k)));
    shortcutList.append(dt, el('dd', undefined, s.label));
  }
  $('help-open').addEventListener('click', () => helpDialog.showModal());
  $('help-close').addEventListener('click', () => helpDialog.close());

  // --- Annuler / rétablir / réinitialiser / raccourcis ----------------------------------------

  undoBtn.addEventListener('click', () => jump(history.undo(), tr.t('ed.msg.undone')));
  redoBtn.addEventListener('click', () => jump(history.redo(), tr.t('ed.msg.redone')));
  resetBtn.addEventListener('click', () => {
    history.seal();
    history.commit(original, 'reset');
    history.seal();
    validated = {};
    void clearEdits(imageUrl);
    syncFields();
    syncButtons();
    redraw();
    setStatus(tr.t('ed.msg.resetDone'));
  });

  const isTyping = (t: EventTarget | null): boolean =>
    t instanceof HTMLElement && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable);

  document.addEventListener('keydown', (e) => {
    if (helpDialog.open || document.querySelector('dialog[open]')) return; // les dialogues gèrent leurs touches (Échap)
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        return jump(history.undo(), tr.t('ed.msg.undone'));
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        return jump(history.redo(), tr.t('ed.msg.redone'));
      }
    }
    const action = shortcutFor(e, isTyping(e.target));
    if (!action) return;
    const target = e.target instanceof HTMLElement ? e.target : undefined;
    const cur = selected !== undefined ? indexOf(selected) : undefined;
    switch (action) {
      case 'next':
      case 'prev': {
        const idx = stepIndex(cur, order.length, action === 'next' ? 1 : -1);
        const bid = order[idx];
        if (bid) select(bid, { focusCard: true });
        e.preventDefault();
        break;
      }
      case 'help':
        e.preventDefault();
        helpDialog.showModal();
        break;
      case 'edit': {
        // Entrée sur un bouton, un lien ou un résumé garde son rôle ; seule la carte (ou la page) ouvre la saisie.
        if (target?.closest('button, a, summary, [role="tab"]')) break;
        const c = selected ? controls.get(selected) : undefined;
        if (!c) break;
        e.preventDefault();
        c.text.focus();
        c.text.setSelectionRange(c.text.value.length, c.text.value.length);
        break;
      }
      case 'leave': {
        const c = selected ? controls.get(selected) : undefined;
        if (c) {
          e.preventDefault();
          c.fieldset.focus({ preventScroll: true });
        }
        break;
      }
      case 'validate': {
        e.preventDefault();
        const bid = selected ?? order[0];
        if (!bid) break;
        if (selected === undefined) select(bid, { scroll: false });
        if (!setValidated(bid, true)) break;
        setStatus(tr.t('ed.msg.bubbleValidatedShort', { n: indexOf(bid) + 1 }));
        const nextIdx = stepIndex(indexOf(bid), order.length, 1);
        const nextId = order[nextIdx];
        if (nextId && nextId !== bid) select(nextId, { focusCard: true });
        break;
      }
      case 'close-help':
        break;
    }
  });

  window.addEventListener('resize', () => {
    for (const c of controls.values()) autosize(c.text);
  });

  exportBtn.addEventListener('click', () => {
    exportBtn.disabled = true;
    // Rendu frais et synchrone, puis encodage PNG de la page entière à la taille de l'image d'origine.
    render();
    canvas.toBlob((blob) => {
      exportBtn.disabled = false;
      if (!blob) return setStatus(tr.t('ed.msg.exportFailed'), true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(imageUrl);
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setStatus(tr.t('ed.msg.exported', { width: size.width, height: size.height }));
    }, 'image/png');
  });

  syncFields();
  syncButtons();
  renderThreads();
  placePins();
  render();
  exportBtn.disabled = false;
  const n = history.present.bubbles.length;
  setStatus(n === 0 ? tr.t('ed.msg.noBubbles') : tr.tn('ed.msg.bubblesToEdit', n));

  // Workflow traducteur → correcteur (facultatif : seulement si connecté et membre d'au moins une série).
  void initWorkflow({
    imageUrl,
    getBubbles: () => history.present.bubbles.map((b) => ({ sourceText: b.sourceText, translatedText: b.text })),
    applyTexts: (texts) => {
      if (texts.length !== history.present.bubbles.length) return false;
      history.seal();
      history.commit({ bubbles: history.present.bubbles.map((b, i) => ({ ...b, text: texts[i] ?? b.text })) }, 'server-text');
      history.seal();
      syncFields();
      syncButtons();
      redraw();
      persist();
      return true;
    },
    setReview: (ctx) => {
      review = ctx;
      refreshReview();
      renderThreads();
    },
  }).catch(() => undefined);
}

main().catch((e: unknown) => setStatus(errorText(e, tr), true));
