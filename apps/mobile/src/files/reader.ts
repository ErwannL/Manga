import { ApiError, errorText } from '@manga/client-core';
import type { ApiClient, AppTranslator, MessageKey } from '@manga/client-core';
import { resolveReadingDirection } from '@manga/shared';
import type { Bubble, QuotaStatus, ReadingDirection, TargetLanguageCode } from '@manga/shared';
import { loadPickedImage } from '../image-io.js';
import { describeError, quotaSummary } from '../logic.js';
import { mountOverlay } from '../overlay-view.js';
import type { OverlayView } from '../overlay-view.js';
import { translatePrepared } from '../strip.js';
import { seriesRequestFields } from '../series-choice.js';
import type { SeriesPanel } from '../series-panel.js';
import { h } from './dom.js';
import { planLazyWindow } from './lazy-window.js';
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
  /** Sélecteur de série, chapitre et mémoire : sa sélection part avec chaque traduction. Détruit avec le lecteur. */
  series: SeriesPanel;
  /** Mémorise le sens de lecture (localStorage) ; sans lui, le réglage vaut pour la session. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined;
}

export interface ReaderView {
  element: HTMLElement;
  destroy(): void;
}

/** Page du défilement continu : emplacement (hauteur stable), image et overlay, chargés seulement près de l'écran. */
interface Slot {
  el: HTMLElement;
  img: HTMLImageElement;
  state: 'idle' | 'loading' | 'ready';
  /** Invalide les chargements en cours quand la page est libérée. */
  seq: number;
  url?: string | undefined;
  overlay?: OverlayView | undefined;
}

const DIRECTIONS = [
  ['rtl', 'files.dir.rtl'],
  ['ltr', 'files.dir.ltr'],
  ['ttb', 'files.dir.ttb'],
] as const satisfies ReadonlyArray<readonly [ReadingDirection, MessageKey]>;

/**
 * Lecteur d'un fichier ouvert : une page à la fois (ou, en sens vertical, toutes les pages dans une colonne qui défile,
 * rendues à la demande), liste des pages, « Traduire cette page » et « Traduire tout »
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
  /** Défilement continu (sens vertical) : une colonne de pages empilées. */
  const column = h('div', { class: 'webtoon', hidden: true, tabindex: '0', role: 'region', 'aria-label': tr.t('files.webtoonLabel'), 'data-testid': 'webtoon' });
  let webtoon = false;
  let slots: Slot[] = [];
  const wtVisible = new Set<number>();
  let wtObservers: IntersectionObserver[] = [];
  let planRaf = 0;
  let edgeRaf = 0;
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
    setWebtoon(dir === 'ttb');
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
    if (i < 0 || i >= doc.pageCount) return;
    if (webtoon) {
      index = i;
      updateControls();
      slots[i]?.el.scrollIntoView({ block: 'start' });
      return;
    }
    if (i === index) return;
    void show(i);
  }

  // --- Défilement continu ------------------------------------------------------------------------
  const loadedSlots = (): Set<number> => new Set(slots.flatMap((s, i) => (s.state === 'idle' ? [] : [i])));

  function releaseSlot(i: number): void {
    const slot = slots[i];
    if (!slot) return;
    slot.seq++;
    slot.state = 'idle';
    slot.overlay?.destroy();
    slot.overlay = undefined;
    if (slot.url) URL.revokeObjectURL(slot.url);
    slot.url = undefined;
    slot.img.removeAttribute('src'); // la hauteur reste (aspect-ratio) : pas de saut de défilement
  }

  /** Superpose la traduction d'une page chargée (ou la remplace après une nouvelle traduction). */
  function remountSlotOverlay(i: number): void {
    const slot = slots[i];
    const bubbles = results.get(i);
    if (!slot || slot.state !== 'ready' || !bubbles) return;
    const seq = slot.seq;
    void (async () => {
      let file: File;
      try {
        file = await doc.getPage(i);
      } catch {
        return;
      }
      let bitmap: ImageBitmap | undefined;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        bitmap = undefined; // sans source, le nettoyage suppose un fond blanc
      }
      if (destroyed || slot.seq !== seq || slot.state !== 'ready') return;
      slot.overlay?.destroy();
      slot.img.alt = tr.t('files.translatedAlt', { n: i + 1 });
      slot.overlay = mountOverlay(slot.el, slot.img, bubbles, bitmap);
      slot.overlay.setHidden(hiddenOverlay);
      updateControls();
    })();
  }

  async function loadSlot(i: number): Promise<void> {
    const slot = slots[i];
    if (!slot || slot.state !== 'idle') return;
    slot.state = 'loading';
    const seq = ++slot.seq;
    let file: File;
    try {
      file = await doc.getPage(i);
    } catch (e) {
      if (slot.seq === seq) {
        slot.state = 'idle';
        setStatus(errorText(e, tr));
      }
      return;
    }
    if (destroyed || slot.seq !== seq) return;
    slot.url = URL.createObjectURL(file);
    slot.img.src = slot.url;
    await slot.img.decode().catch(() => undefined);
    if (destroyed || slot.seq !== seq) return;
    if (slot.img.naturalWidth > 0) slot.el.style.aspectRatio = `${slot.img.naturalWidth} / ${slot.img.naturalHeight}`;
    slot.state = 'ready';
    remountSlotOverlay(i);
  }

  /** Charge les pages proches de l'écran et libère les lointaines (borne la mémoire, y compris les rendus de PDF). */
  function applyWindow(): void {
    planRaf = 0;
    if (!webtoon || destroyed) return;
    const plan = planLazyWindow(wtVisible, loadedSlots(), doc.pageCount);
    for (const i of plan.release) releaseSlot(i);
    for (const i of plan.load) void loadSlot(i);
  }
  const scheduleWindow = (): void => {
    if (!planRaf) planRaf = requestAnimationFrame(applyWindow);
  };

  /** Ligne médiane hors de la colonne (au-dessus de la première page, sous la dernière) : l'indicateur reste sur la page de bout. */
  const edgeCheck = (): void => {
    edgeRaf = 0;
    const first = slots[0];
    const last = slots[slots.length - 1];
    if (!webtoon || !first || !last) return;
    const mid = window.innerHeight / 2;
    const edge = first.el.getBoundingClientRect().top > mid ? 0 : last.el.getBoundingClientRect().bottom < mid ? slots.length - 1 : undefined;
    if (edge !== undefined && edge !== index) {
      index = edge;
      updateControls();
    }
  };
  const onScroll = (): void => {
    if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeCheck);
  };

  function buildWebtoon(): void {
    slots = Array.from({ length: doc.pageCount }, (_, i) => {
      const slotImg = h('img', { class: 'page', alt: tr.t('files.pageAlt', { n: i + 1 }), decoding: 'async' });
      const el = h('div', { class: 'wt-page', 'data-index': String(i) }, slotImg);
      return { el, img: slotImg, state: 'idle', seq: 0 } satisfies Slot;
    });
    column.replaceChildren(...slots.map((s) => s.el));
    const indexOf = (target: Element): number => Number((target as HTMLElement).dataset['index']);
    // Pages proches de l'écran (marge d'un demi-écran de chaque côté).
    const near = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = indexOf(e.target);
          if (e.isIntersecting) wtVisible.add(i);
          else wtVisible.delete(i);
        }
        scheduleWindow();
      },
      { rootMargin: '50% 0px' },
    );
    // Page « courante » : celle qui coupe la ligne médiane de l'écran.
    const middle = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = indexOf(e.target);
          if (e.isIntersecting && i !== index) {
            index = i;
            updateControls();
          }
        }
      },
      { rootMargin: '-50% 0px -50% 0px' },
    );
    for (const s of slots) {
      near.observe(s.el);
      middle.observe(s.el);
    }
    wtObservers = [near, middle];
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  function teardownWebtoon(): void {
    for (const o of wtObservers) o.disconnect();
    wtObservers = [];
    window.removeEventListener('scroll', onScroll);
    if (planRaf) cancelAnimationFrame(planRaf);
    if (edgeRaf) cancelAnimationFrame(edgeRaf);
    planRaf = edgeRaf = 0;
    for (let i = 0; i < slots.length; i++) releaseSlot(i);
    slots = [];
    wtVisible.clear();
    column.replaceChildren();
  }

  function setWebtoon(on: boolean): void {
    if (on === webtoon) return;
    webtoon = on;
    stage.hidden = on;
    column.hidden = !on;
    if (on) {
      showSeq++; // abandonne un chargement de page en cours
      releasePage();
      img.removeAttribute('src');
      buildWebtoon();
      const target = index;
      requestAnimationFrame(() => slots[target]?.el.scrollIntoView({ block: 'start' }));
    } else {
      teardownWebtoon();
      void show(index);
    }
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
      ...seriesRequestFields(deps.series.current()),
    });
    if (res.error !== undefined && res.bubbles.length === 0) throw res.error;
    if (res.quota) {
      deps.onQuota(res.quota);
      lastQuota = res.quota;
    }
    results.set(i, res.bubbles);
    if (webtoon) {
      remountSlotOverlay(i);
      refreshList();
    } else if (i === index) await show(i);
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
    for (const s of slots) s.overlay?.setHidden(hiddenOverlay);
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
    if (dir === 'ttb') {
      // Défilement continu : espace et PageHaut/PageBas font défiler d'un écran, même quand le focus est sur la colonne.
      if (!webtoon || target?.closest('button, a')) return;
      const down = ev.key === ' ' ? !ev.shiftKey : ev.key === 'PageDown' ? true : ev.key === 'PageUp' ? false : undefined;
      if (down === undefined) return;
      ev.preventDefault();
      window.scrollBy({ top: (down ? 1 : -1) * window.innerHeight * 0.9 });
      return;
    }
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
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
    deps.series.element,
    topNav,
    stage,
    column,
    bottomNav,
    h('div', { class: 'actions' }, translateBtn, allBtn, stopBtn, toggleBtn),
    status,
    listDetails,
  );

  applyDirection();
  setStatus(tr.tn('files.opened', doc.pageCount, { name: doc.name }));
  if (!webtoon) void show(0);

  return {
    element,
    destroy() {
      destroyed = true;
      stopRequested = true;
      document.removeEventListener('keydown', onKey);
      releasePage();
      teardownWebtoon();
      deps.series.destroy();
      for (const url of thumbUrls) URL.revokeObjectURL(url);
      doc.destroy();
    },
  };
}
