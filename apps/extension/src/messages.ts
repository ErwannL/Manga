import type { Bubble, ImageMimeType, ReadingMode, TranslatePageResponse } from '@manga/shared';

/** Popup (ou menu) -> service worker. */
export interface StartSelectionMessage {
  type: 'start-selection';
  tabId: number;
}

/** Content script -> service worker : traduire l'image capturée. */
export interface TranslateMessage {
  type: 'translate';
  /** Image à envoyer (réduite par le content script). */
  image: { mimeType: ImageMimeType; data: string };
  /** Octets d'origine, présents seulement si l'image a été réduite : la clé du cache local reste calculée dessus. */
  original?: { mimeType: ImageMimeType; data: string };
  /** Dimensions de l'image d'origine (px), si elle a été réduite. */
  originalSize?: { width: number; height: number };
  /** Sens de lecture explicite (le service worker lit lui-même le réglage ; ici, la valeur résolue par le content script, ex. `webtoon` pour une bande). */
  readingMode?: ReadingMode;
  /** Mode éco : le serveur ne traduit pas (`translate: false`) ; le content script traduit sur l'appareil. */
  eco?: boolean;
  /** Contexte commun aux images d'un chapitre (image entière ; une tranche porte le sien dans `tile`). */
  chapterId?: string;
  /** Présent quand l'image est une tranche d'une bande verticale. */
  tile?: { index: number; count: number; chapterId: string };
}

/** Content script -> service worker : télécharger une image (repli quand le content script ne le peut pas). */
export interface FetchImageMessage {
  type: 'fetch-image';
  url: string;
}

/** Content script -> service worker : capturer la partie visible de l'onglet (dernier recours pour lire une image). */
export interface CaptureVisibleMessage {
  type: 'capture-visible';
}

/** Content script -> service worker : ouvrir le mode éditeur (onglet de l'extension) sur cette image et ces bulles. */
export interface OpenEditorMessage {
  type: 'open-editor';
  imageUrl: string;
  bubbles: Bubble[];
}

/** Popup -> service worker : traduire toutes les images éligibles de l'onglet. */
export interface StartBatchMessage {
  type: 'start-batch';
  tabId: number;
}

export type BackgroundMessage =
  | StartSelectionMessage
  | StartBatchMessage
  | TranslateMessage
  | FetchImageMessage
  | CaptureVisibleMessage
  | OpenEditorMessage;

/** Service worker -> content script. */
export type ContentMessage = { type: 'start-selection' } | { type: 'translate-all' } | { type: 'translate-image'; srcUrl: string };

export type TranslateReply =
  | {
      ok: true;
      cached: boolean;
      result: Pick<TranslatePageResponse, 'bubbles' | 'warnings'>;
      /** Mode éco : langue lue par l'OCR et termes du glossaire de la série (langue cible) pour la traduction locale. */
      eco?: { sourceLang: string | undefined; glossary: Array<{ source: string; target: string; avoid?: string[] }> };
    }
  | { ok: false; code: string; message: string };

export type FetchImageReply =
  | { ok: true; mimeType: string; data: string }
  | { ok: false; message: string };

export type SimpleReply = { ok: true } | { ok: false; message: string };

/** Capture de l'onglet visible : image PNG en data URL. */
export type CaptureVisibleReply = { ok: true; dataUrl: string } | { ok: false; message: string };
