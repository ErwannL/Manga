import type { ApiKeyInfo } from './account';
import { siteTranslator } from '../i18n';
import type { Lang } from '../i18n';

const DATE_FORMATS: Record<Lang, Intl.DateTimeFormat> = {
  fr: new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }),
};

/** Date lisible (UTC, pour un rendu stable) ou texte de repli si absente / invalide. */
export function formatKeyDate(iso: string | null, fallback = siteTranslator('fr').t('account.keys.neverUsed'), lang: Lang = 'fr'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? fallback : DATE_FORMATS[lang].format(d);
}

export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string;
  /** Libellé accessible du bouton de révocation. */
  revokeLabel: string;
}

export function buildKeyRows(keys: readonly ApiKeyInfo[], lang: Lang = 'fr'): ApiKeyRow[] {
  const t = siteTranslator(lang);
  return keys.map((k) => ({
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    createdAt: formatKeyDate(k.createdAt, t.t('account.keys.unknownDate'), lang),
    lastUsedAt: formatKeyDate(k.lastUsedAt, t.t('account.keys.neverUsed'), lang),
    revokeLabel: t.t('account.keys.revokeLabel', { name: k.name }),
  }));
}

export const revokeConfirmMessage = (name: string, lang: Lang = 'fr'): string => siteTranslator(lang).t('account.keys.revokeConfirm', { name });
