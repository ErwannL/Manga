import { DEFAULT_TARGET_LANGUAGE, isAnthropicKeyFormat, isTargetLanguage, isUiLanguagePref, READING_MODES } from '@manga/shared';
import type { ReadingMode, TargetLanguageCode, UiLanguagePref } from '@manga/shared';
import { DEFAULT_API_URL, isLocalApiUrl, normalizeApiUrl, translatorFor } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';
import { DEFAULT_MAX_IMAGE_LONG_SIDE, sanitizeMaxLongSide } from '@manga/client-core';

export type TargetLang = TargetLanguageCode;

export interface Settings {
  apiUrl: string;
  targetLang: TargetLang;
  /** Série (mémoire de série) à appliquer aux traductions ; absente = traduction sans mémoire. */
  seriesId?: string | undefined;
  /** Côté long maximal (px) de l'image envoyée à l'API : réduit les tokens image, donc le coût. Défaut 1568. */
  maxImageLongSide: number;
  /** « Sens de lecture » : `auto` (défaut, déduit de la langue lue et des proportions), `manga` ←, `webtoon` ↓, `comics` →. */
  readingMode: ReadingMode;
  /** « Langue de l'interface » : `auto` (défaut, suit `navigator.language`), `fr` ou `en`. */
  uiLang: UiLanguagePref;
  /** « Mode éco (sur l'appareil) » : traduction locale du texte lu, si le navigateur le permet ; désactivé par défaut. */
  ecoMode: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Réglages non sensibles : chrome.storage.local.
 * Le jeton Bearer est dans chrome.storage.session (effacé à la fermeture du navigateur,
 * non exposé aux content scripts par défaut).
 */
export async function getSettings(): Promise<Settings> {
  const raw = (await chrome.storage.local.get(['apiUrl', 'targetLang', 'seriesId', 'maxImageLongSide', 'readingMode', 'uiLang', 'ecoMode'])) as {
    apiUrl?: unknown;
    targetLang?: unknown;
    seriesId?: unknown;
    maxImageLongSide?: unknown;
    readingMode?: unknown;
    uiLang?: unknown;
    ecoMode?: unknown;
  };
  let apiUrl = DEFAULT_API_URL;
  if (typeof raw.apiUrl === 'string') {
    try {
      apiUrl = normalizeApiUrl(raw.apiUrl);
    } catch {
      /* valeur corrompue : retour au défaut */
    }
  }
  const seriesId = typeof raw.seriesId === 'string' && UUID.test(raw.seriesId) ? raw.seriesId : undefined;
  const maxImageLongSide = raw.maxImageLongSide === undefined ? DEFAULT_MAX_IMAGE_LONG_SIDE : sanitizeMaxLongSide(raw.maxImageLongSide);
  const readingMode = (READING_MODES as readonly unknown[]).includes(raw.readingMode) ? (raw.readingMode as ReadingMode) : 'auto';
  const uiLang = isUiLanguagePref(raw.uiLang) ? raw.uiLang : 'auto';
  return { apiUrl, targetLang: isTargetLanguage(raw.targetLang) ? raw.targetLang : DEFAULT_TARGET_LANGUAGE, seriesId, maxImageLongSide, readingMode, uiLang, ecoMode: raw.ecoMode === true };
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const { seriesId, ...rest } = patch;
  await chrome.storage.local.set(rest);
  if ('seriesId' in patch) {
    if (seriesId) await chrome.storage.local.set({ seriesId });
    else await chrome.storage.local.remove('seriesId');
  }
}

/**
 * À la mise à jour de l'extension : un build de production (URL par défaut hors localhost) oublie une URL d'API locale
 * enregistrée dans les Paramètres, par exemple par un zip d'avant la mise en ligne de l'API (défaut `http://localhost:3000`).
 * Sans cela, la mise à jour garde cette URL et l'extension reste sur « Impossible de joindre l'API ».
 * Le jeton de session, émis par l'autre API, est effacé aussi. Un développeur peut remettre localhost ensuite.
 * Renvoie `true` si une URL locale a été oubliée.
 */
export async function forgetLocalApiUrl(defaultUrl: string = DEFAULT_API_URL): Promise<boolean> {
  if (isLocalApiUrl(defaultUrl)) return false; // build de développement : localhost est l'URL attendue
  const raw = (await chrome.storage.local.get('apiUrl')) as { apiUrl?: unknown };
  if (typeof raw.apiUrl !== 'string' || !isLocalApiUrl(raw.apiUrl)) return false;
  await chrome.storage.local.remove('apiUrl');
  await setSession(undefined);
  return true;
}

export async function getToken(): Promise<string | undefined> {
  const raw = (await chrome.storage.session.get('token')) as { token?: unknown };
  return typeof raw.token === 'string' ? raw.token : undefined;
}

export async function getEmail(): Promise<string | undefined> {
  const raw = (await chrome.storage.session.get('email')) as { email?: unknown };
  return typeof raw.email === 'string' ? raw.email : undefined;
}

export async function setSession(session: { token: string; email: string } | undefined): Promise<void> {
  if (session === undefined) await chrome.storage.session.remove(['token', 'email']);
  else await chrome.storage.session.set(session);
}

/**
 * Clé Anthropic de l'utilisateur (« apportez votre clé ») : chrome.storage.local, pour survivre au redémarrage du
 * navigateur. Lue par le service worker (traductions) et la popup (état masqué) ; jamais transmise au content script
 * ni à une page web. Envoyée à l'API uniquement avec `POST /pages/translate` (en-tête `X-Anthropic-Key`).
 */
export async function getAnthropicKey(): Promise<string | undefined> {
  const raw = (await chrome.storage.local.get('anthropicKey')) as { anthropicKey?: unknown };
  return isAnthropicKeyFormat(raw.anthropicKey) ? raw.anthropicKey.trim() : undefined;
}

/** Enregistre (clé au bon format) ou retire (`undefined`) la clé Anthropic. Renvoie `false` si la clé est mal formée. */
export async function setAnthropicKey(key: string | undefined): Promise<boolean> {
  if (key === undefined) {
    await chrome.storage.local.remove('anthropicKey');
    return true;
  }
  const value = key.trim();
  if (!isAnthropicKeyFormat(value)) return false;
  await chrome.storage.local.set({ anthropicKey: value });
  return true;
}

/** Traducteur de l'interface selon le réglage « Langue de l'interface » (lu à chaque appel : le réglage peut changer à tout moment). */
export async function getTranslator(): Promise<AppTranslator> {
  const raw = (await chrome.storage.local.get('uiLang')) as { uiLang?: unknown };
  return translatorFor(raw.uiLang);
}
