import { base64ToBlob, captureImage } from './image-capture.js';
import type { ContentMessage, OpenEditorMessage, TranslateMessage, TranslateReply } from './messages.js';
import { checkEcoSupport, errorText, prepareImage, runBatchQueue, translateBubblesLocally, translateStrip } from '@manga/client-core';
import type { Bubble } from '@manga/shared';
import type { BatchOutcome } from '@manga/client-core';
import { createBatchPanel } from './batch-panel.js';
import { createOverlay } from './overlay.js';
import type { OverlayController } from './overlay.js';
import { canvasRasterizer } from './raster.js';
import { listEligibleImages, startSelection } from './selection.js';
import { getSettings, getTranslator } from './settings.js';

// Le script peut être injecté plusieurs fois (menu contextuel, popup) : un seul jeu d'écouteurs.
const GUARD = '__mangaExtensionContent';
/** Erreur portant le code renvoyé par le service worker (pour reconnaître le quota épuisé à travers les tranches). */
class ReplyError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

const g = globalThis as unknown as Record<string, unknown>;

if (!g[GUARD]) {
  g[GUARD] = true;
  const overlays = new WeakMap<HTMLImageElement, OverlayController>();
  let stopSelection: (() => void) | undefined;

  /** Traduit une image et renvoie le résultat pour la file « toute la page » (cache, appel, quota, erreur). */
  const translateImage = async (img: HTMLImageElement): Promise<BatchOutcome> => {
    overlays.get(img)?.destroy();
    const tr = await getTranslator();
    const overlay = createOverlay(
      img,
      () => overlays.delete(img),
      (bubbles) => {
        const message: OpenEditorMessage = { type: 'open-editor', imageUrl: img.currentSrc || img.src, bubbles: [...bubbles] };
        void chrome.runtime.sendMessage(message);
      },
      tr,
    );
    overlays.set(img, overlay);
    overlay.setStatus(tr.t('content.translating'));
    try {
      const image = await captureImage(img);
      // Réduction avant l'envoi (premier poste de coût IA) ; les bulles reviennent en coordonnées relatives (0..1),
      // donc valables telles quelles sur l'image d'origine pour l'overlay et l'éditeur.
      const { maxImageLongSide, targetLang, readingMode, ecoMode } = await getSettings();
      // Mode éco : traduction locale si le navigateur sait faire la paire de langues ; sinon retour au mode normal, avec une note.
      let eco = false;
      let ecoNote = '';
      if (ecoMode) {
        const support = await checkEcoSupport(targetLang);
        eco = support.ok;
        if (!support.ok) ecoNote = tr.t(support.reason === 'unsupported' ? 'content.ecoFallbackUnsupported' : 'content.ecoFallbackUnavailable');
      }
      const localize = async (reply: Extract<TranslateReply, { ok: true }>): Promise<Bubble[]> => {
        if (!reply.eco) return reply.result.bubbles;
        try {
          const local = await translateBubblesLocally(reply.result.bubbles, {
            sourceLang: reply.eco.sourceLang ?? 'ja',
            targetLang,
            glossary: reply.eco.glossary,
          });
          ecoNote = local.failed > 0 ? tr.t('content.ecoLocalFailed', { n: local.failed }) : tr.t('content.ecoLocal');
          return local.bubbles;
        } catch {
          ecoNote = tr.t('content.ecoLocalFailed', { n: reply.result.bubbles.length });
          return reply.result.bubbles;
        }
      };
      const withNote = (text: string): string => (ecoNote ? `${text} ${ecoNote}` : text);
      overlay.setLanguage(targetLang);
      // Bande verticale (webtoon) : découpée en tranches, jamais réduite d'un bloc ; sinon réduction comme avant.
      const prepared = await prepareImage(image, maxImageLongSide, canvasRasterizer);
      // Pixels d'origine pour échantillonner le fond de chaque bulle ; sans eux, le fond est supposé blanc.
      const bitmap = await createImageBitmap(base64ToBlob(image.data, image.mimeType)).catch(() => undefined);
      if (prepared.kind === 'strip') {
        const { strip } = prepared;
        overlay.setSource(bitmap);
        const mode = readingMode === 'auto' ? 'webtoon' : readingMode;
        const total = strip.tiles.length;
        overlay.setStatus(tr.t('content.translatingTile', { done: 1, total }));
        const out = await translateStrip(strip, {
          direction: mode === 'manga' ? 'rtl' : mode === 'comics' ? 'ltr' : 'ttb',
          translateTile: async ({ prepared: tile, tileIndex, tileCount, chapterId }) => {
            const message: TranslateMessage = {
              type: 'translate',
              image: tile.image,
              readingMode: mode,
              ...(eco ? { eco: true } : {}),
              tile: { index: tileIndex, count: tileCount, chapterId },
            };
            const reply = (await chrome.runtime.sendMessage(message)) as TranslateReply | undefined;
            if (!reply) throw new Error(tr.t('content.noReply'));
            if (!reply.ok) throw new ReplyError(reply.message, reply.code);
            return { bubbles: await localize(reply), cached: reply.cached };
          },
          onProgress: ({ done, bubbles }) => {
            overlay.setBubbles(bubbles);
            if (done < total) overlay.setStatus(tr.t('content.translatingTile', { done: done + 1, total }));
          },
        });
        const n = out.bubbles.length;
        const tail = out.truncated ? ` ${tr.t('content.truncated')}` : '';
        const stripOutcome: BatchOutcome =
          out.error instanceof ReplyError && out.error.code === 'QUOTA_EXCEEDED'
            ? 'quota'
            : out.error !== undefined
              ? 'error'
              : out.tilesCached === out.tileCount
                ? 'cached'
                : 'translated';
        if (out.error !== undefined) {
          const why = errorText(out.error, tr);
          overlay.setStatus(withNote(`${tr.t('content.stripError', { why, done: out.tilesDone, total: out.tileCount })}${tail}`));
        } else {
          const cached = out.tilesCached > 0 ? tr.t('content.stripCached', { n: out.tilesCached }) : '';
          overlay.setStatus(withNote(`${tr.t('content.stripDone', { summary: tr.tn('common.bubblesTranslated', n), tiles: out.tileCount, cached })}${tail}`));
        }
        overlay.setBubbles(out.bubbles);
        return stripOutcome;
      }
      const message: TranslateMessage = {
        type: 'translate',
        image: prepared.prepared.image,
        ...(eco ? { eco: true } : {}),
        ...(prepared.prepared.resized && prepared.prepared.original
          ? { original: prepared.prepared.original, originalSize: prepared.prepared.originalSize }
          : {}),
      };
      const reply = (await chrome.runtime.sendMessage(message)) as TranslateReply | undefined;
      if (!reply) throw new Error(tr.t('content.noReply'));
      if (!reply.ok) {
        overlay.setStatus(reply.message);
        return reply.code === 'QUOTA_EXCEEDED' ? 'quota' : 'error';
      }
      const shown = await localize(reply);
      const n = shown.length;
      overlay.setSource(bitmap);
      overlay.setBubbles(shown);
      const summary = tr.tn('common.bubblesTranslated', n);
      overlay.setStatus(withNote(n === 0 ? tr.t('content.noBubbles') : reply.cached ? tr.t('content.fromCache', { summary }) : summary));
      return reply.cached ? 'cached' : 'translated';
    } catch (e) {
      overlay.setStatus(errorText(e, tr));
      return e instanceof ReplyError && e.code === 'QUOTA_EXCEEDED' ? 'quota' : 'error';
    }
  };

  let batchRunning = false;

  /** « Traduire toute la page » : images éligibles, dans l'ordre du document, 2 à la fois, cache d'abord. */
  const translateAll = async (): Promise<void> => {
    if (batchRunning) return;
    const tr = await getTranslator();
    const images = listEligibleImages();
    const panel = createBatchPanel(tr);
    if (images.length === 0) return panel.finish(tr.t('batch.none'));
    batchRunning = true;
    const ctrl = new AbortController();
    panel.onStop(() => ctrl.abort());
    panel.progress({ done: 0, total: images.length, translated: 0, cached: 0, failed: 0 });
    try {
      const summary = await runBatchQueue(images, (img) => translateImage(img), { signal: ctrl.signal, onProgress: panel.progress });
      const counts = tr.t('batch.counts', { translated: summary.translated, cached: summary.cached, failed: summary.failed });
      const head =
        summary.end === 'quota'
          ? tr.t('batch.quotaStopped', { done: summary.done, total: summary.total })
          : summary.end === 'stopped'
            ? tr.t('batch.stopped', { done: summary.done, total: summary.total })
            : tr.t('batch.done', { total: summary.total });
      panel.finish(`${head} ${counts}`);
    } finally {
      batchRunning = false;
    }
  };

  const findBySrc = (srcUrl: string): HTMLImageElement | undefined => {
    const matches = Array.from(document.images).filter((i) => (i.currentSrc || i.src) === srcUrl);
    return matches.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  };

  chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse: (r: unknown) => void) => {
    const msg = raw as ContentMessage;
    if (msg.type === 'start-selection') {
      stopSelection?.();
      void getTranslator().then((tr) => {
        stopSelection = startSelection((img) => void translateImage(img), undefined, tr);
      });
    } else if (msg.type === 'translate-all') {
      void translateAll();
    } else if (msg.type === 'translate-image') {
      const img = findBySrc(msg.srcUrl);
      if (img) void translateImage(img);
    }
    sendResponse(true);
    return false;
  });
}
