import type pg from 'pg';

/** Hôtes locaux : le SSL n'y est pas exigé (développement, CI). */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Valeurs de `sslmode` qui chiffrent réellement la connexion. */
const SECURE_SSL_MODES = new Set(['require', 'verify-ca', 'verify-full']);

/**
 * URL à utiliser pour les migrations : `DATABASE_URL_DIRECT` (connexion directe, sans pooler) si
 * présente, sinon `DATABASE_URL`. Neon : l'URL poolée (hôte `-pooler`, PgBouncer en mode transaction)
 * convient à l'API ; les migrations (DDL, transactions longues) se font sur l'URL directe.
 */
export function selectMigrationUrl(env: Record<string, string | undefined>): string | undefined {
  const direct = env['DATABASE_URL_DIRECT']?.trim();
  if (direct) return direct;
  return env['DATABASE_URL']?.trim() || undefined;
}

/** Vrai si l'URL force un transport chiffré (`sslmode=require|verify-ca|verify-full`) ou vise un hôte local. */
export function isSslEnforced(connectionString: string): boolean {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return false;
  }
  if (LOCAL_HOSTS.has(url.hostname)) return true;
  const mode = url.searchParams.get('sslmode');
  return mode !== null && SECURE_SSL_MODES.has(mode);
}

/**
 * Options du pool `pg`. Le SSL est piloté par `sslmode` dans l'URL (pg le lit tel quel) ; le pool est
 * dimensionné pour un petit service et tolère les coupures d'inactivité d'un Postgres managé.
 */
export function poolOptions(connectionString: string): pg.PoolConfig {
  return {
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}
