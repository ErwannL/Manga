import type { Bubble } from '@manga/shared';
import { ensureFonts } from './fonts.js';
import { UNTRANSLATED_LABEL, computeOverlayLayout } from './overlay-layout.js';
import type { OverlayLayout } from './overlay-layout.js';
import { renderLayer } from './overlay-render.js';
import type { LayerRender } from './overlay-render.js';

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
/* Bulle non traduite : texte d'origine de l'image visible, contour pointillé sombre doublé d'un liseré clair, lisible sur tout fond. */
.bubble.untranslated {
  outline: 2px dashed #111111; outline-offset: -2px; box-shadow: inset 0 0 0 4px rgba(255, 255, 255, 0.85);
}
.frame.no-canvas .bubble.untranslated { color: #111111; }
.frame.hidden .bubble, .frame.hidden .layer { display: none; }
.toolbar { position: absolute; right: 4px; display: flex; gap: 4px; align-items: center; pointer-events: auto; }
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

export interface OverlayController {
  /** Image d'origine (octets capturés) : sert à échantillonner la couleur de fond de chaque bulle. Optionnelle. */
  setSource(bitmap: ImageBitmap | undefined): void;
  setBubbles(bubbles: readonly Bubble[]): void;
  setStatus(text: string): void;
  destroy(): void;
}

/** Overlay positionné sur une image, isolé dans un Shadow DOM, recalculé au scroll/resize. */
export function createOverlay(
  img: HTMLImageElement,
  onClose?: () => void,
  onEdit?: (bubbles: readonly Bubble[]) => void,
): OverlayController {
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
  toolbar.setAttribute('aria-label', 'Traduction du manga');
  const status = document.createElement('span');
  status.className = 'status';
  status.setAttribute('role', 'status');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.textContent = 'Mode éditeur';
  editBtn.setAttribute('aria-label', "Ouvrir le mode éditeur pour corriger et exporter la page");
  editBtn.disabled = true;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'Fermer';
  closeBtn.setAttribute('aria-label', 'Fermer la traduction');
  toolbar.append(status, toggle, editBtn, closeBtn);
  frame.append(layerCanvas, bubbleLayer, toolbar);
  root.append(style, frame);
  document.documentElement.append(host);

  let bubbles: readonly Bubble[] = [];
  let source: ImageBitmap | undefined;
  /** Couche rendue (nettoyage + lettrage) à la résolution de la page ; recalculée seulement quand les bulles changent. */
  let layer: LayerRender | undefined;
  let layerVersion = 0;
  let drawnVersion = -1;
  let drawnW = 0;
  let drawnH = 0;
  let renderToken = 0;
  let hidden = false;
  let raf = 0;
  let destroyed = false;

  const syncToggle = (): void => {
    toggle.textContent = hidden ? 'Afficher' : 'Masquer';
    toggle.setAttribute('aria-pressed', String(hidden));
    toggle.setAttribute('aria-label', hidden ? 'Afficher la traduction' : 'Masquer la traduction');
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

  /** (Re)rend la couche une fois les polices chargées ; un appel plus récent annule le précédent. */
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
    if (destroyed || token !== renderToken) return;
    try {
      const natural = source ? { width: source.width, height: source.height } : { width: img.naturalWidth || 1, height: img.naturalHeight || 1 };
      layer = renderLayer(source, natural, bubbles);
      frame.classList.remove('no-canvas');
      layerCanvas.dataset['fit'] = JSON.stringify(
        layer.reports.map((r) => ({ fontSize: r.fit.fontSize, lines: r.fit.lines.length, fits: r.fit.fits, style: r.textStyle })),
      );
    } catch {
      layer = undefined;
      frame.classList.add('no-canvas');
    }
    layerVersion++;
    lastKey = '';
    schedule();
    layerCanvas.dataset['state'] = layer ? 'ready' : 'fallback';
  };

  const render = (layout: OverlayLayout): void => {
    if (!layout.visible) {
      host.style.display = 'none';
      return;
    }
    const f = layout.frame;
    host.style.cssText =
      `all: initial; position: fixed; z-index: 2147483646; pointer-events: none; display: block; ` +
      `left: ${f.left}px; top: ${f.top}px; width: ${f.width}px; height: ${f.height}px; overflow: hidden;`;
    drawLayer(f.width, f.height);
    // La barre d'outils reste visible même si le haut de l'image est sorti de l'écran.
    toolbar.style.top = `${Math.max(4, 4 - f.top)}px`;
    bubbleLayer.replaceChildren(
      ...layout.blocks.map((b) => {
        const el = document.createElement('div');
        el.className = 'bubble';
        el.textContent = b.text;
        if (b.untranslated) {
          el.classList.add('untranslated');
          el.setAttribute('role', 'group');
          el.setAttribute('aria-label', `${UNTRANSLATED_LABEL} : ${b.text}`);
        }
        el.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;font-size:${b.fontSize}px;`;
        return el;
      }),
    );
  };

  let lastKey = '';
  const update = (): void => {
    raf = 0;
    if (destroyed) return;
    const r = img.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const layout = computeOverlayLayout({ left: r.left, top: r.top, width: r.width, height: r.height }, bubbles, viewport);
    const key = JSON.stringify(layout);
    if (key === lastKey) return;
    lastKey = key;
    render(layout);
  };
  const schedule = (): void => {
    if (!raf && !destroyed) raf = requestAnimationFrame(update);
  };

  const resizeObserver = new ResizeObserver(schedule);
  resizeObserver.observe(img);
  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  // Filet de sécurité : décalages de mise en page sans événement (images chargées en différé, etc.).
  const interval = window.setInterval(schedule, 500);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    if (raf) cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    window.removeEventListener('scroll', schedule, { capture: true });
    window.removeEventListener('resize', schedule);
    window.clearInterval(interval);
    source?.close();
    source = undefined;
    host.remove();
  }

  schedule();
  return {
    setSource(bitmap) {
      source?.close();
      source = bitmap;
    },
    setBubbles(next) {
      bubbles = next;
      editBtn.disabled = next.length === 0;
      lastKey = '';
      void rebuildLayer();
      schedule();
    },
    setStatus(text) {
      status.textContent = text;
    },
    destroy,
  };
}
