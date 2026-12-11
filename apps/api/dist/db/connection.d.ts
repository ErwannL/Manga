import type pg from 'pg';
/**
 * URL à utiliser pour les migrations : `DATABASE_URL_DIRECT` (connexion directe, sans pooler) si
 * présente, sinon `DATABASE_URL`. Neon : l'URL poolée (hôte `-pooler`, PgBouncer en mode transaction)
 * convient à l'API ; les migrations (DDL, transactions longues) se font sur l'URL directe.
 */
export declare function selectMigrationUrl(env: Record<string, string | undefined>): string | undefined;
/** Vrai si l'URL force un transport chiffré (`sslmode=require|verify-ca|verify-full`) ou vise un hôte local. */
export declare function isSslEnforced(connectionString: string): boolean;
/**
 * Options du pool `pg`. Le SSL est piloté par `sslmode` dans l'URL (pg le lit tel quel) ; le pool est
 * dimensionné pour un petit service et tolère les coupures d'inactivité d'un Postgres managé.
 */
export declare function poolOptions(connectionString: string): pg.PoolConfig;
