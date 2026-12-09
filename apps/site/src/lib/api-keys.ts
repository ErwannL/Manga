import type { ApiKeyInfo } from './account';

const DATE_FORMAT = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' });

/** Date lisible (UTC, pour un rendu stable) ou texte de repli si absente / invalide. */
export function formatKeyDate(iso: string | null, fallback = 'Jamais utilisée'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? fallback : DATE_FORMAT.format(d);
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

export function buildKeyRows(keys: readonly ApiKeyInfo[]): ApiKeyRow[] {
  return keys.map((k) => ({
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    createdAt: formatKeyDate(k.createdAt, 'Date inconnue'),
    lastUsedAt: formatKeyDate(k.lastUsedAt),
    revokeLabel: `Révoquer la clé ${k.name}`,
  }));
}

export const revokeConfirmMessage = (name: string): string =>
  `Révoquer la clé « ${name} » ? Les applications qui l’utilisent cesseront de fonctionner. Cette action est définitive.`;
