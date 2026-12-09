import { normalizeApiUrl } from '../../extension/src/api-url.js';

/** Remplacé au build par Vite (`VITE_API_URL`, voir `.env.example`) ; localhost par défaut en développement. */
const raw: string = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

/** URL de l'API normalisée (https obligatoire hors localhost). Lève une Error lisible si invalide. */
export function resolveApiUrl(value: string = raw): string {
  return normalizeApiUrl(value);
}
