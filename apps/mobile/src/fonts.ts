import bangers from '../../extension/assets/fonts/bangers-400.woff2?url';
import comicBold from '../../extension/assets/fonts/comic-neue-700.woff2?url';
import comicBoldItalic from '../../extension/assets/fonts/comic-neue-700-italic.woff2?url';
import { COMIC_FAMILY, DISPLAY_FAMILY } from '../../extension/src/font-stacks.js';

let loading: Promise<void> | undefined;

/** Charge (une fois) les polices BD libres (OFL) embarquées dans le build, pour que le lettrage soit identique à l'extension. Ne rejette jamais. */
export function ensureFonts(): Promise<void> {
  loading ??= (async () => {
    const faces = [
      new FontFace(COMIC_FAMILY, `url(${comicBold})`, { weight: '700', style: 'normal' }),
      new FontFace(COMIC_FAMILY, `url(${comicBoldItalic})`, { weight: '700', style: 'italic' }),
      new FontFace(DISPLAY_FAMILY, `url(${bangers})`, { weight: '400', style: 'normal' }),
    ];
    const results = await Promise.allSettled(faces.map((f) => f.load()));
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') document.fonts.add(faces[i]!);
    });
  })();
  return loading;
}
