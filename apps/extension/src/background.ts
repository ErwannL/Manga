import type { ImageMimeType } from '@manga/shared';
import { bubbleSchema } from '@manga/shared';
import { z } from 'zod';
import { ApiClient, ApiError } from './api-client.js';
import type { BackgroundMessage, ContentMessage, FetchImageReply, SimpleReply, TranslateReply } from './messages.js';
import { getEmail, getSettings, getToken } from './settings.js';
import { TranslationCache, base64ToBytes, buildCacheKey } from './translation-cache.js';

const MENU_ID = 'manga-translate-image';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create(
    { id: MENU_ID, title: 'Traduire cette image', contexts: ['image'] },
    () => void chrome.runtime.lastError, // ignore « id déjà existant » lors d'une mise à jour
  );
});

async function ensureContentScript(tabId: number, frameId = 0): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['content.js'] });
}

async function sendToContent(tabId: number, message: ContentMessage, frameId = 0): Promise<void> {
  await ensureContentScript(tabId, frameId);
  await chrome.tabs.sendMessage(tabId, message, { frameId });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id === undefined || !info.srcUrl) return;
  void sendToContent(tab.id, { type: 'translate-image', srcUrl: info.srcUrl }, info.frameId ?? 0).catch(() => undefined);
});

const cache = new TranslationCache();

async function translate(image: { mimeType: ImageMimeType; data: string }): Promise<TranslateReply> {
  const [settings, token, email] = await Promise.all([getSettings(), getToken(), getEmail()]);
  if (!token) return { ok: false, code: 'NOT_LOGGED_IN', message: "Connectez-vous depuis la popup de l'extension" };
  // Le cache ne doit jamais empêcher de traduire : toute erreur IndexedDB est ignorée (appel API normal).
  const cacheKey = await buildCacheKey({
    imageBytes: base64ToBytes(image.data),
    targetLang: settings.targetLang,
    user: email,
  }).catch(() => undefined);
  if (cacheKey) {
    const hit = await cache.get(cacheKey.key).catch(() => undefined);
    if (hit) return { ok: true, cached: true, result: hit };
  }
  try {
    const client = new ApiClient({ baseUrl: settings.apiUrl, token });
    const result = await client.translate({ image, targetLang: settings.targetLang });
    if (cacheKey) await cache.put(cacheKey, { bubbles: result.bubbles, warnings: result.warnings }).catch(() => undefined);
    return { ok: true, cached: false, result };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: 'UNKNOWN', message: 'Erreur inattendue' };
  }
}

const toBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** Repli quand le content script ne peut pas lire l'image (CORS) : le service worker la télécharge. */
async function fetchImage(url: string): Promise<FetchImageReply> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, message: 'Schéma non supporté' };
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return { ok: false, message: `Téléchargement impossible (${res.status})` };
    const buf = new Uint8Array(await res.arrayBuffer());
    return { ok: true, mimeType: (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '', data: toBase64(buf) };
  } catch {
    return { ok: false, message: "Téléchargement de l'image impossible" };
  }
}

const openEditorSchema = z.object({ imageUrl: z.string().min(1).max(8192), bubbles: z.array(bubbleSchema).max(200) });

/** Mode éditeur : les données transitent par chrome.storage.session, l'éditeur est une page de l'extension. */
async function openEditor(raw: unknown): Promise<SimpleReply> {
  const parsed = openEditorSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: 'Données invalides' };
  const { imageUrl } = parsed.data;
  if (!/^(https?|data):/i.test(imageUrl)) return { ok: false, message: 'Image non supportée dans le mode éditeur' };
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ [`editor:${id}`]: parsed.data });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`editor.html?id=${id}`) });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (r: unknown) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  const fromExtensionPage = sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`) === true;
  const msg = raw as BackgroundMessage;
  switch (msg.type) {
    case 'start-selection': {
      // Réservé aux pages de l'extension (popup), pas aux content scripts.
      if (!fromExtensionPage) return false;
      sendToContent(msg.tabId, { type: 'start-selection' })
        .then(() => sendResponse({ ok: true } satisfies SimpleReply))
        .catch(() =>
          sendResponse({ ok: false, message: 'Impossible de démarrer la sélection sur cette page' } satisfies SimpleReply),
        );
      return true;
    }
    case 'translate':
      if (!sender.tab || fromExtensionPage) return false;
      void translate(msg.image).then(sendResponse);
      return true;
    case 'fetch-image':
      // Content scripts (repli CORS) et page de l'éditeur (onglet de l'extension).
      if (!sender.tab) return false;
      void fetchImage(msg.url).then(sendResponse);
      return true;
    case 'open-editor':
      if (!sender.tab || fromExtensionPage) return false;
      void openEditor(msg)
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, message: "Impossible d'ouvrir l'éditeur" } satisfies SimpleReply));
      return true;
    default:
      return false;
  }
});
