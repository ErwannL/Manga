import { isUiLanguagePref } from '@manga/shared';
import type { UiLanguagePref } from '@manga/shared';

const KEY = 'manga.mobile.session';
const LANG_KEY = 'manga.mobile.uiLang';

export interface Session {
  token: string;
  email: string;
}

/**
 * Jeton Bearer et e-mail dans `sessionStorage` : effacés à la fermeture de l'onglet ou de l'app, jamais envoyés
 * ailleurs qu'à l'API. (Un stockage durable demanderait un choix explicite de l'utilisateur : hors prototype.)
 */
export function loadSession(storage: Pick<Storage, 'getItem'>): Session | undefined {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const { token, email } = parsed as Record<string, unknown>;
    return typeof token === 'string' && token !== '' && typeof email === 'string' ? { token, email } : undefined;
  } catch {
    return undefined;
  }
}

export function saveSession(storage: Pick<Storage, 'setItem'>, session: Session): void {
  storage.setItem(KEY, JSON.stringify(session));
}

export function clearSession(storage: Pick<Storage, 'removeItem'>): void {
  storage.removeItem(KEY);
}

/** Réglage « Langue de l'interface » (`auto`, `fr`, `en`) : préférence non sensible, conservée d'une visite à l'autre. */
export function loadUiLang(storage: Pick<Storage, 'getItem'>): UiLanguagePref {
  try {
    const value = storage.getItem(LANG_KEY);
    return isUiLanguagePref(value) ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveUiLang(storage: Pick<Storage, 'setItem'>, pref: UiLanguagePref): void {
  try {
    storage.setItem(LANG_KEY, pref);
  } catch {
    /* stockage indisponible (navigation privée stricte) : le choix vaut pour la visite en cours */
  }
}
