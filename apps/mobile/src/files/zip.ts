import { I18nError } from '@manga/client-core';
import type { MessageKey } from '@manga/client-core';
import { DEFAULT_FILE_LIMITS } from './limits.js';
import type { FileLimits } from './limits.js';
import { imageMimeForName, isReadableImageEntry, naturalCompare } from './entries.js';

export interface ArchivePage {
  /** Chemin dans l'archive (affichage et tri uniquement). */
  name: string;
  blob: Blob;
}

const CHUNK = 1024 * 1024;

/**
 * Lit un CBZ/ZIP en flux (fflate, chargé à la demande) et renvoie ses images dans l'ordre naturel des noms.
 * Les entrées qui ne sont pas des images, `__MACOSX`, les fichiers cachés et les chemins douteux sont ignorés sans
 * être décompressés. Les octets réellement produits sont comptés (pas les tailles déclarées, falsifiables) : au-delà
 * des plafonds, la lecture est interrompue. Rien n'est écrit nulle part ; les images restent des `Blob` en mémoire.
 */
export async function readZipPages(file: Blob, limits: FileLimits = DEFAULT_FILE_LIMITS): Promise<ArchivePage[]> {
  if (file.size > limits.maxFileBytes) throw new I18nError('files.err.tooBig');
  const { Unzip, UnzipInflate, UnzipPassThrough } = await import('fflate');

  const pages: ArchivePage[] = [];
  let total = 0;
  let failure: I18nError | undefined;
  const fail = (key: MessageKey): void => {
    failure ??= new I18nError(key);
  };

  const unzip = new Unzip((entry) => {
    if (failure || !isReadableImageEntry(entry.name)) return; // jamais démarrée : aucun octet décompressé
    if (pages.length >= limits.maxPages) return fail('files.err.tooManyPages');
    const type = imageMimeForName(entry.name) ?? 'application/octet-stream';
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    entry.ondata = (err, data, final) => {
      if (failure) return;
      if (err) return fail('files.err.corrupt');
      size += data.length;
      total += data.length;
      if (size > limits.maxEntryBytes || total > limits.maxUncompressedBytes) {
        entry.terminate();
        return fail('files.err.bomb');
      }
      chunks.push(new Uint8Array(data));
      if (final) pages.push({ name: entry.name.replace(/\\/g, '/'), blob: new Blob(chunks, { type }) });
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);

  try {
    for (let offset = 0; offset < file.size && !failure; offset += CHUNK) {
      const end = Math.min(offset + CHUNK, file.size);
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      unzip.push(bytes, end >= file.size);
    }
  } catch {
    fail('files.err.corrupt');
  }
  if (failure) throw failure;
  if (pages.length === 0) throw new I18nError('files.err.noImages');
  return pages.sort((a, b) => naturalCompare(a.name, b.name));
}
