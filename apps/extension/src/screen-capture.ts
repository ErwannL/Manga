import { I18nError } from '@manga/client-core';
import type { CaptureVisibleReply } from './messages.js';
import { exclusiveScroll, scrollerOf, scrollerView } from './page-scroll.js';
import { VEIL_HOST_ATTR, VEIL_THROUGH_ATTR } from './veil.js';

/**
 * Dernier recours pour lire une image que le site refuse de partager (autre domaine sans CORS, protection contre le
 * lien direct) : l'image est capturée telle qu'elle s'affiche à l'écran (`chrome.tabs.captureVisibleTab`, permis par
 * le clic de l'utilisateur sur l'extension). Une image plus haute que la fenêtre est capturée par morceaux en faisant
 * défiler la page, puis la position de lecture est rétablie. Les overlays de l'extension sont masqués pendant la capture,
 * et les barres fixes du site (en-tête, barre de navigation en bas) sont évitées : les lignes qu'elles cachent sont lues
 * sur une autre capture.
 */

/** Hôtes des éléments de l'extension (overlays, panneau, sélection) à masquer pendant une capture. */
const OWN_HOSTS = '[data-manga-overlay], [data-manga-batch], [data-manga-selection]';
/** Bandeau de lecture : il n'est retiré de l'écran que le temps de chaque capture, pour ne pas dévoiler la page. */
const VEIL = `[${VEIL_HOST_ATTR}]`;
/** Au plus autant de captures pour une image (≈ 40 écrans) : au-delà, l'image est trop haute. */
const MAX_SHOTS = 40;
/** Recherche des barres fixes : pas (px) et part maximale de la zone visible qu'elles peuvent occuper en haut et en bas. */
const BAR_SCAN_STEP_PX = 4;
const BAR_SCAN_MAX_RATIO = 0.4;

/** Lignes (px CSS, depuis le haut de l'image) visibles entre `clipTop` et `clipBottom` (px de la fenêtre). */
export function visibleRows(rect: { top: number; height: number }, clipTop: number, clipBottom: number): { from: number; to: number } {
  const from = Math.max(0, clipTop - rect.top);
  const to = Math.min(rect.height, clipBottom - rect.top);
  return { from, to: Math.max(from, to) };
}

/** Élément d'une couche fixe ou collante du site (en-tête, barre d'outils) qui passe devant l'image. */
function isFixedBar(el: Element | null, img: HTMLImageElement): boolean {
  for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    if (e === img) return false;
    const position = getComputedStyle(e).position;
    // Une couche fixe qui contient l'image (lecteur plein écran) ne la cache pas.
    if ((position === 'fixed' || position === 'sticky') && !e.contains(img)) return true;
  }
  return false;
}

/** Zone visible réduite pour exclure les barres fixes collées en haut et en bas (sondées sur 3 colonnes de l'image). */
function unobstructed(img: HTMLImageElement, clip: { top: number; bottom: number }): { top: number; bottom: number } {
  const r = img.getBoundingClientRect();
  const xs = [0.25, 0.5, 0.75]
    .map((f) => r.left + r.width * f)
    .filter((x) => x >= 0 && x < window.innerWidth);
  if (xs.length === 0) return clip;
  // Sondes sur des pixels entiers, à l'intérieur de la fenêtre (elementFromPoint arrondit : 719,5 sort d'une fenêtre de 720).
  const blocked = (y: number): boolean => {
    const py = Math.min(window.innerHeight - 1, Math.max(0, Math.round(y)));
    return xs.some((x) => isFixedBar(document.elementFromPoint(Math.floor(x), py), img));
  };
  const maxScan = (clip.bottom - clip.top) * BAR_SCAN_MAX_RATIO;
  let top = clip.top;
  while (top < clip.top + maxScan && blocked(top + 1)) top += BAR_SCAN_STEP_PX;
  let bottom = clip.bottom;
  while (bottom > clip.bottom - maxScan && blocked(bottom - 2)) bottom -= BAR_SCAN_STEP_PX;
  return { top, bottom: Math.max(top, bottom) };
}

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const settle = async (): Promise<void> => {
  await nextFrame();
  await nextFrame();
};

async function askShot(): Promise<CaptureVisibleReply | undefined> {
  return (await chrome.runtime.sendMessage({ type: 'capture-visible' })) as CaptureVisibleReply | undefined;
}

/** Écart entre deux captures imposé par le navigateur (service worker : 550 ms), attendu ici bandeau en place. */
const SHOT_INTERVAL_MS = 600;
let lastShot = 0;

async function requestShot(): Promise<ImageBitmap> {
  const veil = document.querySelector<HTMLElement>(VEIL);
  let reply: CaptureVisibleReply | undefined;
  if (veil) {
    const wait = lastShot + SHOT_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    veil.style.visibility = 'hidden';
    try {
      await settle();
      lastShot = Date.now();
      reply = await askShot();
    } finally {
      veil.style.visibility = '';
    }
  } else {
    reply = await askShot();
  }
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
  // Bandeau : les sondes des barres fixes (`elementFromPoint`) doivent voir la page à travers lui.
  const veil = document.querySelector(VEIL);
  veil?.setAttribute(VEIL_THROUGH_ATTR, '');
  return () => {
    hidden.forEach((restore) => restore());
    veil?.removeAttribute(VEIL_THROUGH_ATTR);
  };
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
    const viewport = (): { top: number; bottom: number } => scrollerView(scroller);
    /** Zone visible sans les barres fixes du site. */
    const clip = (): { top: number; bottom: number } => unobstructed(img, viewport());
    // Bloqué par une barre fixe que le défilement ne peut pas dégager (haut ou bas de page atteint) : la capture suivante
    // se fait sans défiler et lit quand même les lignes cachées de ce côté (barre comprise, au plus sa hauteur).
    let stuck: 'none' | 'top' | 'bottom' = 'none';
    let misses = 0;
    for (let shot = 0; shot < MAX_SHOTS && covered < height - 0.5; shot++) {
      if (stuck === 'none') {
        // Amène la première ligne pas encore capturée en haut de la zone visible, sauf si tout le reste y est déjà.
        const r0 = img.getBoundingClientRect();
        const c0 = clip();
        const rows0 = visibleRows(r0, c0.top, c0.bottom);
        if (!(rows0.from <= covered && rows0.to >= height - 0.5)) {
          scroller.scrollTop += r0.top + covered - c0.top;
          await settle();
        } else {
          await nextFrame();
        }
      } else {
        await nextFrame();
      }
      const r = img.getBoundingClientRect();
      const before = clip();
      const reachable = visibleRows(r, before.top, before.bottom);
      if (stuck === 'none' && (reachable.from > covered + 0.5 || reachable.to <= covered + 0.5)) {
        stuck = reachable.from > covered + 0.5 ? 'top' : 'bottom';
        continue;
      }
      const bitmap = await requestShot();
      // Une barre qui s'anime (en-tête qui se replie au défilement) : on garde la zone sûre avant ET après la capture.
      const after = clip();
      const view = viewport();
      const c = {
        top: stuck === 'top' ? view.top : Math.max(before.top, after.top),
        bottom: stuck === 'bottom' ? view.bottom : Math.min(before.bottom, after.bottom),
      };
      const rows = visibleRows(r, c.top, Math.max(c.top, c.bottom));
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
      if (rows.from <= covered + 0.5 && rows.to > covered + 0.5) {
        covered = rows.to;
        stuck = 'none';
      } else if (stuck !== 'none' || ++misses > 3) {
        break; // plus rien à lire (page qui ne défile plus, barre qui apparaît à chaque capture)
      }
      // Sinon : lignes du haut cachées au moment de la capture (barre apparue entre-temps) ; on recommence sans les sauter.
    }
    if (!out || covered < height - 1) throw new I18nError('err.imageForbidden');
    return out;
  } finally {
    restoreOwn();
    scroller.scrollTop = startTop;
    scroller.scrollLeft = startLeft;
  }
}

/** Capture d'écran de l'image (une à la fois : chaque capture fait défiler la page). */
export function captureFromScreen(img: HTMLImageElement): Promise<HTMLCanvasElement> {
  return exclusiveScroll(() => capture(img));
}
