import { ApiError, errorText } from '@manga/client-core';
import type { ApiClient, AppTranslator, MessageKey } from '@manga/client-core';
import { resolveReadingDirection } from '@manga/shared';
import type { Bubble, QuotaStatus, ReadingDirection, TargetLanguageCode } from '@manga/shared';
import { loadPickedImage } from '../image-io.js';
import { describeError, quotaSummary } from '../logic.js';
import { mountOverlay } from '../overlay-view.js';
import type { OverlayView } from '../overlay-view.js';
import { translatePrepared } from '../strip.js';
import { h } from './dom.js';
import type { OpenedDocument } from './open.js';
import { classifyFailure, loadReadingDirection, readingModeForDirection, saveReadingDirection, translateSequentially } from './translate-flow.js';

export interface ReaderDeps {
  doc: OpenedDocument;
  tr: AppTranslator;
  client: () => Pick<ApiClient, 'translate'>;
  sourceLangs: ReadonlyArray<readonly [string, MessageKey]>;
  initialSourceLang: string;
  /** Langue cible du compte, une fois lue ; sinon le serveur applique celle du compte. */
  targetLang: () => TargetLanguageCode | undefined;
  onQuota: (quota: QuotaStatus) => void;
  onUnauthorized: (message: string) => void;
  onClose: () => void;
  /** Mémorise le sens de lecture (localStorage) ; sans lui, le réglage vaut pour la session. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined;
}

export interface ReaderView {
  element: HTMLElement;
  destroy(): void;
}

const DIRECTIONS = [
  ['rtl', 'files.dir.rtl'],
  ['ltr', 'files.dir.ltr'],
  ['ttb', 'files.dir.ttb'],
] as const satisfies ReadonlyArray<readonly [ReadingDirection, MessageKey]>;

/**
 * Lecteur d'un fichier ouvert : une page à la fois, liste des pages, « Traduire cette page » et « Traduire tout »
 * (séquentiel, arrêtable, interrompu par un quota épuisé). Chaque page part à `POST /pages/translate` comme une image
 * choisie à la main (mêmes quotas) ; le fichier lui-même ne quitte jamais l'appareil.
 */
export function mountReader(deps: ReaderDeps): ReaderView {
  const { doc, tr } = deps;
  const results = new Map<number, Bubble[]>();
  let index = 0;
  let direction: ReadingDirection | undefined = deps.storage ? loadReadingDirection(deps.storage) : undefined;
  let busy = false;
  let stopRequested = false;
  let destroyed = false;
  let showSeq = 0;
  let pageUrl: string | undefined;
  let overlay: OverlayView | undefined;
  let hiddenOverlay = false;
  const thumbUrls: string[] = [];

  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const setStatus = (text: string): void => {
    status.textContent = text;
  };

  const sourceLang = h(
    'select',
    { id: 'reader-source-lang', name: 'reader-source-lang' },
    ...deps.sourceLangs.map(([code, key]) => h('option', { value: code }, tr.t(key))),
  );
  sourceLang.value = deps.initialSourceLang;
  const currentDirection = (): ReadingDirection => direction ?? resolveReadingDirection({ sourceLang: sourceLang.value });

  const dirSelect = h('select', { id: 'reader-direction', name: 'reader-direction' }, ...DIRECTIONS.map(([code, key]) => h('option', { value: code }, tr.t(key))));
  dirSelect.value = currentDirection();

  const stage = h('div', { class: 'stage reader-stage' });
  const img = h('img', { class: 'page', alt: '' });
  stage.append(img);
  const indicator = h('span', { class: 'reader-indicator', 'data-testid': 'page-indicator' });

  /** Boutons précédent/suivant : en lecture de droite à gauche, « suivante » est à gauche. Un second jeu est placé sous la page. */
  const navs: Array<{ el: HTMLElement; prev: HTMLButtonElement; next: HTMLButtonElement; label: HTMLElement }> = [];
  const makeNav = (withLabel: boolean): HTMLElement => {
    const prev = h('button', { type: 'button', class: 'secondary' }, tr.t('files.prev'));
    const next = h('button', { type: 'button', class: 'secondary' }, tr.t('files.next'));
    prev.addEventListener('click', () => go(index - 1));
    next.addEventListener('click', () => go(index + 1));
    const label = withLabel ? indicator : h('span', { class: 'reader-indicator' });
    const el = h('div', { class: 'reader-nav' }, prev, label, next);
    navs.push({ el, prev, next, label });
    return el;
  };
  const topNav = makeNav(true);
  const bottomNav = makeNav(false);

  const translateBtn = h('button', { type: 'button', class: 'primary' }, tr.t('files.translatePage'));
  const allBtn = h('button', { type: 'button', class: 'secondary' }, tr.t('files.translateAll'));
  const stopBtn = h('button', { type: 'button', class: 'secondary', hidden: true }, tr.t('files.stop'));
  const toggleBtn = h('button', { type: 'button', class: 'secondary', hidden: true, 'aria-pressed': 'false' }, tr.t('mobile.hideTranslation'));
  const closeBtn = h('button', { type: 'button', class: 'link' }, tr.t('files.close'));

  const pageList = h('ol', { class: 'thumbs' });
  const listDetails = h('details', { class: 'page-list' }, h('summary', {}, tr.t('files.pageList')), pageList);
  let listBuilt = false;
  const buildList = (): void => {
    if (listBuilt) return;
    listBuilt = true;
    const items: HTMLElement[] = [];
    for (let i = 0; i < doc.pageCount; i++) {
      const btn = h('button', { type: 'button', class: 'secondary thumb', 'aria-label': tr.t('files.pageButton', { n: i + 1 }) });
      btn.dataset['index'] = String(i);
      btn.append(h('span', { 'aria-hidden': 'true' }, String(i + 1)));
      btn.addEventListener('click', () => go(i));
      items.push(h('li', {}, btn));
    }
    pageList.replaceChildren(...items);
    refreshList();
    if (doc.hasThumbnails) void loadThumbs();
  };
  /** Miniatures : paresseuses (l'image n'est décodée que lorsqu'elle devient visible). */
  const loadThumbs = async (): Promise<void> => {
    for (let i = 0; i < doc.pageCount && !destroyed; i++) {
      try {
        const file = await doc.getPage(i);
        const url = URL.createObjectURL(file);
        thumbUrls.push(url);
        const btn = pageList.querySelector<HTMLElement>(`button[data-index="${i}"]`);
        btn?.prepend(h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', class: 'thumb-img' }));
      } catch {
        // miniature absente : le numéro suffit
      }
    }
  };
  const refreshList = (): void => {
    for (const btn of pageList.querySelectorAll<HTMLElement>('button[data-index]')) {
      const i = Number(btn.dataset['index']);
      if (i === index) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
      btn.classList.toggle('done', results.has(i));
    }
  };
  listDetails.addEventListener('toggle', () => {
    if (listDetails.open) buildList();
  });

  const applyDirection = (): void => {
    const dir = currentDirection();
    for (const n of navs) n.el.dataset['dir'] = dir;
    bottomNav.hidden = dir !== 'ttb';
    dirSelect.value = dir;
  };

  const updateControls = (): void => {
    const total = doc.pageCount;
    const text = tr.t('files.pageOf', { n: index + 1, total });
    for (const n of navs) {
      n.label.textContent = text;
      n.prev.disabled = index <= 0;
      n.next.disabled = index >= total - 1;
    }
    translateBtn.disabled = busy;
    allBtn.disabled = busy;
    stopBtn.hidden = !busy || !allRunning;
    toggleBtn.hidden = !results.has(index);
    refreshList();
  };
  let allRunning = false;

  const releasePage = (): void => {
    overlay?.destroy();
    overlay = undefined;
    if (pageUrl) URL.revokeObjectURL(pageUrl);
    pageUrl = undefined;
  };

  async function show(i: number): Promise<void> {
    const seq = ++showSeq;
    index = i;
    releasePage();
    img.removeAttribute('src');
    img.alt = tr.t('files.pageAlt', { n: i + 1 });
    updateControls();
    let file: File;
    try {
      file = await doc.getPage(i);
    } catch (e) {
      if (seq === showSeq) setStatus(errorText(e, tr));
      return;
    }
    if (seq !== showSeq || destroyed) return;
    pageUrl = URL.createObjectURL(file);
    img.src = pageUrl;
    const bubbles = results.get(i);
    if (!bubbles) return;
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      bitmap = undefined; // sans source, le nettoyage suppose un fond blanc
    }
    if (seq !== showSeq || destroyed) return;
    img.alt = tr.t('files.translatedAlt', { n: i + 1 });
    overlay = mountOverlay(stage, img, bubbles, bitmap);
    overlay.setHidden(hiddenOverlay);
    updateControls();
  }

  function go(i: number): void {
    if (i < 0 || i >= doc.pageCount || i === index) return;
    void show(i);
  }

  /** Traduit une page : même chaîne que l'image choisie à la main (réduction, tranches, `POST /pages/translate`). */
  const translateOne = async (i: number): Promise<void> => {
    const file = await doc.getPage(i);
    const loaded = await loadPickedImage(file);
    const target = deps.targetLang();
    const res = await translatePrepared(deps.client(), loaded.input, {
      sourceLang: sourceLang.value as 'ja' | 'ko' | 'zh' | 'en' | 'fr',
      ...(target ? { targetLang: target } : {}),
      readingMode: readingModeForDirection(currentDirection()),
    });
    if (res.error !== undefined && res.bubbles.length === 0) throw res.error;
    if (res.quota) {
      deps.onQuota(res.quota);
      lastQuota = res.quota;
    }
    results.set(i, res.bubbles);
    if (i === index) await show(i);
    else refreshList();
    // Une bande partiellement traduite garde ses bulles ; une panne de quota en cours de bande arrête la suite.
    if (res.error !== undefined && classifyFailure(res.error) !== 'page') throw res.error;
  };
  let lastQuota: QuotaStatus | undefined;
  const quotaTail = (): string => (lastQuota ? ` ${quotaSummary(lastQuota, tr)}.` : '');

  const failureMessage = (e: unknown): string => (e instanceof ApiError ? describeError(e, tr).message : errorText(e, tr));

  translateBtn.addEventListener('click', () => {
    if (busy) return;
    const page = index;
    busy = true;
    updateControls();
    setStatus(tr.t('files.translatingPage', { n: page + 1 }));
    void (async () => {
      try {
        await translateOne(page);
        setStatus(`${tr.tn('files.pageDone', results.get(page)?.length ?? 0, { page: page + 1 })}${quotaTail()}`);
      } catch (e) {
        if (classifyFailure(e) === 'unauthorized') return deps.onUnauthorized(describeError(e, tr).message);
        setStatus(failureMessage(e));
      } finally {
        busy = false;
        if (!destroyed) updateControls();
      }
    })();
  });

  allBtn.addEventListener('click', () => {
    if (busy) return;
    const todo = Array.from({ length: doc.pageCount }, (_, i) => i).filter((i) => !results.has(i));
    if (todo.length === 0) return setStatus(tr.t('files.nothingToDo'));
    busy = true;
    allRunning = true;
    stopRequested = false;
    stopBtn.disabled = false;
    updateControls();
    stopBtn.focus();
    void (async () => {
      const failed: string[] = [];
      const outcome = await translateSequentially(todo, translateOne, {
        stopRequested: () => stopRequested || destroyed,
        onStart: (_i, position, total) => setStatus(tr.t('files.progress', { done: position, total })),
        onPageError: (i, e) => failed.push(tr.t('files.pageFailed', { n: i + 1, error: failureMessage(e) })),
      });
      busy = false;
      allRunning = false;
      if (destroyed) return;
      updateControls();
      if (outcome.stoppedBy === 'unauthorized') return deps.onUnauthorized(describeError(outcome.error, tr).message);
      const head =
        outcome.stoppedBy === 'quota'
          ? tr.t('files.quotaStop', { done: outcome.done })
          : outcome.stoppedBy === 'user'
            ? tr.t('files.allStopped', { done: outcome.done })
            : outcome.stoppedBy === 'transient'
              ? failureMessage(outcome.error)
              : tr.t('files.allDone', { done: outcome.done });
      setStatus([head + quotaTail(), ...failed].join(' '));
      allBtn.focus();
    })();
  });

  stopBtn.addEventListener('click', () => {
    stopRequested = true;
    stopBtn.disabled = true;
  });

  toggleBtn.addEventListener('click', () => {
    hiddenOverlay = !hiddenOverlay;
    overlay?.setHidden(hiddenOverlay);
    toggleBtn.textContent = hiddenOverlay ? tr.t('mobile.showTranslation') : tr.t('mobile.hideTranslation');
    toggleBtn.setAttribute('aria-pressed', String(hiddenOverlay));
  });

  dirSelect.addEventListener('change', () => {
    direction = dirSelect.value as ReadingDirection;
    if (deps.storage) saveReadingDirection(deps.storage, direction);
    applyDirection();
  });
  sourceLang.addEventListener('change', applyDirection);

  /** Flèches du clavier : « suivante » est à gauche en lecture de droite à gauche. */
  const onKey = (ev: KeyboardEvent): void => {
    const target = ev.target as HTMLElement | null;
    if (ev.altKey || ev.ctrlKey || ev.metaKey || target?.closest('select, input, textarea, summary')) return;
    const dir = currentDirection();
    if (dir === 'ttb' || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return;
    const forward = (ev.key === 'ArrowRight') === (dir === 'ltr');
    go(index + (forward ? 1 : -1));
  };
  document.addEventListener('keydown', onKey);

  closeBtn.addEventListener('click', () => deps.onClose());

  const element = h(
    'main',
    { id: 'main', class: 'reader' },
    h(
      'header',
      { class: 'bar' },
      h('h1', { tabindex: '-1' }, tr.t('files.reader')),
      h('p', { class: 'account' }, `${doc.name} `, closeBtn),
    ),
    h('p', { class: 'notice' }, tr.t('files.legal')),
    h(
      'div',
      { class: 'reader-settings' },
      h('div', { class: 'field' }, h('label', { for: 'reader-source-lang' }, tr.t('mobile.sourceLang')), sourceLang),
      h('div', { class: 'field' }, h('label', { for: 'reader-direction' }, tr.t('files.direction')), dirSelect),
    ),
    topNav,
    stage,
    bottomNav,
    h('div', { class: 'actions' }, translateBtn, allBtn, stopBtn, toggleBtn),
    status,
    listDetails,
  );

  applyDirection();
  setStatus(tr.tn('files.opened', doc.pageCount, { name: doc.name }));
  void show(0);

  return {
    element,
    destroy() {
      destroyed = true;
      stopRequested = true;
      document.removeEventListener('keydown', onKey);
      releasePage();
      for (const url of thumbUrls) URL.revokeObjectURL(url);
      doc.destroy();
    },
  };
}
