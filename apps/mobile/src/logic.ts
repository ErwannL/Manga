import { IMAGE_MIME_TYPES, MAX_IMAGE_BASE64_LENGTH, targetLanguageInfo, targetLanguageName } from '@manga/shared';
import type { ImageMimeType, QuotaStatus } from '@manga/shared';
import { ApiError, errorText, fr, frTranslator } from '@manga/client-core';
import type { AppTranslator, MessageKey } from '@manga/client-core';

/** Mention affichée avant tout envoi (version française ; l'interface lit `mobile.rights` dans la langue choisie). */
export const RIGHTS_NOTICE = fr['mobile.rights'];

/** Taille maximale du fichier choisi, avant décodage (au-delà, le téléphone risque de manquer de mémoire). */
export const MAX_PICKED_BYTES = 30 * 1024 * 1024;

export const isApiMime = (t: string): t is ImageMimeType => (IMAGE_MIME_TYPES as readonly string[]).includes(t);

export type PickCheck = { ok: true; needsConversion: boolean } | { ok: false; message: string; key: MessageKey };

/** Contrôle d'un fichier choisi : image uniquement ; PNG/JPEG/WebP partent tels quels, les autres (HEIC…) sont convertis. */
export function checkPickedFile(file: { type: string; size: number }, tr: AppTranslator = frTranslator): PickCheck {
  const refuse = (key: MessageKey): PickCheck => ({ ok: false, key, message: tr.t(key) });
  if (!file.type.startsWith('image/')) return refuse('mobile.file.notImage');
  if (file.size === 0) return refuse('mobile.file.empty');
  if (file.size > MAX_PICKED_BYTES) return refuse('mobile.file.tooBig');
  return { ok: true, needsConversion: !isApiMime(file.type) };
}

/** L'image encodée tient-elle dans la limite de l'API (8 Mo décodés) ? */
export const fitsApiLimit = (base64: string): boolean => base64.length <= MAX_IMAGE_BASE64_LENGTH;

/** Message pour une erreur d'API ou réseau, dans la langue de l'interface ; `unauthorized` indique qu'il faut se reconnecter. */
export function describeError(e: unknown, tr: AppTranslator = frTranslator): { message: string; unauthorized: boolean } {
  if (e instanceof ApiError) {
    if (e.status === 401) return { message: tr.t('mobile.sessionExpired'), unauthorized: true };
    if (e.code === 'NETWORK') return { message: tr.t('mobile.networkError'), unauthorized: false };
    return { message: errorText(e, tr), unauthorized: false };
  }
  return { message: tr.t('mobile.unexpected'), unauthorized: false };
}

/** Libellé de la langue cible (« Français », « French »), ou le code brut si inconnu. */
export function languageLabel(code: string, tr: AppTranslator = frTranslator): string {
  const info = targetLanguageInfo(code);
  return info ? targetLanguageName(info, tr.locale) : code;
}

/** Résumé du quota restant, lu sur la réponse de l'API (le serveur reste seul juge). */
export function quotaSummary(q: QuotaStatus, tr: AppTranslator = frTranslator): string {
  const pages = tr.tn('mobile.quota.pages', q.pagesRemaining);
  return q.credits > 0 ? tr.t('mobile.quota.withCredits', { pages, credits: tr.tn('mobile.quota.credits', q.credits) }) : pages;
}
