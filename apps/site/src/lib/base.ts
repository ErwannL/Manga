/** Sous-dossier où le site est servi, sans slash final (« /lumiraw » sur games) ; vide à la racine. Réglé au build par PUBLIC_BASE_PATH. */
export const BASE_PATH = import.meta.env.BASE_URL.replace(/\/+$/, '');

/** Adresse d'une page ou d'un fichier du site, à partir de son chemin depuis la racine du site (`/tarifs/`). */
export const withBase = (path: string): string => `${BASE_PATH}${path}`;
