import type { ImageMimeType, ReadingMode, TargetLanguageCode, TranslatePageRequest, TranslatePageResponse } from '@manga/shared';
import type { MemoryVersionTracker } from './memory-version.js';
import { base64ToBytes, buildCacheKey } from './translation-cache.js';
import type { CachedTranslation, TranslationCache } from './translation-cache.js';

export interface TranslateClient {
  translate(req: TranslatePageRequest): Promise<TranslatePageResponse>;
  memoryVersion(seriesId: string): Promise<string>;
}

export interface CachedTranslateInput {
  client: TranslateClient;
  cache: Pick<TranslationCache, 'get' | 'put'>;
  versions: MemoryVersionTracker;
  /** Image envoyée à l'API (éventuellement réduite). */
  image: { mimeType: ImageMimeType; data: string };
  /** Octets d'origine si `image` a été réduite : la clé de cache est calculée dessus, pour rester stable (réglage ou algorithme de réduction changés). */
  original?: { mimeType: ImageMimeType; data: string } | undefined;
  /** Dimensions d'origine, transmises à l'API à titre informatif quand l'image a été réduite. */
  originalSize?: { width: number; height: number } | undefined;
  /** Fait partie de la clé de cache : une langue différente ne réutilise jamais une traduction. */
  targetLang: TargetLanguageCode;
  user: string | undefined;
  seriesId: string | undefined;
  /** Sens de lecture : détermine l'ordre des bulles renvoyées (donc clé de cache si explicite). */
  readingMode?: ReadingMode | undefined;
  /** Mode éco : la traduction n'est pas demandée au serveur (`translate: false`) ; fait partie de la clé de cache. */
  eco?: boolean | undefined;
  /** Contexte commun aux images d'un chapitre, pour une image entière. Hors de la clé de cache. */
  chapterId?: string | undefined;
  /** Tranche d'une bande verticale : `chapterId` commun (contexte des tranches précédentes), rang et nombre de tranches. */
  tile?: { index: number; count: number; chapterId: string } | undefined;
}

/**
 * Cherche dans le cache local (clé = image, langue, compte, série, version de la mémoire), sinon appelle l'API.
 * La version utilisée pour la recherche vient du suiveur (60 s de cache mémoire, sinon `GET /series/:id/memory-version`,
 * sinon dernière version connue) ; si la réponse en porte une autre, la traduction est écrite sous la nouvelle clé.
 * Le cache ne doit jamais empêcher de traduire : toute erreur de cache est ignorée.
 */
export async function translateWithCache(
  i: CachedTranslateInput,
): Promise<{ cached: true; result: CachedTranslation } | { cached: false; result: TranslatePageResponse }> {
  const { seriesId } = i;
  const keyParts = { imageBytes: base64ToBytes((i.original ?? i.image).data), targetLang: i.targetLang, user: i.user, seriesId, readingMode: i.readingMode, eco: i.eco };
  const usedVersion = seriesId ? await i.versions.current(seriesId, (id) => i.client.memoryVersion(id)) : undefined;
  const cacheKey = await buildCacheKey({ ...keyParts, memoryVersion: usedVersion }).catch(() => undefined);
  if (cacheKey) {
    const hit = await i.cache.get(cacheKey.key).catch(() => undefined);
    if (hit) return { cached: true, result: hit };
  }
  const result = await i.client.translate({
    image: i.image,
    targetLang: i.targetLang,
    ...(i.originalSize ? { originalSize: i.originalSize } : {}),
    ...(seriesId ? { seriesId } : {}),
    ...(i.readingMode && i.readingMode !== 'auto' ? { readingMode: i.readingMode } : {}),
    ...(i.eco ? { translate: false } : {}),
    ...(i.tile ? { tileIndex: i.tile.index, tileCount: i.tile.count, chapterId: i.tile.chapterId } : i.chapterId ? { chapterId: i.chapterId } : {}),
  });
  let writeKey = cacheKey;
  if (seriesId) {
    await i.versions.observe(seriesId, result.memoryVersion);
    if (result.memoryVersion !== usedVersion) {
      writeKey = await buildCacheKey({ ...keyParts, memoryVersion: result.memoryVersion }).catch(() => undefined);
    }
  }
  if (writeKey) await i.cache.put(writeKey, { bubbles: result.bubbles, warnings: result.warnings, ...(i.eco && result.sourceLang ? { sourceLang: result.sourceLang } : {}) }).catch(() => undefined);
  return { cached: false, result };
}
