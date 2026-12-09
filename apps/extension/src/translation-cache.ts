import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
import type { Bubble, SeriesWarningDto } from '@manga/shared';
import { I18nError } from '@manga/client-core';

/**
 * Cache local des traductions (IndexedDB de l'extension uniquement).
 *
 * - Aucune image n'est stockée : seulement le résultat (bulles traduites + avertissements) et une empreinte SHA-256.
 * - Rien n'est envoyé au serveur ; le cache est effaçable depuis la popup (« Vider le cache »).
 * - Éviction LRU : au-delà de `maxEntries` entrées ou de `maxBytes` octets, les moins récemment utilisées sont supprimées.
 */

/**
 * Repli de la version de mémoire dans la clé : sans série choisie, ou série dont la version est injoignable et
 * jamais vue. C'est la constante de l'API (`NO_SERIES_MEMORY_VERSION`) ; son suffixe s'incrémente pour invalider
 * tous les caches (changement de pipeline, de prompt, de format). Avec une série, `buildCacheKey` reçoit la
 * version renvoyée par l'API (voir `memory-version.ts`).
 */
export const MEMORY_VERSION_FALLBACK = NO_SERIES_MEMORY_VERSION;

export const DEFAULT_MAX_ENTRIES = 500;
export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

export interface CachedTranslation {
  bubbles: Bubble[];
  warnings?: SeriesWarningDto[] | undefined;
  /** Mode éco uniquement : langue lue par l'OCR (paire de la traduction locale). */
  sourceLang?: string | undefined;
}

export interface CacheKeyParts {
  imageBytes: Uint8Array;
  targetLang: string;
  /** Compte de l'utilisateur : un autre compte sur le même navigateur ne partage pas le cache. */
  user?: string | undefined;
  seriesId?: string | undefined;
  memoryVersion?: string | undefined;
  /** Sens de lecture explicite (ordre des bulles) : fait partie de la clé ; absent ou `auto` : clé inchangée. */
  readingMode?: string | undefined;
  /** Mode éco (bulles non traduites par le serveur) : clé distincte du mode normal. */
  eco?: boolean | undefined;
}

export interface CacheKey {
  /** Clé complète (inclut la version de mémoire). */
  key: string;
  /** Clé sans la version : sert à purger les entrées périmées de la même page. */
  group: string;
}

const hex = (buf: ArrayBuffer): string => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function buildCacheKey(p: CacheKeyParts): Promise<CacheKey> {
  const [image, user] = await Promise.all([sha256Hex(p.imageBytes), sha256Hex(p.user ?? '')]);
  const mode = p.readingMode && p.readingMode !== 'auto' ? [`mode:${p.readingMode}`] : [];
  const group = await sha256Hex(['v1', image, p.targetLang, user, p.seriesId ?? '', ...mode, ...(p.eco ? ['eco'] : [])].join('\n'));
  const memoryVersion = p.memoryVersion ?? MEMORY_VERSION_FALLBACK;
  return { group, key: await sha256Hex(`${group}\n${memoryVersion}`) };
}

interface Row {
  key: string;
  group: string;
  value: CachedTranslation;
  size: number;
  lastUsed: number;
}

export interface TranslationCacheOptions {
  indexedDB?: IDBFactory;
  dbName?: string;
  maxEntries?: number;
  maxBytes?: number;
  now?: () => number;
}

const STORE = 'translations';

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new I18nError('err.idb.transaction'));
    tx.onabort = () => reject(tx.error ?? new I18nError('err.idb.aborted'));
  });

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new I18nError('err.idb.request'));
  });

export class TranslationCache {
  private db: Promise<IDBDatabase> | undefined;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private readonly idb: IDBFactory;
  private readonly dbName: string;

  constructor(opts: TranslationCacheOptions = {}) {
    this.idb = opts.indexedDB ?? indexedDB;
    this.dbName = opts.dbName ?? 'manga-translation-cache';
    this.maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    this.now = opts.now ?? Date.now;
  }

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = this.idb.open(this.dbName, 1);
      r.onupgradeneeded = () => {
        const store = r.result.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('lastUsed', 'lastUsed');
        store.createIndex('group', 'group');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new I18nError('err.idb.open'));
    });
    return this.db;
  }

  /** Renvoie la traduction en cache (et la marque comme récemment utilisée), ou undefined. */
  async get(key: string): Promise<CachedTranslation | undefined> {
    const tx = (await this.open()).transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const row = (await req(store.get(key))) as Row | undefined;
    if (row) store.put({ ...row, lastUsed: this.now() } satisfies Row);
    await done(tx);
    return row?.value;
  }

  /** Écrit une traduction, supprime les versions périmées de la même page, puis applique les plafonds (LRU). */
  async put(k: CacheKey, value: CachedTranslation): Promise<void> {
    const size = JSON.stringify(value).length;
    if (size > this.maxBytes) return;
    const tx = (await this.open()).transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const stale = (await req(store.index('group').getAllKeys(k.group))) as string[];
    for (const s of stale) if (s !== k.key) store.delete(s);
    store.put({ key: k.key, group: k.group, value, size, lastUsed: this.now() } satisfies Row);
    const rows = (await req(store.index('lastUsed').getAll())) as Row[]; // du plus ancien au plus récent
    let count = rows.length;
    let bytes = rows.reduce((n, r) => n + r.size, 0);
    for (const r of rows) {
      if (count <= this.maxEntries && bytes <= this.maxBytes) break;
      if (r.key === k.key) continue;
      store.delete(r.key);
      count--;
      bytes -= r.size;
    }
    await done(tx);
  }

  async count(): Promise<number> {
    return req((await this.open()).transaction(STORE).objectStore(STORE).count());
  }

  async clear(): Promise<void> {
    const tx = (await this.open()).transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await done(tx);
  }
}
