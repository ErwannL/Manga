import { DEFAULT_API_URL, normalizeApiUrl } from './api-url.js';

export type TargetLang = 'fr' | 'en';

export interface Settings {
  apiUrl: string;
  targetLang: TargetLang;
}

/**
 * Réglages non sensibles : chrome.storage.local.
 * Le jeton Bearer est dans chrome.storage.session (effacé à la fermeture du navigateur,
 * non exposé aux content scripts par défaut).
 */
export async function getSettings(): Promise<Settings> {
  const raw = (await chrome.storage.local.get(['apiUrl', 'targetLang'])) as { apiUrl?: unknown; targetLang?: unknown };
  let apiUrl = DEFAULT_API_URL;
  if (typeof raw.apiUrl === 'string') {
    try {
      apiUrl = normalizeApiUrl(raw.apiUrl);
    } catch {
      /* valeur corrompue : retour au défaut */
    }
  }
  return { apiUrl, targetLang: raw.targetLang === 'en' ? 'en' : 'fr' };
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(patch);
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
