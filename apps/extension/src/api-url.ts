/** Remplacé au build par esbuild (`MANGA_API_URL`, voir build.mjs) ; non défini sous vitest. */
declare const __DEFAULT_API_URL__: string | undefined;

export const DEFAULT_API_URL: string = typeof __DEFAULT_API_URL__ === 'string' ? __DEFAULT_API_URL__ : 'http://localhost:3000';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Normalise l'URL d'API saisie : http(s) uniquement, https obligatoire hors localhost,
 * sans chemin, requête ni fragment. Lève une Error lisible sinon.
 */
export function normalizeApiUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("URL d'API invalide");
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error("URL d'API invalide (http ou https attendu)");
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error('https est obligatoire hors localhost');
  }
  if (url.username !== '' || url.password !== '') throw new Error("L'URL ne doit pas contenir d'identifiants");
  return url.origin;
}

/** Motif de match (host permission) couvrant l'API : tous les ports d'un hôte local, sinon l'origine exacte. */
export function hostPermissionPattern(apiUrl: string): string {
  const url = new URL(apiUrl);
  return LOCAL_HOSTS.has(url.hostname) ? `${url.protocol}//${url.hostname}/*` : `${url.origin}/*`;
}
