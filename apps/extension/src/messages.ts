import type { ImageMimeType, TranslatePageResponse } from '@manga/shared';

/** Popup (ou menu) -> service worker. */
export interface StartSelectionMessage {
  type: 'start-selection';
  tabId: number;
}

/** Content script -> service worker : traduire l'image capturée. */
export interface TranslateMessage {
  type: 'translate';
  image: { mimeType: ImageMimeType; data: string };
}

/** Content script -> service worker : télécharger une image (repli quand le content script ne le peut pas). */
export interface FetchImageMessage {
  type: 'fetch-image';
  url: string;
}

export type BackgroundMessage = StartSelectionMessage | TranslateMessage | FetchImageMessage;

/** Service worker -> content script. */
export type ContentMessage = { type: 'start-selection' } | { type: 'translate-image'; srcUrl: string };

export type TranslateReply =
  | { ok: true; result: TranslatePageResponse }
  | { ok: false; code: string; message: string };

export type FetchImageReply =
  | { ok: true; mimeType: string; data: string }
  | { ok: false; message: string };

export type SimpleReply = { ok: true } | { ok: false; message: string };
