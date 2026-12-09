import { describe, expect, it } from 'vitest';
import { I18nError } from '@manga/client-core';
import { imageMimeForName, isReadableImageEntry, naturalCompare, selectImageEntries } from '../src/files/entries.js';
import { detectFormat } from '../src/files/format.js';
import { DEFAULT_FILE_LIMITS } from '../src/files/limits.js';
import type { FileLimits } from '../src/files/limits.js';
import { openFiles } from '../src/files/open.js';
import { openPdf } from '../src/files/pdf.js';
import type { PdfPages, PdfjsLoader } from '../src/files/pdf.js';
import { readZipPages } from '../src/files/zip.js';
import { PNG_1PX, fileOf, makeZip, tinyPdf } from './files-fixtures.js';

const rejects = async (p: Promise<unknown>, key: string): Promise<void> => {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(I18nError);
  expect((err as I18nError).key).toBe(key);
};

describe('entrées d’archive', () => {
  it('ne retient que les images lisibles et ignore dossiers, __MACOSX, fichiers cachés et chemins douteux', () => {
    const names = [
      'ch1/', 'ch1/01.png', 'ch1/02.JPG', 'ch1/notes.txt', 'ch1/.hidden.png', '.git/x.png', '__MACOSX/ch1/._01.png',
      '../evil.png', 'a/../evil.png', '/abs/page.png', 'C:/page.png', 'ch1\\win.webp', 'Thumbs.db', 'ComicInfo.xml', 'noext',
    ];
    expect(names.filter(isReadableImageEntry)).toEqual(['ch1/01.png', 'ch1/02.JPG', 'ch1\\win.webp']);
  });

  it('trie dans l’ordre naturel, sans tenir compte de la casse', () => {
    const sorted = selectImageEntries(['p10.png', 'p2.png', 'P1.png', 'p1a.png', 'ch2/p1.png', 'ch10/p1.png']);
    expect(sorted).toEqual(['ch2/p1.png', 'ch10/p1.png', 'P1.png', 'p1a.png', 'p2.png', 'p10.png']);
    expect(naturalCompare('a2', 'a10')).toBeLessThan(0);
  });

  it('associe un type MIME à l’extension', () => {
    expect(imageMimeForName('x/y.JPEG')).toBe('image/jpeg');
    expect(imageMimeForName('.png')).toBeUndefined();
    expect(imageMimeForName('a.txt')).toBeUndefined();
  });
});

describe('détection du format', () => {
  const head = (s: string): Uint8Array => new TextEncoder().encode(s);
  it('reconnaît ZIP, PDF, RAR et images par signature', () => {
    expect(detectFormat(head('%PDF-1.7'), 'x.bin')).toBe('pdf');
    expect(detectFormat(makeZip({ 'a.png': PNG_1PX }).slice(0, 16), 'x.dat')).toBe('zip');
    expect(detectFormat(Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0, 0]), 'x.cbz')).toBe('rar');
    expect(detectFormat(PNG_1PX.slice(0, 16), 'x.dat')).toBe('image');
    expect(detectFormat(head('hello'), 'x.cbr')).toBe('rar');
    expect(detectFormat(head('hello'), 'x.txt')).toBe('unknown');
  });
});

describe('lecture d’un CBZ', () => {
  it('renvoie les pages triées, en ignorant ce qui n’est pas une page', async () => {
    const zip = makeZip({
      'ch/10.png': PNG_1PX, 'ch/2.png': PNG_1PX, 'ch/1.png': PNG_1PX, '__MACOSX/ch/._1.png': 'x', 'ch/.DS_Store': 'x', 'ComicInfo.xml': '<a/>', '../x.png': PNG_1PX,
    });
    const pages = await readZipPages(new Blob([zip]));
    expect(pages.map((p) => p.name)).toEqual(['ch/1.png', 'ch/2.png', 'ch/10.png']);
    expect(pages[0]?.blob.type).toBe('image/png');
    expect(new Uint8Array(await pages[0]!.blob.arrayBuffer())).toEqual(PNG_1PX);
  });

  it('lit aussi les entrées non compressées (stockées)', async () => {
    const pages = await readZipPages(new Blob([makeZip({ 'a.png': PNG_1PX, 'b.png': PNG_1PX }, 0)]));
    expect(pages).toHaveLength(2);
  });

  it('refuse une archive sans image', async () => {
    await rejects(readZipPages(new Blob([makeZip({ 'a.txt': 'x' })])), 'files.err.noImages');
  });

  it('refuse un fichier qui n’est pas un ZIP valide', async () => {
    const bad = new Uint8Array(40).map((_, i) => (i < 4 ? [0x50, 0x4b, 0x03, 0x04][i]! : i));
    await expect(readZipPages(new Blob([bad]))).rejects.toBeInstanceOf(I18nError);
  });

  it('refuse trop de pages', async () => {
    const limits: FileLimits = { ...DEFAULT_FILE_LIMITS, maxPages: 2 };
    const zip = makeZip({ '1.png': PNG_1PX, '2.png': PNG_1PX, '3.png': PNG_1PX });
    await rejects(readZipPages(new Blob([zip]), limits), 'files.err.tooManyPages');
  });

  it('refuse un fichier plus gros que la limite', async () => {
    const limits: FileLimits = { ...DEFAULT_FILE_LIMITS, maxFileBytes: 10 };
    await rejects(readZipPages(new Blob([makeZip({ 'a.png': PNG_1PX })]), limits), 'files.err.tooBig');
  });

  it('rejette une bombe ZIP (total décompressé) sans tout décompresser', async () => {
    // 6 images de 2 Mo de zéros : quelques Ko compressés, 12 Mo décompressés pour un plafond de 5 Mo.
    const zero = new Uint8Array(2 * 1024 * 1024);
    const entries = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`p${i}.png`, zero]));
    const zip = makeZip(entries);
    expect(zip.length).toBeLessThan(100 * 1024);
    const limits: FileLimits = { ...DEFAULT_FILE_LIMITS, maxUncompressedBytes: 5 * 1024 * 1024 };
    await rejects(readZipPages(new Blob([zip]), limits), 'files.err.bomb');
  });

  it('rejette une image unique démesurée', async () => {
    const zip = makeZip({ 'big.png': new Uint8Array(3 * 1024 * 1024) });
    const limits: FileLimits = { ...DEFAULT_FILE_LIMITS, maxEntryBytes: 1024 * 1024 };
    await rejects(readZipPages(new Blob([zip]), limits), 'files.err.bomb');
  });

  it('ne décompresse pas les entrées ignorées (une grosse entrée non image ne compte pas)', async () => {
    const zip = makeZip({ 'a.png': PNG_1PX, 'junk.bin': new Uint8Array(8 * 1024 * 1024) });
    const limits: FileLimits = { ...DEFAULT_FILE_LIMITS, maxUncompressedBytes: 1024 * 1024 };
    expect(await readZipPages(new Blob([zip]), limits)).toHaveLength(1);
  });
});

describe('ouverture de fichiers', () => {
  it('CBR/RAR : message « convertissez en CBZ »', async () => {
    const rar = Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0, 0, 0, 0]);
    await rejects(openFiles([fileOf(rar, 'tome.cbr')]), 'files.err.rar');
    await rejects(openFiles([fileOf('x', 'tome.cbr')]), 'files.err.rar');
  });

  it('format inconnu, fichier vide, mélange', async () => {
    await rejects(openFiles([fileOf('texte', 'a.txt')]), 'files.err.unsupported');
    await rejects(openFiles([fileOf('', 'a.png')]), 'files.err.empty');
    await rejects(openFiles([]), 'files.err.unsupported');
    await rejects(openFiles([fileOf(PNG_1PX, 'a.png'), fileOf('texte', 'b.txt')]), 'files.err.mixed');
    await rejects(openFiles([fileOf(makeZip({ 'a.png': PNG_1PX }), 'a.cbz'), fileOf(PNG_1PX, 'b.png')]), 'files.err.mixed');
  });

  it('limite de taille et de pages pour des images multiples', async () => {
    await rejects(openFiles([fileOf(PNG_1PX, 'a.png')], { ...DEFAULT_FILE_LIMITS, maxFileBytes: 5 }), 'files.err.tooBig');
    await rejects(openFiles([fileOf(PNG_1PX, 'a.png'), fileOf(PNG_1PX, 'b.png')], { ...DEFAULT_FILE_LIMITS, maxPages: 1 }), 'files.err.tooManyPages');
  });

  it('plusieurs images : ordre naturel des noms', async () => {
    const doc = await openFiles(['p10.png', 'p2.png', 'p1.png'].map((n) => fileOf(PNG_1PX, n, 'image/png')));
    expect(doc.kind).toBe('images');
    expect(doc.pageCount).toBe(3);
    expect([0, 1, 2].map((i) => doc.pageName(i))).toEqual(['p1.png', 'p2.png', 'p10.png']);
    expect((await doc.getPage(2)).name).toBe('p10.png');
  });

  it('CBZ : pages dans l’ordre, fichiers image prêts pour l’envoi', async () => {
    const zip = makeZip({ 'b/2.png': PNG_1PX, 'b/1.png': PNG_1PX, 'b/3.png': PNG_1PX });
    const doc = await openFiles([fileOf(zip, 'tome.cbz')]);
    expect(doc.kind).toBe('archive');
    expect(doc.pageCount).toBe(3);
    const page = await doc.getPage(0);
    expect(page).toBeInstanceOf(File);
    expect(page.name).toBe('1.png');
    expect(page.type).toBe('image/png');
  });

  it('PDF : pages rendues à la demande et mises en cache', async () => {
    let renders = 0;
    const stub: PdfPages = {
      pageCount: 12,
      renderPage: () => {
        renders++;
        return Promise.resolve(new Blob([PNG_1PX], { type: 'image/jpeg' }));
      },
      destroy: () => Promise.resolve(),
    };
    const doc = await openFiles([fileOf(tinyPdf(1), 'livre.pdf')], DEFAULT_FILE_LIMITS, { openPdf: () => Promise.resolve(stub) });
    expect(doc.kind).toBe('pdf');
    expect(doc.pageCount).toBe(12);
    expect(doc.hasThumbnails).toBe(false);
    expect((await doc.getPage(0)).name).toBe('livre-001.jpg');
    await doc.getPage(0);
    expect(renders).toBe(1);
    for (let i = 1; i <= 9; i++) await doc.getPage(i); // dépasse le cache : la page 0 est évincée
    await doc.getPage(0);
    expect(renders).toBe(11);
  });
});

describe('PDF (pdf.js)', () => {
  // En Node, on utilise la version « legacy » de pdf.js ; dans le navigateur, `loadPdfjs` charge la version moderne + le worker du build.
  const loader: PdfjsLoader = () => import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as ReturnType<PdfjsLoader>;

  it('compte les pages d’un PDF minimal généré', async () => {
    const pdf = await openPdf(new Blob([tinyPdf(3)]), DEFAULT_FILE_LIMITS, loader);
    expect(pdf.pageCount).toBe(3);
    await pdf.destroy();
  });

  it('refuse un PDF corrompu, trop gros ou trop long', async () => {
    await rejects(openPdf(new Blob(['%PDF-1.4 pas un vrai pdf']), DEFAULT_FILE_LIMITS, loader), 'files.err.corrupt');
    await rejects(openPdf(new Blob([tinyPdf(3)]), { ...DEFAULT_FILE_LIMITS, maxFileBytes: 10 }, loader), 'files.err.tooBig');
    await rejects(openPdf(new Blob([tinyPdf(3)]), { ...DEFAULT_FILE_LIMITS, maxPages: 2 }, loader), 'files.err.tooManyPages');
  });
});
