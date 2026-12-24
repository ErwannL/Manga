import type { Bubble } from '@manga/shared';
import { ensureFonts, ensureLightFont } from './fonts.js';
import { computeOverlayLayout } from '@manga/client-core';
import { UNTRANSLATED_CSS, createBubbleElement, frTranslator } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';
import type { OverlayLayout } from '@manga/client-core';
import { createLayerRenderer } from '@manga/client-core';
import type { LayerRender, LayerRenderer } from '@manga/client-core';
import { followsPage, pageOrigin } from './page-scroll.js';
import { planEngine, warmPlanEngine } from './plan-engine.js';

export const OVERLAY_HOST_ATTR = 'data-manga-overlay';

// Contrastes : texte #111 sur #fff (~18:1), boutons #fff sur #1a1a1a (~17:1) : AA largement respecté.
const STYLE = `
:host { all: initial; }
.frame { position: absolute; inset: 0; pointer-events: none; font-family: system-ui, "Segoe UI", sans-serif; }
.layer { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
/* Le rendu visible est dessiné dans le canvas ; ces blocs, positionnés sur chaque bulle, portent le texte pour les lecteurs d'écran. */
.bubble {
  position: absolute; box-sizing: border-box; overflow: hidden;
  background: transparent; color: transparent; border: 0;
  line-height: 1.2; overflow-wrap: anywhere;
}
/* Repli sans canvas : bloc de texte simple, à la forme de la bbox. */
.frame.no-canvas .bubble {
  padding: 3px; background: #ffffff; color: #111111; border: 1px solid #111111; border-radius: 50%;
  display: flex; align-items: center; justify-content: center; text-align: center; font-weight: 600;
}
${UNTRANSLATED_CSS}
.frame.hidden .bubble, .frame.hidden .layer { display: none; }
.toolbar { position: absolute; right: 4px; display: flex; gap: 4px; align-items: center; pointer-events: auto; }
/* Couche ancrée à la page : la barre colle au haut de l'écran tant que l'image est visible, sans script au défilement. */
.frame.anchored .toolbar {
  position: sticky; top: 4px; right: auto; width: fit-content; max-width: calc(100% - 8px); margin: 0 4px 0 auto;
}
/* Barre repliée (par défaut) : un petit bouton dans le coin (qui tourne pendant la traduction), plus l'erreur s'il y en a
   une ; le message en cours et les commandes au clic, pour ne jamais masquer l'image. */
.toolbar .handle {
  position: relative; width: 28px; height: 28px; padding: 0; border-radius: 50%; font: 700 13px/1 system-ui, sans-serif;
  opacity: 0.75;
}
.toolbar .handle:hover, .toolbar .handle:focus-visible, .toolbar.open .handle, .toolbar.busy .handle { opacity: 1; }
.toolbar.busy .handle::after {
  content: ''; position: absolute; inset: -5px; border-radius: 50%; border: 3px solid transparent;
  border-top-color: #ffd400; border-right-color: #ffd400; animation: manga-spin 0.9s linear infinite;
}
@keyframes manga-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .toolbar.busy .handle::after { animation: none; border-color: #ffd400; border-style: dashed; }
}
.toolbar:not(.open) .action { display: none; }
.toolbar:not(.open):not(.error) .status { display: none; }
.toolbar.error .status { background: #8a1c1c; }
.toolbar button {
  font: 600 12px/1.2 system-ui, sans-serif; color: #ffffff; background: #1a1a1a;
  border: 2px solid #ffffff; border-radius: 6px; padding: 4px 8px; cursor: pointer;
}
.toolbar button:hover:not(:disabled) { background: #333333; }
.toolbar button:disabled { color: #d0d0d0; border-color: #8a8a8a; cursor: not-allowed; }
.toolbar button:focus-visible { outline: 3px solid #ffd400; outline-offset: 1px; }
.status { font: 600 12px/1.2 system-ui, sans-serif; color: #ffffff; background: #1a1a1a; padding: 4px 8px; border-radius: 6px; }
.status:empty { display: none; }
`;

/**
 * Nature du message de la barre. Barre repliée : `busy` fait tourner le bouton (message en info-bulle), `error` reste
 * affiché en clair ; `done` ne se voit qu'en ouvrant la barre.
 */
export type StatusKind = 'busy' | 'done' | 'error';

/**
 * Zone couverte par l'overlay : une image, ou un lot de tranches assemblées (plusieurs images empilées, plus le contexte
 * pris sur les voisines). Les bulles sont en coordonnées relatives (0..1) de cette zone.
 */
export interface OverlayTarget {
  /** Rectangle couvert, en coordonnées de la fenêtre. */
  rect(): { left: number; top: number; width: number; height: number };
  /** Taille de référence (px) quand aucune image source n'est fournie. */
  natural(): { width: number; height: number };
  /** Éléments dont la taille est suivie. */
  elements: readonly Element[];
  /** Décalage (px CSS) entre le haut de la zone et l'endroit où placer la barre (haut des tranches propres). */
  toolbarOffset?(): number;
  /**
   * L'image traduite est-elle affichée ? Faux quand le site l'a retirée ou remplacée par une image d'attente (lecteurs qui
   * déchargent les images loin de l'écran) : la traduction est alors masquée, pour ne pas laisser flotter des morceaux de
   * l'image d'origine (bulles nettoyées) sur une zone vide. Elle revient quand l'image revient.
   */
  present?(): boolean;
}

/** Attente (ms) sans nouvelle bulle avant de libérer la copie de l'image et les analyses gardées pour le rendu. */
const RENDERER_IDLE_MS = 45_000;

/** Zone d'une image seule. */
export function imageTarget(img: HTMLImageElement): OverlayTarget {
  return {
    rect: () => img.getBoundingClientRect(),
    natural: () => ({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 }),
    elements: [img],
  };
}

export interface OverlayController {
  /** Image d'origine (octets capturés) : sert à échantillonner la couleur de fond de chaque bulle. Optionnelle. */
  setSource(bitmap: ImageBitmap | undefined): void;
  setBubbles(bubbles: readonly Bubble[]): void;
  /** Langue cible (BCP-47) des traductions : polices, césure et direction (`dir="rtl"`) selon l'écriture. */
  setLanguage(lang: string | undefined): void;
  setStatus(text: string, kind?: StatusKind): void;
  /** Résolu quand le lettrage demandé est dessiné (tout de suite s'il n'y en a pas). */
  rendered(): Promise<void>;
  destroy(): void;
}

/**
 * Overlay positionné sur une image (ou un lot de tranches), isolé dans un Shadow DOM. Il est ancré à la page dès que
 * l'image défile avec elle : le navigateur les déplace ensemble. En position fixe (image dans un conteneur défilant), il
 * est recalculé après chaque défilement et suit donc avec une image de retard.
 * Sans `onEdit`, le bouton « Mode éditeur » n'est pas proposé (lot de tranches : pas d'image unique à éditer).
 */
export function createOverlay(
  input: HTMLImageElement | OverlayTarget,
  onClose?: () => void,
  onEdit?: (bubbles: readonly Bubble[]) => void,
  tr: AppTranslator = frTranslator,
): OverlayController {
  const target = input instanceof HTMLImageElement ? imageTarget(input) : input;
  const host = document.createElement('div');
  host.setAttribute(OVERLAY_HOST_ATTR, '');
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; pointer-events: none; display: none;';
  const root = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = STYLE;
  const frame = document.createElement('div');
  frame.className = 'frame';
  const layerCanvas = document.createElement('canvas');
  layerCanvas.className = 'layer';
  layerCanvas.setAttribute('aria-hidden', 'true');
  const bubbleLayer = document.createElement('div');
  bubbleLayer.className = 'bubbles';
  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', tr.t('overlay.toolbar'));
  const status = document.createElement('span');
  status.className = 'status';
  status.setAttribute('role', 'status');
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'handle';
  handle.textContent = '文';
  handle.setAttribute('aria-expanded', 'false');
  handle.setAttribute('aria-label', tr.t('overlay.menu.aria'));
  handle.title = tr.t('overlay.menu.aria');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'action';
  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'action';
  editBtn.hidden = onEdit === undefined;
  editBtn.textContent = tr.t('overlay.edit');
  editBtn.setAttribute('aria-label', tr.t('overlay.edit.aria'));
  editBtn.disabled = true;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'action';
  closeBtn.textContent = tr.t('common.close');
  closeBtn.setAttribute('aria-label', tr.t('overlay.close.aria'));
  toolbar.append(status, toggle, editBtn, closeBtn, handle);
  handle.addEventListener('click', () => {
    const open = !toolbar.classList.contains('open');
    toolbar.classList.toggle('open', open);
    handle.setAttribute('aria-expanded', String(open));
  });
  frame.append(layerCanvas, bubbleLayer, toolbar);
  root.append(style, frame);
  document.documentElement.append(host);

  let bubbles: readonly Bubble[] = [];
  let source: ImageBitmap | undefined;
  let lang: string | undefined;
  /** Couche rendue (nettoyage + lettrage) à la résolution de la page ; recalculée seulement quand les bulles changent. */
  let layer: LayerRender | undefined;
  /** Moteur de rendu de l'image courante : garde l'analyse des bulles déjà vues tant que d'autres arrivent. */
  let renderer: LayerRenderer | undefined;
  let releaseTimer = 0;
  let layerVersion = 0;
  let drawnVersion = -1;
  let drawnW = 0;
  let drawnH = 0;
  let renderToken = 0;
  let hidden = false;
  let raf = 0;
  let destroyed = false;

  const syncToggle = (): void => {
    toggle.textContent = hidden ? tr.t('common.show') : tr.t('common.hide');
    toggle.setAttribute('aria-pressed', String(hidden));
    toggle.setAttribute('aria-label', hidden ? tr.t('overlay.show.aria') : tr.t('overlay.hide.aria'));
    frame.classList.toggle('hidden', hidden);
  };
  toggle.addEventListener('click', () => {
    hidden = !hidden;
    syncToggle();
  });
  editBtn.addEventListener('click', () => onEdit?.(bubbles));
  closeBtn.addEventListener('click', () => {
    destroy();
    onClose?.();
  });
  syncToggle();

  /** Affiche la couche rendue à la taille de l'image (netteté : résolution écran). Ne redessine que si nécessaire. */
  const drawLayer = (cssW: number, cssH: number): void => {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (drawnVersion === layerVersion && drawnW === w && drawnH === h) return;
    layerCanvas.width = w;
    layerCanvas.height = h;
    const ctx = layerCanvas.getContext('2d');
    if (ctx && layer) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(layer.canvas, 0, 0, w, h);
    }
    drawnVersion = layerVersion;
    drawnW = w;
    drawnH = h;
  };

  /** Copie de l'image et analyses gardées en mémoire : rendues quand plus aucune bulle n'arrive. */
  const releaseRenderer = (): void => {
    window.clearTimeout(releaseTimer);
    renderer?.dispose();
    renderer = undefined;
  };

  /**
   * (Re)rend la couche une fois les polices chargées ; un appel plus récent annule le précédent. La couche affichée reste en place pendant
   * le calcul. `data-state` n'est posé (`ready` ou `fallback`) qu'une fois la DERNIÈRE couche demandée dessinée.
   */
  const rebuildLayer = async (): Promise<void> => {
    const token = ++renderToken;
    layerCanvas.removeAttribute('data-state');
    if (bubbles.length === 0) {
      layer = undefined;
      layerVersion++;
      schedule();
      return;
    }
    await ensureFonts();
    if (bubbles.some((b) => b.voice === 'whisper')) await ensureLightFont();
    if (destroyed || token !== renderToken) return;
    window.clearTimeout(releaseTimer);
    try {
      renderer ??= createLayerRenderer(source, source ? { width: source.width, height: source.height } : target.natural(), planEngine);
      const next = await renderer.render(bubbles, lang, () => destroyed || token !== renderToken);
      if (!next || destroyed || token !== renderToken) return;
      layer = next;
      releaseTimer = window.setTimeout(releaseRenderer, RENDERER_IDLE_MS);
      frame.classList.remove('no-canvas');
      layerCanvas.dataset['fit'] = JSON.stringify(
        layer.reports.map((r) => ({ fontSize: r.fit.fontSize, lines: r.fit.lines.length, fits: r.fit.fits, style: r.textStyle })),
      );
    } catch {
      if (destroyed || token !== renderToken) return;
      layer = undefined;
      frame.classList.add('no-canvas');
    }
    layerVersion++;
    lastKey = '';
    schedule();
    layerCanvas.dataset['state'] = layer ? 'ready' : 'fallback';
  };

  const render = (layout: OverlayLayout): void => {
    if (!layout.visible || (target.present && !target.present())) {
      host.style.display = 'none';
      return;
    }
    const f = layout.frame;
    // Une lecture à l'écran en cours masque les couches (`visibility`) : un nouveau calcul ne doit pas les réafficher.
    const visibility = host.style.visibility;
    host.style.cssText =
      `all: initial; position: ${anchored ? 'absolute' : 'fixed'}; z-index: 2147483646; pointer-events: none; display: block; ` +
      `left: ${f.left}px; top: ${f.top}px; width: ${f.width}px; height: ${f.height}px; overflow: hidden;` +
      // `clip` ne crée pas de conteneur défilant : la barre peut coller à l'écran.
      (anchored ? ' overflow: clip;' : '');
    host.style.visibility = visibility;
    drawLayer(f.width, f.height);
    // La barre d'outils reste visible même si le haut de l'image est sorti de l'écran.
    const offset = target.toolbarOffset?.() ?? 0;
    frame.classList.toggle('anchored', anchored);
    toolbar.style.marginTop = anchored ? `${offset + 4}px` : '';
    toolbar.style.top = anchored ? '' : `${Math.max(offset + 4, 4 - f.top)}px`;
    bubbleLayer.replaceChildren(
      ...layout.blocks.map((b) => createBubbleElement(document, b, lang, (text) => tr.t('overlay.untranslated', { text }))),
    );
  };

  let lastKey = '';
  // Un lot de tranches est d'un seul tenant : sa première image suffit à savoir comment il défile.
  const canAnchor = (): boolean => target.elements[0] !== undefined && followsPage(target.elements[0]);
  let anchored = canAnchor();
  const update = (): void => {
    raf = 0;
    if (destroyed) return;
    const r = target.rect();
    // Ancrée, la couche est prête un écran à l'avance : elle entre dans la fenêtre en même temps que son image.
    const ahead = anchored ? window.innerHeight : 0;
    const viewport = { width: window.innerWidth, height: window.innerHeight + 2 * ahead };
    const layout = computeOverlayLayout({ left: r.left, top: r.top + ahead, width: r.width, height: r.height }, bubbles, viewport);
    const origin = anchored ? pageOrigin() : { x: 0, y: 0 };
    // Arrondi : le rectangle et le défilement ont des décimales, leur différence ne doit pas varier d'une image à l'autre.
    const px = (v: number): number => Math.round(v * 100) / 100;
    layout.frame = { ...layout.frame, left: px(r.left - origin.x), top: px(r.top - origin.y) };
    const key = `${anchored}|${target.present?.() ?? true}|${JSON.stringify(layout)}`;
    if (key === lastKey) return;
    lastKey = key;
    render(layout);
  };
  const schedule = (): void => {
    if (!raf && !destroyed) raf = requestAnimationFrame(update);
  };

  const resizeObserver = new ResizeObserver(schedule);
  for (const el of target.elements) resizeObserver.observe(el);
  // Image remplacée ou déchargée par le site : masquer (ou réafficher) tout de suite, sans attendre le filet de 500 ms.
  const srcObserver = new MutationObserver(schedule);
  for (const el of target.elements) srcObserver.observe(el, { attributes: true, attributeFilter: ['src', 'srcset', 'style', 'class'] });
  for (const el of target.elements) {
    el.addEventListener('load', schedule);
    el.addEventListener('error', schedule);
  }
  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  // Filet de sécurité : décalages de mise en page sans événement (images chargées en différé, etc.).
  const interval = window.setInterval(() => {
    anchored = canAnchor();
    schedule();
  }, 500);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    if (raf) cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    srcObserver.disconnect();
    for (const el of target.elements) {
      el.removeEventListener('load', schedule);
      el.removeEventListener('error', schedule);
    }
    window.removeEventListener('scroll', schedule, { capture: true });
    window.removeEventListener('resize', schedule);
    window.clearInterval(interval);
    releaseRenderer();
    source?.close();
    source = undefined;
    host.remove();
  }

  schedule();
  warmPlanEngine();
  return {
    setSource(bitmap) {
      source?.close();
      source = bitmap;
      releaseRenderer();
    },
    setLanguage(next) {
      lang = next;
    },
    setBubbles(next) {
      bubbles = next;
      editBtn.disabled = next.length === 0;
      lastKey = '';
      void rebuildLayer();
      schedule();
    },
    setStatus(text, kind = 'done') {
      status.textContent = text;
      handle.title = text ? `${text} · ${tr.t('overlay.menu.aria')}` : tr.t('overlay.menu.aria');
      toolbar.classList.toggle('busy', kind === 'busy');
      toolbar.classList.toggle('error', kind === 'error');
    },
    async rendered() {
      while (!destroyed && bubbles.length > 0 && layerCanvas.dataset['state'] === undefined) await new Promise((r) => setTimeout(r, 60));
    },
    destroy,
  };
}
