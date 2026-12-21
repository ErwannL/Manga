/** Défilement de la page par l'extension : un seul à la fois (parcours du chapitre, lecture d'une image à l'écran). */

/** Conteneur qui fait défiler l'élément : le plus proche ancêtre défilant, sinon la page. */
export function scrollerOf(el: Element): Element {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p === document.body || p === document.documentElement) break;
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

export const isPageScroller = (scroller: Element): boolean =>
  scroller === document.scrollingElement || scroller === document.documentElement;

/**
 * L'élément défile-t-il avec la page elle-même ? Faux dans un conteneur défilant, fixe ou collant, ou s'il dépasse d'un
 * ancêtre qui le rogne (carrousel) : une couche posée sur la page ne le suivrait pas, ou agrandirait la page.
 */
export function followsPage(el: Element): boolean {
  if (!isPageScroller(scrollerOf(el))) return false;
  const box = el.getBoundingClientRect();
  for (let p: Element | null = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (style.position === 'fixed' || style.position === 'sticky') return false;
    if (p === el || style.overflowX === 'visible') continue;
    const r = p.getBoundingClientRect();
    if (box.left < r.left - 1 || box.right > r.right + 1 || box.bottom > r.bottom + 1) return false;
  }
  return true;
}

/** Point de la fenêtre où se trouve l'origine d'un élément `position: absolute` posé à la racine de la page. */
export function pageOrigin(): { x: number; y: number } {
  if (getComputedStyle(document.documentElement).position === 'static') return { x: -window.scrollX, y: -window.scrollY };
  const r = document.documentElement.getBoundingClientRect();
  return { x: r.left, y: r.top };
}

/** Zone visible du conteneur, en px de la fenêtre. */
export function scrollerView(scroller: Element): { top: number; bottom: number } {
  if (isPageScroller(scroller)) return { top: 0, bottom: window.innerHeight };
  const r = scroller.getBoundingClientRect();
  return { top: Math.max(0, r.top), bottom: Math.min(window.innerHeight, r.bottom) };
}

/** Va à cette position sans animation, même si le site demande un défilement doux (`scroll-behavior: smooth`). */
export function jumpTo(scroller: Element, top: number): void {
  scroller.scrollTo({ top, left: scroller.scrollLeft, behavior: 'instant' });
}

let queue: Promise<unknown> = Promise.resolve();

/** Exécute `task` quand aucun autre défilement de l'extension n'est en cours. */
export function exclusiveScroll<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}
