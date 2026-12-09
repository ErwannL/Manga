import { IMAGE_MIME_TYPES, MAX_IMAGE_BASE64_LENGTH, targetLanguageInfo } from '@manga/shared';
import type { ImageMimeType, QuotaStatus } from '@manga/shared';
import { ApiError } from '../../extension/src/api-client.js';

/** Mention affichée avant tout envoi. */
export const RIGHTS_NOTICE = 'uniquement des images que vous avez le droit de traiter';

/** Taille maximale du fichier choisi, avant décodage (au-delà, le téléphone risque de manquer de mémoire). */
export const MAX_PICKED_BYTES = 30 * 1024 * 1024;

export const isApiMime = (t: string): t is ImageMimeType => (IMAGE_MIME_TYPES as readonly string[]).includes(t);

export type PickCheck = { ok: true; needsConversion: boolean } | { ok: false; message: string };

/** Contrôle d'un fichier choisi : image uniquement ; PNG/JPEG/WebP partent tels quels, les autres (HEIC…) sont convertis. */
export function checkPickedFile(file: { type: string; size: number }): PickCheck {
  if (!file.type.startsWith('image/')) return { ok: false, message: "Ce fichier n'est pas une image." };
  if (file.size === 0) return { ok: false, message: 'Ce fichier est vide.' };
  if (file.size > MAX_PICKED_BYTES) return { ok: false, message: 'Image trop volumineuse (30 Mo maximum).' };
  return { ok: true, needsConversion: !isApiMime(file.type) };
}

/** L'image encodée tient-elle dans la limite de l'API (8 Mo décodés) ? */
export const fitsApiLimit = (base64: string): boolean => base64.length <= MAX_IMAGE_BASE64_LENGTH;

/** Message français pour une erreur d'API ou réseau ; `unauthorized` indique qu'il faut se reconnecter. */
export function describeError(e: unknown): { message: string; unauthorized: boolean } {
  if (e instanceof ApiError) {
    if (e.status === 401) return { message: 'Session expirée : reconnectez-vous.', unauthorized: true };
    if (e.code === 'NETWORK') return { message: "Impossible de joindre l'API. Vérifiez votre connexion.", unauthorized: false };
    return { message: e.message, unauthorized: false };
  }
  return { message: 'Erreur inattendue.', unauthorized: false };
}

/** Libellé de la langue cible (« Français »), ou le code brut si inconnu. */
export function languageLabel(code: string): string {
  return targetLanguageInfo(code)?.labelFr ?? code;
}

/** Résumé du quota restant, lu sur la réponse de l'API (le serveur reste seul juge). */
export function quotaSummary(q: QuotaStatus): string {
  const pages = `${q.pagesRemaining} page${q.pagesRemaining > 1 ? 's' : ''} restante${q.pagesRemaining > 1 ? 's' : ''}`;
  return q.credits > 0 ? `${pages} + ${q.credits} crédit${q.credits > 1 ? 's' : ''}` : pages;
}
