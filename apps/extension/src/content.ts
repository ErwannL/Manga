import { base64ToBlob, captureImage } from './image-capture.js';
import type { ContentMessage, OpenEditorMessage, TranslateMessage, TranslateReply } from './messages.js';
import { prepareImage, translateStrip } from '@manga/client-core';
import { createOverlay } from './overlay.js';
import type { OverlayController } from './overlay.js';
import { canvasRasterizer } from './raster.js';
import { startSelection } from './selection.js';
import { getSettings } from './settings.js';

// Le script peut être injecté plusieurs fois (menu contextuel, popup) : un seul jeu d'écouteurs.
const GUARD = '__mangaExtensionContent';
const g = globalThis as unknown as Record<string, unknown>;

if (!g[GUARD]) {
  g[GUARD] = true;
  const overlays = new WeakMap<HTMLImageElement, OverlayController>();
  let stopSelection: (() => void) | undefined;

  const translateImage = async (img: HTMLImageElement): Promise<void> => {
    overlays.get(img)?.destroy();
    const overlay = createOverlay(
      img,
      () => overlays.delete(img),
      (bubbles) => {
        const message: OpenEditorMessage = { type: 'open-editor', imageUrl: img.currentSrc || img.src, bubbles: [...bubbles] };
        void chrome.runtime.sendMessage(message);
      },
    );
    overlays.set(img, overlay);
    overlay.setStatus('Traduction en cours…');
    try {
      const image = await captureImage(img);
      // Réduction avant l'envoi (premier poste de coût IA) ; les bulles reviennent en coordonnées relatives (0..1),
      // donc valables telles quelles sur l'image d'origine pour l'overlay et l'éditeur.
      const { maxImageLongSide, targetLang, readingMode } = await getSettings();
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
        overlay.setStatus(`Traduction en cours… (tranche 1/${total})`);
        const out = await translateStrip(strip, {
          direction: mode === 'manga' ? 'rtl' : mode === 'comics' ? 'ltr' : 'ttb',
          translateTile: async ({ prepared: tile, tileIndex, tileCount, chapterId }) => {
            const message: TranslateMessage = {
              type: 'translate',
              image: tile.image,
              readingMode: mode,
              tile: { index: tileIndex, count: tileCount, chapterId },
            };
            const reply = (await chrome.runtime.sendMessage(message)) as TranslateReply | undefined;
            if (!reply) throw new Error('Pas de réponse du service worker');
            if (!reply.ok) throw new Error(reply.message);
            return { bubbles: reply.result.bubbles, cached: reply.cached };
          },
          onProgress: ({ done, bubbles }) => {
            overlay.setBubbles(bubbles);
            if (done < total) overlay.setStatus(`Traduction en cours… (tranche ${done + 1}/${total})`);
          },
        });
        const n = out.bubbles.length;
        const tail = out.truncated ? ' Bande trop longue : la fin n’est pas traduite.' : '';
        if (out.error !== undefined) {
          const why = out.error instanceof Error ? out.error.message : 'Erreur inattendue';
          overlay.setStatus(`${why} (tranches traduites : ${out.tilesDone}/${out.tileCount}).${tail}`);
        } else {
          const cachedNote = out.tilesCached > 0 ? `, dont ${out.tilesCached} depuis le cache local` : '';
          overlay.setStatus(`${n} bulle${n > 1 ? 's' : ''} traduite${n > 1 ? 's' : ''} (${out.tileCount} tranches${cachedNote}).${tail}`);
        }
        overlay.setBubbles(out.bubbles);
        return;
      }
      const message: TranslateMessage = {
        type: 'translate',
        image: prepared.prepared.image,
        ...(prepared.prepared.resized && prepared.prepared.original
          ? { original: prepared.prepared.original, originalSize: prepared.prepared.originalSize }
          : {}),
      };
      const reply = (await chrome.runtime.sendMessage(message)) as TranslateReply | undefined;
      if (!reply) throw new Error('Pas de réponse du service worker');
      if (!reply.ok) {
        overlay.setStatus(reply.message);
        return;
      }
      const n = reply.result.bubbles.length;
      overlay.setSource(bitmap);
      overlay.setBubbles(reply.result.bubbles);
      overlay.setStatus(n === 0 ? 'Aucune bulle détectée' : `${n} bulle${n > 1 ? 's' : ''} traduite${n > 1 ? 's' : ''}${reply.cached ? ' (depuis le cache local)' : ''}`);
    } catch (e) {
      overlay.setStatus(e instanceof Error ? e.message : 'Erreur inattendue');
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
      stopSelection = startSelection((img) => void translateImage(img));
    } else if (msg.type === 'translate-image') {
      const img = findBySrc(msg.srcUrl);
      if (img) void translateImage(img);
    }
    sendResponse(true);
    return false;
  });
}
