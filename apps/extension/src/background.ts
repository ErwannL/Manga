import { bubbleSchema } from '@manga/shared';
import { z } from 'zod';
import { ApiClient, ApiError, errorText } from '@manga/client-core';
import type { BackgroundMessage, CaptureVisibleReply, ContentMessage, FetchImageReply, SimpleReply, TranslateMessage, TranslateReply } from './messages.js';
import { forgetLocalApiUrl, getAnthropicKey, getEmail, getSettings, getToken, getTranslator } from './settings.js';
import { translateWithCache } from './cached-translate.js';
import { takePendingBatch } from './image-access.js';
import { MEMORY_VERSION_TTL_MS, MemoryVersionTracker, chromeMemoryVersionStorage } from './memory-version.js';
import { TranslationCache } from './translation-cache.js';

const MENU_ID = 'manga-translate-image';

chrome.runtime.onInstalled.addListener((details) => {
  // Mise à jour (zip remplacé puis rechargé) : une URL d'API locale restée enregistrée repasse à l'URL de production.
  if (details.reason === 'update') void forgetLocalApiUrl().catch(() => undefined);
  void getTranslator().then((tr) =>
    chrome.contextMenus.create(
      { id: MENU_ID, title: tr.t('bg.menu.translateImage'), contexts: ['image'] },
      () => void chrome.runtime.lastError, // ignore « id déjà existant » lors d'une mise à jour
    ),
  );
});

// Le titre du menu suit le réglage « Langue de l'interface ».
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !('uiLang' in changes)) return;
  void getTranslator().then((tr) => chrome.contextMenus.update(MENU_ID, { title: tr.t('bg.menu.translateImage') }, () => void chrome.runtime.lastError));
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

// Accès aux images accordé alors que la question du navigateur a fermé la popup : la traduction demandée démarre ici.
// (Si la popup est restée ouverte, elle lance aussi la traduction : la page ignore la seconde demande.)
chrome.permissions.onAdded.addListener(() => {
  void takePendingBatch()
    .then((tabId) => (tabId === undefined ? undefined : sendToContent(tabId, { type: 'translate-all' })))
    .catch(() => undefined);
});

const cache = new TranslationCache();
const memoryVersions = new MemoryVersionTracker({
  storage: chromeMemoryVersionStorage(chrome.storage.local),
  // Réglage avancé (utilisé par les tests e2e) : durée en ms du cache mémoire de la version, entre 0 et 5 min.
  ttlMs: async () => {
    const raw = (await chrome.storage.local.get('memoryVersionTtlMs')) as { memoryVersionTtlMs?: unknown };
    const v = raw.memoryVersionTtlMs;
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(300_000, Math.max(0, v)) : MEMORY_VERSION_TTL_MS;
  },
});

async function translate(msg: TranslateMessage): Promise<TranslateReply> {
  const [settings, token, email, anthropicKey] = await Promise.all([getSettings(), getToken(), getEmail(), getAnthropicKey()]);
  const tr = await getTranslator();
  if (!token) return { ok: false, code: 'NOT_LOGGED_IN', message: tr.t('bg.notLoggedIn') };
  try {
    const out = await translateWithCache({
      // La clé Anthropic de l'utilisateur ne part qu'avec la traduction (ApiClient.translate).
      client: new ApiClient({ baseUrl: settings.apiUrl, token, anthropicKey }),
      cache,
      versions: memoryVersions,
      image: msg.image,
      original: msg.original,
      originalSize: msg.originalSize,
      targetLang: settings.targetLang,
      user: email,
      seriesId: settings.seriesId,
      readingMode: msg.readingMode ?? settings.readingMode,
      eco: msg.eco,
      chapterId: msg.chapterId,
      tile: msg.tile,
    });
    if (msg.eco) {
      // Glossaire de la série (lecture seule, sans quota) pour l'appliquer après la traduction locale ; au mieux.
      const glossary = settings.seriesId
        ? await new ApiClient({ baseUrl: settings.apiUrl, token }).glossary(settings.seriesId, settings.targetLang).catch(() => [])
        : [];
      const sourceLang = 'sourceLang' in out.result ? out.result.sourceLang : undefined;
      return { ok: true, cached: out.cached, result: out.result, eco: { sourceLang, glossary } };
    }
    return { ok: true, cached: out.cached, result: out.result };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, code: e.code, message: errorText(e, tr) };
    return { ok: false, code: 'UNKNOWN', message: tr.t('err.unexpected') };
  }
}

const toBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** Repli quand le content script ne peut pas lire l'image (CORS) : le service worker la télécharge. */
async function fetchImage(url: string): Promise<FetchImageReply> {
  const tr = await getTranslator();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, message: tr.t('bg.unsupportedScheme') };
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return { ok: false, message: tr.t('bg.downloadFailedStatus', { status: res.status }) };
    const buf = new Uint8Array(await res.arrayBuffer());
    return { ok: true, mimeType: (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '', data: toBase64(buf) };
  } catch {
    return { ok: false, message: tr.t('bg.downloadFailed') };
  }
}

/** `captureVisibleTab` est limité à 2 appels par seconde : les captures sont espacées et passent une à une. */
const CAPTURE_INTERVAL_MS = 550;
let lastCapture = 0;
let captureQueue: Promise<unknown> = Promise.resolve();
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Capture de la partie visible de l'onglet de l'appelant (permission `activeTab`, accordée par le clic sur l'extension).
 * Refusée si l'onglet n'est plus celui affiché : on capturerait une autre page.
 */
async function captureVisible(tab: chrome.tabs.Tab): Promise<CaptureVisibleReply> {
  const tr = await getTranslator();
  try {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (active?.id !== tab.id) return { ok: false, message: tr.t('bg.captureNotVisible') };
    const wait = lastCapture + CAPTURE_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCapture = Date.now();
    return { ok: true, dataUrl: await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }) };
  } catch {
    return { ok: false, message: tr.t('bg.captureFailed') };
  }
}

const openEditorSchema = z.object({ imageUrl: z.string().min(1).max(8192), bubbles: z.array(bubbleSchema).max(200) });

/** Mode éditeur : les données transitent par chrome.storage.session, l'éditeur est une page de l'extension. */
async function openEditor(raw: unknown): Promise<SimpleReply> {
  const tr = await getTranslator();
  const parsed = openEditorSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: tr.t('bg.invalidData') };
  const { imageUrl } = parsed.data;
  if (!/^(https?|data):/i.test(imageUrl)) return { ok: false, message: tr.t('bg.unsupportedEditorImage') };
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
          void getTranslator().then((tr) =>
            sendResponse({ ok: false, message: tr.t('bg.cannotStartSelection') } satisfies SimpleReply),
          ),
        );
      return true;
    }
    case 'start-batch': {
      if (!fromExtensionPage) return false;
      takePendingBatch()
        .catch(() => undefined)
        .then(() => sendToContent(msg.tabId, { type: 'translate-all' }))
        .then(() => sendResponse({ ok: true } satisfies SimpleReply))
        .catch(() =>
          void getTranslator().then((tr) =>
            sendResponse({ ok: false, message: tr.t('bg.cannotStartSelection') } satisfies SimpleReply),
          ),
        );
      return true;
    }
    case 'translate':
      if (!sender.tab || fromExtensionPage) return false;
      void translate(msg).then(sendResponse);
      return true;
    case 'fetch-image':
      // Content scripts (repli CORS) et page de l'éditeur (onglet de l'extension).
      if (!sender.tab) return false;
      void fetchImage(msg.url).then(sendResponse);
      return true;
    case 'capture-visible': {
      if (!sender.tab || fromExtensionPage) return false;
      const tab = sender.tab;
      const run = captureQueue.then(() => captureVisible(tab));
      captureQueue = run.catch(() => undefined);
      void run.then(sendResponse);
      return true;
    }
    case 'open-editor':
      if (!sender.tab || fromExtensionPage) return false;
      void openEditor(msg)
        .then(sendResponse)
        .catch(() =>
          void getTranslator().then((tr) => sendResponse({ ok: false, message: tr.t('bg.cannotOpenEditor') } satisfies SimpleReply)),
        );
      return true;
    default:
      return false;
  }
});
