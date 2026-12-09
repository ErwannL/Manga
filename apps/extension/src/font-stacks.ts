/**
 * Familles à nom propre pour les polices BD embarquées (voir `fonts.ts`) : elles ne peuvent jamais
 * entrer en conflit avec les polices de la page.
 */
export const COMIC_FAMILY = 'Overlay Comic Neue';
export const DISPLAY_FAMILY = 'Overlay Bangers';

/** Pile CSS complète : police embarquée, puis repli système proche (si le chargement échouait). */
export const FONT_STACKS = {
  comic: `"${COMIC_FAMILY}", "Comic Neue", "Comic Sans MS", "Chalkboard SE", "Segoe UI", system-ui, sans-serif`,
  display: `"${DISPLAY_FAMILY}", Bangers, Impact, "Arial Black", sans-serif`,
} as const;
