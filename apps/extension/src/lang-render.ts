import { targetLanguageInfo } from '@manga/shared';
import type { RenderOptions } from '@manga/lettering';

/** Vrai pour les langues d'écriture de droite à gauche (indicateur `rtl` de la liste des langues cibles). */
export function isRtlLang(lang: string | undefined): boolean {
  return lang !== undefined && targetLanguageInfo(lang)?.rtl === true;
}

/** Options de lettrage dépendant de la langue cible : césure par écriture et direction du texte. */
export function langRenderOptions(lang: string | undefined): Pick<RenderOptions, 'lang' | 'rtl'> {
  return { ...(lang ? { lang } : {}), ...(isRtlLang(lang) ? { rtl: true } : {}) };
}
