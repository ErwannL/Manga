/** Choix et tri des entrées d'une archive. Fonctions pures : on ne lit que des octets, on n'écrit jamais de fichier. */

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

/** Type MIME d'une image d'après l'extension du nom, ou undefined si ce n'est pas une image reconnue. */
export function imageMimeForName(name: string): string | undefined {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return undefined;
  return IMAGE_TYPES[base.slice(dot + 1).toLowerCase()];
}

/**
 * Une entrée d'archive est-elle une page à lire ? Refusées : dossiers, `__MACOSX`, fichiers et dossiers cachés
 * (nom commençant par un point), chemins absolus ou contenant `..`, et tout ce qui n'est pas une image.
 */
export function isReadableImageEntry(rawName: string): boolean {
  const name = rawName.replace(/\\/g, '/');
  if (!name || name.endsWith('/') || name.includes('\0')) return false;
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return false;
  const parts = name.split('/');
  if (parts.some((p) => p === '..' || p === '.' || p === '')) return false;
  if (parts.some((p) => p === '__MACOSX' || p.startsWith('.'))) return false;
  return imageMimeForName(name) !== undefined;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Tri naturel : `page2` avant `page10`, sans tenir compte de la casse. */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Noms retenus (images lisibles), triés dans l'ordre naturel du chemin complet. */
export function selectImageEntries(names: readonly string[]): string[] {
  return names.filter(isReadableImageEntry).sort(naturalCompare);
}
