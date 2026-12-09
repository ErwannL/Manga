import type * as PdfjsModule from 'pdfjs-dist';
import { I18nError } from '@manga/client-core';
import { DEFAULT_FILE_LIMITS } from './limits.js';
import type { FileLimits } from './limits.js';

type Pdfjs = typeof PdfjsModule;

/** Chargeur de pdf.js : surchargeable (les tests Node utilisent la version « legacy »). */
export type PdfjsLoader = () => Promise<Pdfjs>;

/**
 * Charge pdf.js à la demande (hors du paquet initial). Le worker est un fichier du build (`?url`, même origine),
 * donc compatible avec la CSP `worker-src 'self'`.
 */
export const loadPdfjs: PdfjsLoader = async () => {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
};

export interface PdfPages {
  pageCount: number;
  /** Rend la page (1 = première) sur un canvas et renvoie une image JPEG dont le grand côté vaut `longSide` px. */
  renderPage(index: number, longSide?: number): Promise<Blob>;
  destroy(): Promise<void>;
}

/** Grand côté visé pour le rendu d'une page de PDF (proche de la limite d'envoi, 1568 px). */
export const PDF_RENDER_LONG_SIDE = 1600;

/** Ouvre un PDF (lecture locale), contrôle sa taille et son nombre de pages. */
export async function openPdf(file: Blob, limits: FileLimits = DEFAULT_FILE_LIMITS, loader: PdfjsLoader = loadPdfjs): Promise<PdfPages> {
  if (file.size > limits.maxFileBytes) throw new I18nError('files.err.tooBig');
  const pdfjs = await loader();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    void task.destroy().catch(() => undefined);
    throw new I18nError(e instanceof Error && e.name === 'PasswordException' ? 'files.err.pdfPassword' : 'files.err.corrupt');
  }
  if (doc.numPages > limits.maxPages) {
    await task.destroy();
    throw new I18nError('files.err.tooManyPages');
  }
  if (doc.numPages < 1) {
    await task.destroy();
    throw new I18nError('files.err.noImages');
  }
  const opened = doc;
  return {
    pageCount: opened.numPages,
    async renderPage(index, longSide = PDF_RENDER_LONG_SIDE) {
      try {
        const page = await opened.getPage(index);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(4, longSide / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        await page.render({ canvas, viewport, background: '#ffffff' }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
        canvas.width = canvas.height = 0; // libère la mémoire du canvas
        page.cleanup();
        if (!blob) throw new Error('canvas');
        return blob;
      } catch {
        throw new I18nError('files.err.pdfRender');
      }
    },
    destroy: () => task.destroy(),
  };
}
