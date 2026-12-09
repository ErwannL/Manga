// « Rejouer l'encre » : relance l'animation CSS de la bulle. Seul JS de la page d'accueil (aucune dépendance).
export function initHero(): void {
  const btn = document.getElementById('replay-ink');
  const layers = document.querySelectorAll<HTMLElement>('.ba .apres, .ba .avant');
  if (!btn || layers.length === 0) return;
  btn.addEventListener('click', () => {
    layers.forEach((el) => {
      el.style.animation = 'none';
    });
    void document.body.offsetWidth; // force le recalcul de style avant de relancer
    layers.forEach((el) => {
      el.style.animation = '';
    });
  });
}
