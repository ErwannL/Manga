/** Normalise l'URL de base de l'API : sans slash final ; vide = même origine. */
export function normalizeApiUrl(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/\/+$/, '');
}

/** Vrai si une URL d'API a été fournie au build (PUBLIC_API_URL). */
export const API_URL = normalizeApiUrl(import.meta.env.PUBLIC_API_URL);

export const EXTENSION_ZIP_URL = import.meta.env.PUBLIC_EXTENSION_ZIP_URL?.trim() || '/downloads/manga-extension.zip';
export const CHROME_STORE_URL = import.meta.env.PUBLIC_CHROME_STORE_URL?.trim() || '';
/** Site du studio Kalyos (portail des projets), affiché en pied de page s'il est fourni au build (PUBLIC_STUDIO_URL). */
export const STUDIO_URL = import.meta.env.PUBLIC_STUDIO_URL?.trim() || '';
export const EDGE_STORE_URL = import.meta.env.PUBLIC_EDGE_STORE_URL?.trim() || '';
