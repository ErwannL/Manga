import { clearAllEditorData } from './editor/storage.js';
import { TranslationCache } from './translation-cache.js';

/**
 * Efface les données locales liées à la lecture : cache de traductions (IndexedDB) et corrections de l'éditeur
 * (chrome.storage.local). Les deux effacements sont tentés même si l'un échoue ; la première erreur est relancée.
 */
export async function clearLocalReadingData(cache: Pick<TranslationCache, 'clear'> = new TranslationCache()): Promise<void> {
  const results = await Promise.allSettled([cache.clear(), clearAllEditorData()]);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}
