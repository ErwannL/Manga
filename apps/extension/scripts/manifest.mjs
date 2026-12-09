// Adapte le manifest source à l'URL d'API de production (variable de build MANGA_API_URL).
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const PRODUCT_NAME_TOKEN = '__PRODUCT_NAME__';

/**
 * Remplace le jeton `__PRODUCT_NAME__` (nom commercial, source unique : `PRODUCT_NAME` de @manga/shared)
 * dans toutes les chaînes d'un objet JSON (manifest).
 * @template T
 * @param {T} value
 * @param {string} productName
 * @returns {T}
 */
export function applyProductName(value, productName) {
  return JSON.parse(JSON.stringify(value).replaceAll(PRODUCT_NAME_TOKEN, JSON.stringify(productName).slice(1, -1)));
}

/** Idem pour un fichier texte (HTML). */
export function applyProductNameText(text, productName) {
  return text.replaceAll(PRODUCT_NAME_TOKEN, productName);
}

/**
 * Valide l'URL d'API de build : https obligatoire hors localhost, sans chemin ni identifiants.
 * @param {string | undefined} raw
 * @returns {string | undefined} l'origine normalisée, ou undefined si `raw` est vide
 */
export function parseBuildApiUrl(raw) {
  const value = raw?.trim();
  if (!value) return undefined;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`MANGA_API_URL invalide : ${value}`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error('MANGA_API_URL : https est obligatoire hors localhost');
  }
  if (url.username !== '' || url.password !== '' || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error("MANGA_API_URL : l'URL doit être une origine (sans chemin ni identifiants)");
  }
  return url.origin;
}

/**
 * Sans URL de production : manifest source (développement, localhost). Avec une URL https :
 * l'API devient la seule `host_permission` (aucune demande à l'installation) ; localhost passe en
 * optionnel pour les développeurs qui changent l'URL dans la popup.
 * @param {Record<string, unknown>} base
 * @param {string | undefined} apiOrigin
 */
export function buildManifest(base, apiOrigin) {
  if (!apiOrigin) return structuredClone(base);
  const url = new URL(apiOrigin);
  if (LOCAL_HOSTS.has(url.hostname)) return structuredClone(base);
  const optional = new Set(base.optional_host_permissions ?? []);
  for (const p of base.host_permissions ?? []) optional.add(p);
  return { ...structuredClone(base), host_permissions: [`${apiOrigin}/*`], optional_host_permissions: [...optional] };
}
