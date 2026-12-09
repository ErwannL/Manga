/**
 * Version de la mémoire de série côté extension.
 *
 * La clé du cache de traductions dépend de la version de la mémoire (glossaire, personnages, expressions), mais elle
 * est calculée AVANT l'appel de traduction. Le suiveur résout donc la version ainsi :
 *   1. valeur récente en mémoire (< `ttlMs`, 60 s par défaut) ;
 *   2. sinon `GET /series/:id/memory-version` (un glossaire modifié invalide le cache sans attendre) ;
 *   3. si l'appel échoue (hors ligne, 5xx) : dernière version connue, persistée par série ;
 *   4. sinon `undefined` (l'appelant utilise `MEMORY_VERSION_FALLBACK`).
 * Chaque réponse de `POST /pages/translate` porte la version réellement utilisée : `observe` la mémorise.
 */

export const MEMORY_VERSION_TTL_MS = 60_000;
const MAX_REMEMBERED_SERIES = 50;

export interface MemoryVersionStorage {
  get(seriesId: string): Promise<string | undefined>;
  set(seriesId: string, version: string): Promise<void>;
}

export interface MemoryVersionTrackerOptions {
  storage: MemoryVersionStorage;
  now?: () => number;
  /** Durée de validité de la version en mémoire (défaut 60 s) ; fonction pour la relire à chaque appel. */
  ttlMs?: number | (() => Promise<number>);
}

export class MemoryVersionTracker {
  private readonly recent = new Map<string, { version: string; at: number }>();
  private readonly now: () => number;
  private readonly ttlMs: () => Promise<number>;

  constructor(private readonly opts: MemoryVersionTrackerOptions) {
    this.now = opts.now ?? Date.now;
    const ttl = opts.ttlMs ?? MEMORY_VERSION_TTL_MS;
    this.ttlMs = typeof ttl === 'function' ? ttl : () => Promise.resolve(ttl);
  }

  /** Version à utiliser pour chercher dans le cache, ou `undefined` si on n'en connaît aucune. */
  async current(seriesId: string, fetchVersion: (seriesId: string) => Promise<string>): Promise<string | undefined> {
    const hit = this.recent.get(seriesId);
    if (hit && this.now() - hit.at < (await this.ttlMs())) return hit.version;
    try {
      const version = await fetchVersion(seriesId);
      await this.observe(seriesId, version);
      return version;
    } catch {
      return (await this.opts.storage.get(seriesId).catch(() => undefined)) ?? hit?.version;
    }
  }

  /** Enregistre une version vue dans une réponse de l'API (traduction ou route légère). */
  async observe(seriesId: string, version: string): Promise<void> {
    this.recent.set(seriesId, { version, at: this.now() });
    await this.opts.storage.set(seriesId, version).catch(() => undefined);
  }
}

type StorageArea = Pick<chrome.storage.StorageArea, 'get' | 'set'>;

/** Persistance dans `chrome.storage.local` : `{ memoryVersions: { [seriesId]: version } }`, bornée en taille. */
export function chromeMemoryVersionStorage(area: StorageArea): MemoryVersionStorage {
  const read = async (): Promise<Record<string, string>> => {
    const raw = (await area.get('memoryVersions')) as { memoryVersions?: unknown };
    const map = raw.memoryVersions;
    if (typeof map !== 'object' || map === null) return {};
    return Object.fromEntries(Object.entries(map).filter((e): e is [string, string] => typeof e[1] === 'string'));
  };
  return {
    async get(seriesId) {
      return (await read())[seriesId];
    },
    async set(seriesId, version) {
      const map = await read();
      delete map[seriesId]; // réinsertion en fin : les plus anciennes sont évincées
      map[seriesId] = version;
      const keys = Object.keys(map);
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED_SERIES))) delete map[k];
      await area.set({ memoryVersions: map });
    },
  };
}
