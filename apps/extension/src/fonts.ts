import bangers from '../assets/fonts/bangers-400.woff2';
import comicBold from '../assets/fonts/comic-neue-700.woff2';
import comicBoldItalic from '../assets/fonts/comic-neue-700-italic.woff2';
import { COMIC_FAMILY, DISPLAY_FAMILY } from '@manga/client-core';

/** `fontStackFor` vit dans `font-stacks.ts` (module pur, testable sans les woff2) et est réexportée ici. */
export { fontStackFor } from '@manga/client-core';

/**
 * Polices BD libres (SIL OFL 1.1, voir assets/fonts/OFL-*.txt) embarquées dans le content script :
 * ni requête réseau ni Google Fonts, et la CSP de la page ne s'applique pas (chargement depuis un tampon).
 */
let loading: Promise<void> | undefined;

/** Charge (une seule fois) les trois fontes dans `document.fonts`. Ne rejette jamais : en cas d'échec, les replis s'appliquent. */
export function ensureFonts(): Promise<void> {
  loading ??= (async () => {
    const faces = [
      new FontFace(COMIC_FAMILY, comicBold, { weight: '700', style: 'normal' }),
      new FontFace(COMIC_FAMILY, comicBoldItalic, { weight: '700', style: 'italic' }),
      new FontFace(DISPLAY_FAMILY, bangers, { weight: '400', style: 'normal' }),
    ];
    const results = await Promise.allSettled(faces.map((f) => f.load()));
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') document.fonts.add(faces[i]!);
    });
  })();
  return loading;
}
