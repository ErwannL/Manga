import { translateStrip } from '@manga/client-core';
import type { ApiClient, PreparedInput } from '@manga/client-core';
import type { Bubble, QuotaStatus, ReadingMode, TargetLanguageCode } from '@manga/shared';

export interface TranslateParams {
  sourceLang: 'ja' | 'ko' | 'zh' | 'en' | 'fr';
  /** Absent : le serveur applique la langue du compte. */
  targetLang?: TargetLanguageCode | undefined;
  /** Sens de lecture choisi (lecteur de fichiers) ; les tranches d'une bande verticale restent en `webtoon`. */
  readingMode?: ReadingMode | undefined;
  /** Série (mémoire de série : glossaire, personnages) à appliquer, comme l'extension. */
  seriesId?: string | undefined;
  /** Chapitre saisi (contexte des pages précédentes) ; pour une bande, il remplace l'identifiant généré. */
  chapterId?: string | undefined;
}

export interface TranslateOutcome {
  bubbles: Bubble[];
  quota?: QuotaStatus | undefined;
  /** Nombre d'appels d'API aboutis = pages décomptées du quota (1 par tranche pour une bande verticale). */
  pagesCharged: number;
  tileCount: number;
  truncated: boolean;
  /** Erreur survenue en cours de bande : les bulles des tranches déjà traduites sont tout de même renvoyées. */
  error?: unknown;
}

/**
 * Traduit une image préparée avec le même découpage que l'extension (`@manga/client-core`) : une page ordinaire part en
 * un appel ; une bande verticale part en tranches, dans l'ordre, fusionnées et dédoublonnées.
 */
export async function translatePrepared(
  client: Pick<ApiClient, 'translate'>,
  input: PreparedInput,
  params: TranslateParams,
  onProgress?: (done: number, total: number, bubbles: Bubble[]) => void,
): Promise<TranslateOutcome> {
  const base = {
    sourceLang: params.sourceLang,
    ...(params.targetLang ? { targetLang: params.targetLang } : {}),
    ...(params.seriesId ? { seriesId: params.seriesId } : {}),
  };
  if (input.kind === 'page') {
    const { prepared } = input;
    const res = await client.translate({
      ...base,
      image: prepared.image,
      ...(prepared.resized ? { originalSize: prepared.originalSize } : {}),
      ...(params.readingMode ? { readingMode: params.readingMode } : {}),
      ...(params.chapterId ? { chapterId: params.chapterId } : {}),
    });
    return { bubbles: res.bubbles, quota: res.quota, pagesCharged: 1, tileCount: 1, truncated: false };
  }
  let quota: QuotaStatus | undefined;
  let pagesCharged = 0;
  const out = await translateStrip(input.strip, {
    ...(params.chapterId ? { chapterId: params.chapterId } : {}),
    translateTile: async ({ prepared, tileIndex, tileCount, chapterId }) => {
      const res = await client.translate({
        ...base,
        image: prepared.image,
        readingMode: 'webtoon',
        tileIndex,
        tileCount,
        chapterId,
      });
      quota = res.quota;
      pagesCharged++;
      return { bubbles: res.bubbles };
    },
    ...(onProgress ? { onProgress: ({ done, total, bubbles }: { done: number; total: number; bubbles: Bubble[] }) => onProgress(done, total, bubbles) } : {}),
  });
  return {
    bubbles: out.bubbles,
    quota,
    pagesCharged,
    tileCount: out.tileCount,
    truncated: out.truncated,
    ...(out.error !== undefined ? { error: out.error } : {}),
  };
}
