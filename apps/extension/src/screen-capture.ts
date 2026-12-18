import { I18nError } from '@manga/client-core';
import type { CaptureVisibleReply } from './messages.js';

/**
 * Dernier recours pour lire une image que le site refuse de partager (autre domaine sans CORS, protection contre le
 * lien direct) : l'image est capturée telle qu'elle s'affiche à l'écran (`chrome.tabs.captureVisibleTab`, permis par
 * le clic de l'utilisateur sur l'extension). Une image plus haute que la fenêtre est capturée par morceaux en faisant
 * défiler la page, puis la position de lecture est rétablie. Les overlays de l'extension sont masqués pendant la capture.
 */

/** Hôtes des éléments de l'extension (overlays, panneau, sélection) à masquer pendant une capture. */
const OWN_HOSTS = '[data-manga-overlay], [data-manga-batch], [data-manga-selection]';
/** Au plus autant de captures pour une image (≈ 40 écrans) : au-delà, l'image est trop haute. */
const MAX_SHOTS = 40;

/** Lignes (px CSS, depuis le haut de l'image) visibles entre `clipTop` et `clipBottom` (px de la fenêtre). */
export function visibleRows(rect: { top: number; height: number }, clipTop: number, clipBottom: number): { from: number; to: number } {
  const from = Math.max(0, clipTop - rect.top);
  const to = Math.min(rect.height, clipBottom - rect.top);
  return { from, to: Math.max(from, to) };
}

/** Conteneur qui fait défiler l'image : le plus proche ancêtre défilant, sinon la page. */
function scrollerOf(el: Element): Element {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const settle = async (): Promise<void> => {
  await nextFrame();
  await nextFrame();
};

async function requestShot(): Promise<ImageBitmap> {
  const reply = (await chrome.runtime.sendMessage({ type: 'capture-visible' })) as CaptureVisibleReply | undefined;
  if (!reply?.ok) throw new I18nError('err.imageForbidden');
  const blob = await (await fetch(reply.dataUrl)).blob();
  return createImageBitmap(blob);
}

function hideOwnElements(): () => void {
  const hidden = Array.from(document.querySelectorAll<HTMLElement>(OWN_HOSTS)).map((el) => {
    const before = el.style.visibility;
    el.style.visibility = 'hidden';
    return () => (el.style.visibility = before);
  });
  return () => hidden.forEach((restore) => restore());
}

async function capture(img: HTMLImageElement): Promise<HTMLCanvasElement> {
  const scroller = scrollerOf(img);
  const startTop = scroller.scrollTop;
  const startLeft = scroller.scrollLeft;
  const restoreOwn = hideOwnElements();
  try {
    const height = img.getBoundingClientRect().height;
    if (height < 1) throw new I18nError('err.imageForbidden');
    let out: HTMLCanvasElement | undefined;
    let ctx: CanvasRenderingContext2D | null = null;
    let scale = 1;
    let covered = 0;
    const isPage = scroller === document.scrollingElement || scroller === document.documentElement;
    const clip = (): { top: number; bottom: number } => {
      if (isPage) return { top: 0, bottom: window.innerHeight };
      const c = scroller.getBoundingClientRect();
      return { top: Math.max(0, c.top), bottom: Math.min(window.innerHeight, c.bottom) };
    };
    for (let shot = 0; shot < MAX_SHOTS && covered < height - 0.5; shot++) {
      // Amène la première ligne pas encore capturée en haut de la zone visible, sauf si tout le reste de l'image y est déjà.
      const r0 = img.getBoundingClientRect();
      const c0 = clip();
      const rows0 = visibleRows(r0, c0.top, c0.bottom);
      if (!(rows0.from <= covered && rows0.to >= height - 0.5)) {
        scroller.scrollTop += r0.top + covered - c0.top;
        await settle();
      } else {
        await nextFrame();
      }
      const r = img.getBoundingClientRect();
      const c = clip();
      const rows = visibleRows(r, c.top, c.bottom);
      if (rows.to <= covered + 0.5) break; // la page ne défile plus : bas de page atteint
      const bitmap = await requestShot();
      if (!out) {
        scale = bitmap.width / window.innerWidth;
        out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(r.width * scale));
        out.height = Math.max(1, Math.round(height * scale));
        ctx = out.getContext('2d');
        if (!ctx) throw new I18nError('err.canvas');
      }
      const left = Math.max(0, r.left);
      const right = Math.min(window.innerWidth, r.right);
      const from = Math.max(rows.from, covered);
      if (right > left && rows.to > from) {
        ctx!.drawImage(
          bitmap,
          left * scale,
          (r.top + from) * scale,
          (right - left) * scale,
          (rows.to - from) * scale,
          (left - r.left) * scale,
          from * scale,
          (right - left) * scale,
          (rows.to - from) * scale,
        );
      }
      bitmap.close();
      covered = rows.to;
    }
    if (!out || covered < height - 1) throw new I18nError('err.imageForbidden');
    return out;
  } finally {
    restoreOwn();
    scroller.scrollTop = startTop;
    scroller.scrollLeft = startLeft;
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Capture d'écran de l'image (une à la fois : chaque capture fait défiler la page). */
export function captureFromScreen(img: HTMLImageElement): Promise<HTMLCanvasElement> {
  const run = queue.then(() => capture(img));
  queue = run.catch(() => undefined);
  return run;
}
