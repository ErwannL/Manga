import type { Store } from './types.js';
/** Implémentation Postgres : toutes les requêtes sont paramétrées ($1, $2…). */
export declare function createPostgresStore(connectionString: string): Store;
