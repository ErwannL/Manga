import type { Bubble } from '@manga/shared';
import { computeOverlayLayout } from '../../extension/src/overlay-layout.js';
import { createBubbleElement } from '../../extension/src/overlay-bubble.js';
import { renderLayer } from '../../extension/src/overlay-render.js';
import type { LayerRender } from '../../extension/src/overlay-render.js';
import { ensureFonts } from './fonts.js';

export interface OverlayView {
  setHidden(hidden: boolean): void;
  destroy(): void;
}

/**
 * Superpose la traduction à l'image affichée. Même moteur que l'extension : bbox relatives -> pixels
 * (`computeOverlayLayout`), nettoyage et lettrage des bulles dans un canvas (`@manga/lettering` via `renderLayer`),
 * texte lisible par les lecteurs d'écran dans des blocs positionnés sur chaque bulle. Pas de Shadow DOM :
 * la page est la nôtre et son CSS est maîtrisé.
 *
 * `host` : conteneur positionné (position: relative) qui entoure `img` ; l'overlay le remplit.
 */
export function mountOverlay(host: HTMLElement, img: HTMLImageElement, bubbles: readonly Bubble[], source: ImageBitmap | undefined): OverlayView {
  const layerCanvas = document.createElement('canvas');
  layerCanvas.className = 'layer';
  layerCanvas.setAttribute('aria-hidden', 'true');
  const bubbleLayer = document.createElement('div');
  bubbleLayer.className = 'bubbles';
  const frame = document.createElement('div');
  frame.className = 'overlay';
  frame.dataset['testid'] = 'overlay';
  frame.append(layerCanvas, bubbleLayer);
  host.append(frame);

  let layer: LayerRender | undefined;
  let destroyed = false;
  let raf = 0;

  const draw = (): void => {
    raf = 0;
    if (destroyed) return;
    const rect = img.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const layout = computeOverlayLayout(
      { left: rect.left - hostRect.left, top: rect.top - hostRect.top, width: rect.width, height: rect.height },
      bubbles,
      { width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY },
    );
    frame.style.cssText = `left:${layout.frame.left}px;top:${layout.frame.top}px;width:${layout.frame.width}px;height:${layout.frame.height}px;`;
    bubbleLayer.replaceChildren(...layout.blocks.map((b) => createBubbleElement(document, b)));
    if (layer && layout.visible) {
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      layerCanvas.width = Math.max(1, Math.round(layout.frame.width * dpr));
      layerCanvas.height = Math.max(1, Math.round(layout.frame.height * dpr));
      const ctx = layerCanvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(layer.canvas, 0, 0, layerCanvas.width, layerCanvas.height);
      }
    }
  };
  const schedule = (): void => {
    if (!raf && !destroyed) raf = requestAnimationFrame(draw);
  };

  const observer = new ResizeObserver(schedule);
  observer.observe(img);
  window.addEventListener('resize', schedule, { passive: true });

  void ensureFonts().then(() => {
    if (destroyed) return;
    try {
      const natural = { width: img.naturalWidth || 1, height: img.naturalHeight || 1 };
      layer = renderLayer(source, natural, bubbles);
      frame.classList.remove('no-canvas');
      frame.dataset['state'] = 'ready';
    } catch {
      // Canvas indisponible : repli en blocs de texte simples (voir .no-canvas).
      frame.classList.add('no-canvas');
      frame.dataset['state'] = 'fallback';
    }
    schedule();
  });
  schedule();

  return {
    setHidden(hidden) {
      frame.hidden = hidden;
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      frame.remove();
    },
  };
}
