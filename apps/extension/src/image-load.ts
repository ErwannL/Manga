/**
 * Images chargées au défilement : beaucoup de sites (webtoons.com compris) affichent d'abord une image de remplacement
 * (quelques pixels étirés, ou rien), puis mettent la vraie adresse quand l'image approche de l'écran. Lire l'image trop
 * tôt donnerait une page vide ou une erreur.
 */

/** Côté (px naturels) en dessous duquel une image étirée sur une grande zone est une image de remplacement. */
const PLACEHOLDER_MAX_SIDE = 32;

/** Vrai si l'image affiche son vrai contenu (chargé, décodé, pas une image de remplacement). */
export function isImageLoaded(img: HTMLImageElement): boolean {
  if (!img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return false;
  const r = img.getBoundingClientRect();
  const stretched = r.width >= 4 * img.naturalWidth || r.height >= 4 * img.naturalHeight;
  return !(stretched && Math.min(img.naturalWidth, img.naturalHeight) <= PLACEHOLDER_MAX_SIDE);
}

/** À partir d'autant de grandes images avec la même adresse, c'est l'image d'attente du site (un chapitre ne répète pas une page). */
const SHARED_SOURCE_MIN = 3;

/** Adresses partagées par plusieurs images : images d'attente de taille normale, que `isImageLoaded` prendrait pour la page. */
export function sharedSources(images: readonly HTMLImageElement[]): string[] {
  const counts = new Map<string, number>();
  for (const img of images) {
    const src = img.currentSrc || img.src;
    if (src) counts.set(src, (counts.get(src) ?? 0) + 1);
  }
  return [...counts].filter(([, n]) => n >= SHARED_SOURCE_MIN).map(([src]) => src);
}

/** Attend que l'image soit chargée (nouvelle adresse, événement `load`), au plus `timeoutMs`. Renvoie l'état final. */
export function waitForImage(img: HTMLImageElement, timeoutMs: number): Promise<boolean> {
  if (isImageLoaded(img)) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const observer = new MutationObserver(() => check());
    const poll = window.setInterval(() => check(), 250);
    const timer = window.setTimeout(() => finish(isImageLoaded(img)), timeoutMs);
    function finish(ok: boolean): void {
      if (settled) return;
      settled = true;
      observer.disconnect();
      window.clearInterval(poll);
      window.clearTimeout(timer);
      img.removeEventListener('load', check);
      resolve(ok);
    }
    function check(): void {
      if (isImageLoaded(img)) finish(true);
    }
    img.addEventListener('load', check);
    observer.observe(img, { attributes: true, attributeFilter: ['src', 'srcset'] });
  });
}
