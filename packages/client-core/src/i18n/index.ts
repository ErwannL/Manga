import { PRODUCT_NAME, createTranslator, isApiErrorCode, resolveLocale } from '@manga/shared';
import type { Locale, MessageParams, Translator } from '@manga/shared';
import { ApiError } from '../api-client.js';
import { en } from './en.js';
import { fr } from './fr.js';
import type { MessageKey } from './fr.js';

export type { MessageKey } from './fr.js';
export { en } from './en.js';
export { fr } from './fr.js';

/** Traducteur de l'extension et de la PWA mobile : `t('clé', { param })`, `tn('clé', n)` pour les pluriels. */
export type AppTranslator = Translator<MessageKey>;

export const DICTIONARIES: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = { fr, en };

export const appTranslator = (locale: Locale): AppTranslator => createTranslator<MessageKey>(DICTIONARIES, locale);

/** Traducteur français : valeur par défaut des fonctions pures (comportement historique, tests existants). */
export const frTranslator: AppTranslator = appTranslator('fr');

/**
 * Traducteur pour un réglage « Langue de l'interface » (`auto`, `fr`, `en`) : `auto` suit les langues du navigateur
 * (`navigator.languages`, ou `navigator.language`), repli sur le français.
 */
export function translatorFor(pref: unknown, navigatorLanguages?: string | readonly string[]): AppTranslator {
  const nav = navigatorLanguages ?? (typeof navigator === 'undefined' ? undefined : navigator.languages?.length ? navigator.languages : navigator.language);
  return appTranslator(resolveLocale(pref, nav));
}

/**
 * Erreur dont le message s'affiche dans la langue de l'interface : `message` est la version française (compatible avec
 * les tests et les journaux) ; l'interface appelle `errorText` pour obtenir la version traduite.
 */
export class I18nError extends Error {
  constructor(
    readonly key: MessageKey,
    readonly params?: MessageParams,
  ) {
    super(frTranslator.t(key, params));
    this.name = 'I18nError';
  }
}

/** Message d'erreur affichable : erreurs i18n et erreurs réseau/format de l'API traduites ; message serveur conservé tel quel. */
export function errorText(e: unknown, tr: AppTranslator = frTranslator): string {
  if (e instanceof I18nError) return tr.t(e.key, e.params);
  if (e instanceof ApiError) {
    if (e.code === 'NETWORK') return tr.t('err.network');
    if (e.code === 'BAD_RESPONSE') return tr.t('err.badResponse');
    // Code connu de l'API : message dans la langue de l'interface ; code inconnu : message du serveur (français).
    if (isApiErrorCode(e.code)) return tr.t(`apiErr.${e.code}`);
    return e.message;
  }
  if (e instanceof Error) return e.message;
  return tr.t('err.unexpected');
}

/**
 * Applique les traductions à un document : `data-i18n="clé"` remplace le texte de l'élément ;
 * `data-i18n-attr="aria-label:clé;title:clé"` renseigne des attributs. Le nom du produit est le paramètre `{brand}`.
 * Met aussi à jour `<html lang>`.
 */
export function applyI18n(root: Document | HTMLElement, tr: AppTranslator): void {
  const doc = root instanceof Document ? root : root.ownerDocument;
  doc.documentElement.lang = tr.locale;
  const params = { brand: PRODUCT_NAME };
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = el.dataset['i18n'] as MessageKey | undefined;
    if (key) el.textContent = tr.t(key, params);
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-attr]')) {
    for (const pair of (el.dataset['i18nAttr'] ?? '').split(';')) {
      const [attr, key] = pair.split(':').map((s) => s.trim());
      if (attr && key) el.setAttribute(attr, tr.t(key as MessageKey, params));
    }
  }
}
