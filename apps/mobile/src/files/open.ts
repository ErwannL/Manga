import { I18nError } from '@manga/client-core';
import { naturalCompare } from './entries.js';
import { detectFormat } from './format.js';
import type { FileFormat } from './format.js';
import { DEFAULT_FILE_LIMITS } from './limits.js';
import type { FileLimits } from './limits.js';
import { openPdf } from './pdf.js';
import type { PdfPages } from './pdf.js';
import { readZipPages } from './zip.js';

export interface OpenedDocument {
  kind: 'archive' | 'pdf' | 'images';
  /** Nom affiché (fichier d'origine, ou « 3 images »). */
  name: string;
  pageCount: number;
  /** Nom d'une page (index à partir de 0). */
  pageName(index: number): string;
  /** Page (index à partir de 0) sous forme de fichier image, prête pour le même parcours que l'envoi d'une image. */
  getPage(index: number): Promise<File>;
  /** Les miniatures sont gratuites (images existantes) sauf pour un PDF, dont les pages sont rendues à la demande. */
  hasThumbnails: boolean;
  destroy(): void;
}

export interface OpenDeps {
  openPdf?: (file: Blob, limits: FileLimits) => Promise<PdfPages>;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const stem = (name: string): string => name.replace(/\.[^.]*$/, '') || 'page';

async function formatOf(file: File): Promise<FileFormat> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return detectFormat(head, file.name, file.type);
}

/**
 * Ouvre ce que l'utilisateur a choisi ou déposé : un CBZ/ZIP, un PDF, ou une ou plusieurs images. Lecture locale
 * uniquement ; les erreurs sont des `I18nError` (clés `files.err.*`) à afficher telles quelles.
 */
export async function openFiles(files: readonly File[], limits: FileLimits = DEFAULT_FILE_LIMITS, deps: OpenDeps = {}): Promise<OpenedDocument> {
  if (files.length === 0) throw new I18nError('files.err.unsupported');
  const formats = await Promise.all(files.map(formatOf));
  if (formats.includes('rar')) throw new I18nError('files.err.rar');
  if (files.reduce((n, f) => n + f.size, 0) > limits.maxFileBytes) throw new I18nError('files.err.tooBig');
  if (files.some((f) => f.size === 0)) throw new I18nError('files.err.empty');

  const [first] = files;
  if (files.length === 1 && first) {
    const format = formats[0];
    if (format === 'zip') return archiveDocument(first, limits);
    if (format === 'pdf') return pdfDocument(first, limits, deps);
  }
  if (!formats.every((f) => f === 'image')) {
    throw new I18nError(files.length > 1 ? 'files.err.mixed' : 'files.err.unsupported');
  }
  if (files.length > limits.maxPages) throw new I18nError('files.err.tooManyPages');
  const sorted = [...files].sort((a, b) => naturalCompare(a.name, b.name));
  return {
    kind: 'images',
    name: sorted.length === 1 && sorted[0] ? sorted[0].name : '',
    pageCount: sorted.length,
    pageName: (i) => sorted[i]?.name ?? '',
    getPage: (i) => Promise.resolve(sorted[i] as File),
    hasThumbnails: true,
    destroy: () => undefined,
  };
}

async function archiveDocument(file: File, limits: FileLimits): Promise<OpenedDocument> {
  const pages = await readZipPages(file, limits);
  return {
    kind: 'archive',
    name: file.name,
    pageCount: pages.length,
    pageName: (i) => pages[i]?.name ?? '',
    getPage: (i) => {
      const page = pages[i];
      if (!page) return Promise.reject(new I18nError('files.err.corrupt'));
      return Promise.resolve(new File([page.blob], baseName(page.name), { type: page.blob.type }));
    },
    hasThumbnails: true,
    destroy: () => undefined,
  };
}

/** Pages de PDF gardées après rendu (les plus récentes) : évite de re-rendre en allers-retours sans tout garder. */
const PDF_CACHE_SIZE = 8;

async function pdfDocument(file: File, limits: FileLimits, deps: OpenDeps): Promise<OpenedDocument> {
  const pdf = await (deps.openPdf ?? openPdf)(file, limits);
  const cache = new Map<number, File>();
  const name = stem(file.name);
  return {
    kind: 'pdf',
    name: file.name,
    pageCount: pdf.pageCount,
    pageName: (i) => `${name} p.${i + 1}`,
    async getPage(i) {
      const hit = cache.get(i);
      if (hit) {
        cache.delete(i);
        cache.set(i, hit);
        return hit;
      }
      const blob = await pdf.renderPage(i + 1);
      const page = new File([blob], `${name}-${String(i + 1).padStart(3, '0')}.jpg`, { type: blob.type || 'image/jpeg' });
      cache.set(i, page);
      if (cache.size > PDF_CACHE_SIZE) cache.delete(cache.keys().next().value as number);
      return page;
    },
    hasThumbnails: false,
    destroy: () => void pdf.destroy().catch(() => undefined),
  };
}
