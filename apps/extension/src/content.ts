import { base64ToBlob, captureImage } from './image-capture.js';
import type { ContentMessage, OpenEditorMessage, TranslateReply } from './messages.js';
import { createOverlay } from './overlay.js';
import type { OverlayController } from './overlay.js';
import { startSelection } from './selection.js';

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
      const reply = (await chrome.runtime.sendMessage({ type: 'translate', image })) as TranslateReply | undefined;
      if (!reply) throw new Error('Pas de réponse du service worker');
      if (!reply.ok) {
        overlay.setStatus(reply.message);
        return;
      }
      const n = reply.result.bubbles.length;
      // Pixels d'origine pour échantillonner le fond de chaque bulle ; sans eux, le fond est supposé blanc.
      overlay.setSource(await createImageBitmap(base64ToBlob(image.data, image.mimeType)).catch(() => undefined));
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
