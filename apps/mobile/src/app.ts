import { DEFAULT_TARGET_LANGUAGE, PRODUCT_NAME, isUiLanguagePref } from '@manga/shared';
import type { Bubble, QuotaStatus, TargetLanguageCode, UiLanguagePref } from '@manga/shared';
import { ApiClient, ApiError, applyI18n, errorText, translatorFor } from '@manga/client-core';
import type { AppTranslator, MessageKey } from '@manga/client-core';
import { clearSession, loadSession, loadUiLang, saveSession, saveUiLang } from './session.js';
import type { Session } from './session.js';
import { describeError, languageLabel, quotaSummary } from './logic.js';
import { loadPickedImage } from './image-io.js';
import { translatePrepared } from './strip.js';
import type { LoadedImage } from './image-io.js';
import { mountOverlay } from './overlay-view.js';
import type { OverlayView } from './overlay-view.js';
import { openFiles } from './files/open.js';
import type { OpenedDocument } from './files/open.js';
import { mountReader } from './files/reader.js';
import { mountSeriesPanel } from './series-panel.js';
import type { SeriesPanel } from './series-panel.js';
import { seriesRequestFields } from './series-choice.js';
import type { ReaderView } from './files/reader.js';

const SOURCE_LANGS = [
  ['ja', 'mobile.src.ja'],
  ['ko', 'mobile.src.ko'],
  ['zh', 'mobile.src.zh'],
  ['en', 'mobile.src.en'],
  ['fr', 'mobile.src.fr'],
] as const satisfies ReadonlyArray<readonly [string, MessageKey]>;
type SourceLang = (typeof SOURCE_LANGS)[number][0];

type Child = Node | string;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children);
  return el;
}

export interface AppOptions {
  root: HTMLElement;
  apiUrl: string;
  storage: Storage;
  /** Stockage durable du réglage « Langue de l'interface » ; sans lui, le réglage vaut pour la session de la page. */
  langStorage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Langues du navigateur pour le réglage `auto` (défaut : `navigator.languages`). */
  languages?: readonly string[];
  fetch?: typeof fetch;
}

/** Application : écran de connexion, puis écran « Traduire une image » (choix, envoi, résultat superposé). */
export function startApp({ root, apiUrl, storage, langStorage, languages, fetch: fetchImpl }: AppOptions): void {
  let session: Session | undefined = loadSession(storage);
  let uiLang: UiLanguagePref = langStorage ? loadUiLang(langStorage) : 'auto';
  let tr: AppTranslator = translatorFor(uiLang, languages);
  /** Écran affiché : sert à le reconstruire quand la langue de l'interface change. */
  let screen: 'login' | 'main' | 'reader' = 'login';
  /** Texte d'erreur (clé) affiché sur l'écran de connexion, pour le traduire au changement de langue. */
  let loginMessageKey: MessageKey | undefined;
  let targetLang: TargetLanguageCode = DEFAULT_TARGET_LANGUAGE;
  /** Vrai une fois /me/preferences lue ; sinon on n'envoie pas de langue et le serveur applique celle du compte. */
  let prefsLoaded = false;
  let quota: QuotaStatus | undefined;
  let overlay: OverlayView | undefined;
  let objectUrl: string | undefined;
  /** Lecteur de fichier (CBZ, PDF, images) ouvert, le cas échéant. */
  let reader: ReaderView | undefined;
  /** Langue source choisie en dernier : le lecteur de fichiers la reprend. */
  let lastSourceLang: SourceLang = 'ja';

  const client = (): ApiClient =>
    new ApiClient({ baseUrl: apiUrl, token: session?.token, ...(fetchImpl ? { fetch: fetchImpl } : {}) });

  const releaseImage = (): void => {
    overlay?.destroy();
    overlay = undefined;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  };

  let firstMount = true;
  const mount = (...nodes: Node[]): void => {
    root.replaceChildren(...nodes);
    // Au chargement, le focus reste au début de la page (lien d'évitement en premier) ; ensuite, il suit le changement d'écran.
    if (!firstMount) document.querySelector<HTMLElement>('main h1')?.focus();
    firstMount = false;
  };

  /** Textes de la page elle-même (titre, lien d'évitement, langue du document). */
  const applyPageTexts = (): void => {
    applyI18n(document, tr);
    document.title = tr.t('mobile.title', { brand: PRODUCT_NAME });
  };

  /** Sélecteur « Langue de l'interface » : change la langue sans recharger la page ni perdre la session. */
  const languageSelector = (): HTMLElement => {
    const select = h(
      'select',
      { id: 'ui-lang', name: 'ui-lang' },
      h('option', { value: 'auto' }, tr.t('uiLang.auto')),
      h('option', { value: 'fr' }, tr.t('uiLang.fr')),
      h('option', { value: 'en' }, tr.t('uiLang.en')),
    );
    select.value = uiLang;
    select.addEventListener('change', () => {
      if (!isUiLanguagePref(select.value)) return;
      uiLang = select.value;
      if (langStorage) saveUiLang(langStorage, uiLang);
      tr = translatorFor(uiLang, languages);
      applyPageTexts();
      if (screen === 'main') mountMain();
      else showLogin(loginMessageKey ? tr.t(loginMessageKey) : undefined);
      document.getElementById('ui-lang')?.focus();
    });
    return h('div', { class: 'field lang' }, h('label', { for: 'ui-lang' }, tr.t('uiLang.label')), select);
  };

  /** Panneau « Série » de l'écran principal (image choisie à la main). */
  let mainPanel: SeriesPanel | undefined;
  const closeReader = (): void => {
    mainPanel?.destroy();
    mainPanel = undefined;
    reader?.destroy();
    reader = undefined;
  };

  /** Message d'état de l'écran affiché (zone `role=status`), pour les erreurs d'ouverture de fichier. */
  const report = (text: string): void => {
    const el = document.querySelector('main [role="status"]');
    if (el) el.textContent = text;
  };

  /** Ouvre des fichiers de l'utilisateur (CBZ, ZIP, PDF, images) : lecture locale, aucun envoi tant qu'on ne traduit pas. */
  const openFromFiles = async (files: File[]): Promise<void> => {
    if (files.length === 0 || (screen !== 'main' && screen !== 'reader')) return;
    report(tr.t('files.opening'));
    let doc: OpenedDocument;
    try {
      doc = await openFiles(files);
    } catch (e) {
      report(errorText(e, tr));
      return;
    }
    closeReader();
    releaseImage();
    screen = 'reader';
    reader = mountReader({
      doc,
      tr,
      client,
      sourceLangs: SOURCE_LANGS,
      initialSourceLang: lastSourceLang,
      targetLang: () => (prefsLoaded ? targetLang : undefined),
      onQuota: (q) => {
        quota = q;
      },
      onUnauthorized: (message) => logout(message),
      onClose: () => mountMain(),
      series: mountSeriesPanel({
        tr,
        client,
        storage: langStorage,
        fileName: doc.name || 'images',
        memoryLang: () => targetLang,
        onUnauthorized: (message) => logout(message),
        idPrefix: 'reader',
      }),
      storage: langStorage,
    });
    mount(reader.element);
  };

  // Glisser-déposer : sur l'écran principal et dans le lecteur, partout dans la page.
  root.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    root.classList.add('dragging');
  });
  root.addEventListener('dragleave', (ev) => {
    if (ev.target === root || !root.contains(ev.relatedTarget as Node | null)) root.classList.remove('dragging');
  });
  root.addEventListener('drop', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    root.classList.remove('dragging');
    void openFromFiles(Array.from(ev.dataTransfer.files));
  });

  const logout = (message?: string): void => {
    closeReader();
    releaseImage();
    const token = session?.token;
    session = undefined;
    quota = undefined;
    prefsLoaded = false;
    clearSession(storage);
    // Révocation côté serveur : au mieux, sans bloquer l'interface.
    if (token) void new ApiClient({ baseUrl: apiUrl, token, ...(fetchImpl ? { fetch: fetchImpl } : {}) }).logout().catch(() => undefined);
    showLogin(message);
  };

  function showLogin(message?: string): void {
    screen = 'login';
    loginMessageKey = undefined;
    const error = h('p', { class: 'error', role: 'alert', id: 'login-error' }, message ?? '');
    const email = h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'username', required: true, 'aria-describedby': 'login-error' });
    const password = h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true, 'aria-describedby': 'login-error' });
    const submit = h('button', { type: 'submit', class: 'primary' }, tr.t('common.login'));
    const form = h(
      'form',
      { novalidate: true },
      h('div', { class: 'field' }, h('label', { for: 'email' }, tr.t('mobile.login.email')), email),
      h('div', { class: 'field' }, h('label', { for: 'password' }, tr.t('common.password')), password),
      error,
      submit,
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!email.value.trim() || !password.value) {
        loginMessageKey = 'mobile.login.missing';
        error.textContent = tr.t(loginMessageKey);
        return;
      }
      submit.disabled = true;
      error.textContent = '';
      void (async () => {
        try {
          const res = await new ApiClient({ baseUrl: apiUrl, ...(fetchImpl ? { fetch: fetchImpl } : {}) }).login(email.value.trim(), password.value);
          session = { token: res.token, email: res.user.email };
          saveSession(storage, session);
          await showMain();
        } catch (e) {
          loginMessageKey = e instanceof ApiError && e.status === 401 ? 'mobile.login.invalid' : undefined;
          error.textContent = loginMessageKey ? tr.t(loginMessageKey) : describeError(e, tr).message;
          submit.disabled = false;
        }
      })();
    });
    mount(
      h(
        'main',
        { id: 'main' },
        h('h1', { tabindex: '-1' }, PRODUCT_NAME),
        h('p', { class: 'lead' }, tr.t('mobile.login.lead')),
        form,
        languageSelector(),
      ),
    );
  }

  async function showMain(): Promise<void> {
    mountMain();
    try {
      targetLang = (await client().preferences()).targetLanguage;
      prefsLoaded = true;
      // Mise à jour en place : ne jamais reconstruire l'écran (une image déjà choisie serait perdue).
      const el = document.querySelector('[data-testid="target-lang"]');
      if (el) el.textContent = languageLabel(targetLang, tr);
    } catch (e) {
      const d = describeError(e, tr);
      if (d.unauthorized) return logout(d.message);
    }
  }

  function mountMain(): void {
    screen = 'main';
    closeReader();
    releaseImage();
    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const sourceLang = h(
      'select',
      { id: 'source-lang', name: 'source-lang' },
      ...SOURCE_LANGS.map(([code, key]) => h('option', { value: code }, tr.t(key))),
    );
    const results = h('section', { 'aria-label': tr.t('mobile.results'), class: 'results' });
    const translateBtn = h('button', { type: 'button', class: 'primary', disabled: true }, tr.t('mobile.translate'));
    const preview = h('div', { class: 'stage', hidden: true });
    let loaded: LoadedImage | undefined;
    // Série et chapitre : mémorisés par nom d'image choisie ; la série part avec la traduction (glossaire, personnages).
    const seriesPanel: SeriesPanel = mountSeriesPanel({
      tr,
      client,
      storage: langStorage,
      fileName: '',
      memoryLang: () => targetLang,
      onUnauthorized: (message) => logout(message),
      idPrefix: 'main',
    });
    mainPanel = seriesPanel;

    const setStatus = (text: string): void => {
      status.textContent = text;
    };

    const pick = async (file: File | undefined): Promise<void> => {
      if (!file) return;
      releaseImage();
      loaded = undefined;
      seriesPanel.setFile(file.name || 'image');
      results.replaceChildren();
      translateBtn.disabled = true;
      preview.hidden = true;
      setStatus(tr.t('mobile.preparing'));
      try {
        loaded = await loadPickedImage(file);
      } catch (e) {
        setStatus(e instanceof Error ? errorText(e, tr) : tr.t('mobile.file.unreadable'));
        return;
      }
      objectUrl = URL.createObjectURL(loaded.displayBlob);
      const img = h('img', { src: objectUrl, alt: tr.t('mobile.imageAlt'), class: 'page' });
      preview.replaceChildren(img);
      preview.hidden = false;
      translateBtn.disabled = false;
      if (loaded.input.kind === 'strip') {
        const { tiles, plan } = loaded.input.strip;
        setStatus(tr.t('mobile.stripReady', { tiles: tiles.length }) + (plan.truncated ? ` ${tr.t('mobile.stripTruncated')}` : ''));
      } else {
        const { sentSize, originalSize, resized } = loaded.input.prepared;
        setStatus(
          resized
            ? tr.t('mobile.imageReadyResized', {
                from: `${originalSize.width}×${originalSize.height}`,
                to: `${sentSize.width}×${sentSize.height}`,
              })
            : tr.t('mobile.imageReady'),
        );
      }
      translateBtn.focus();
    };

    const input = (id: string, capture: boolean): HTMLInputElement => {
      const el = h('input', { id, type: 'file', accept: 'image/*', class: 'file', ...(capture ? { capture: 'environment' } : {}) });
      el.addEventListener('change', () => {
        void pick(el.files?.[0]);
        el.value = '';
      });
      return el;
    };
    sourceLang.value = lastSourceLang;
    sourceLang.addEventListener('change', () => {
      lastSourceLang = sourceLang.value as SourceLang;
    });
    const filesInput = h('input', { id: 'file-open', type: 'file', multiple: true, accept: '.cbz,.zip,.pdf,.cbr,.rar,image/*', class: 'file' });
    filesInput.addEventListener('change', () => {
      const files = Array.from(filesInput.files ?? []);
      filesInput.value = '';
      void openFromFiles(files);
    });
    const galleryInput = input('file-gallery', false);
    const cameraInput = input('file-camera', true);

    translateBtn.addEventListener('click', () => {
      const current = loaded;
      if (!current) return;
      translateBtn.disabled = true;
      setStatus(tr.t('mobile.translating'));
      void (async () => {
        try {
          const res = await translatePrepared(
            client(),
            current.input,
            { sourceLang: sourceLang.value as SourceLang, ...(prefsLoaded ? { targetLang } : {}), ...seriesRequestFields(seriesPanel.current()) },
            (done, total) => setStatus(tr.t('mobile.translatingTile', { done: Math.min(done + 1, total), total })),
          );
          if (res.error !== undefined && res.bubbles.length === 0) throw res.error;
          if (res.quota) quota = res.quota;
          await showResult(res.bubbles, current);
          const n = res.bubbles.length;
          const partial = res.error !== undefined ? ` ${describeError(res.error, tr).message} ${tr.t('mobile.partial')}` : '';
          const tail = res.truncated ? ` ${tr.t('content.truncated')}` : '';
          setStatus(`${tr.tn('mobile.translated', n)}${quota ? ` ${quotaSummary(quota, tr)}.` : ''}${partial}${tail}`);
          if (quota) quotaLine.textContent = quotaSummary(quota, tr);
        } catch (e) {
          const d = describeError(e, tr);
          if (d.unauthorized) return logout(d.message);
          setStatus(d.message);
          translateBtn.disabled = false;
        }
      })();
    });

    const showResult = async (bubbles: readonly Bubble[], current: LoadedImage): Promise<void> => {
      const img = preview.querySelector('img');
      if (!img) return;
      overlay?.destroy();
      let bitmap: ImageBitmap | undefined;
      try {
        bitmap = await createImageBitmap(current.displayBlob);
      } catch {
        bitmap = undefined; // sans source, le nettoyage suppose un fond blanc
      }
      img.alt = tr.t('mobile.resultAlt');
      overlay = mountOverlay(preview, img, bubbles, bitmap);
      const toggle = h('button', { type: 'button', 'aria-pressed': 'false', class: 'secondary' }, tr.t('mobile.hideTranslation'));
      let hidden = false;
      toggle.addEventListener('click', () => {
        hidden = !hidden;
        overlay?.setHidden(hidden);
        toggle.textContent = hidden ? tr.t('mobile.showTranslation') : tr.t('mobile.hideTranslation');
        toggle.setAttribute('aria-pressed', String(hidden));
      });
      const again = h('button', { type: 'button', class: 'secondary' }, tr.t('mobile.newImage'));
      again.addEventListener('click', () => mountMain());
      results.replaceChildren(h('div', { class: 'actions' }, toggle, again));
    };

    const logoutBtn = h('button', { type: 'button', class: 'link' }, tr.t('common.logout'));
    logoutBtn.addEventListener('click', () => logout());
    const quotaLine = h('span', { class: 'quota' }, quota ? quotaSummary(quota, tr) : '');

    mount(
      h(
        'main',
        { id: 'main' },
        h(
          'header',
          { class: 'bar' },
          h('h1', { tabindex: '-1' }, tr.t('mobile.heading')),
          h('p', { class: 'account' }, `${session?.email ?? ''} `, logoutBtn),
        ),
        h('p', { class: 'notice' }, h('strong', {}, tr.t('mobile.notice.lead')), tr.t('mobile.notice.body', { rights: tr.t('mobile.rights') })),
        h('p', { class: 'meta' }, tr.t('mobile.targetLang'), h('strong', { 'data-testid': 'target-lang' }, languageLabel(targetLang, tr)), ' · ', quotaLine),
        h('div', { class: 'field' }, h('label', { for: 'source-lang' }, tr.t('mobile.sourceLang')), sourceLang),
        h(
          'div',
          { class: 'pickers' },
          h('label', { class: 'button secondary' }, tr.t('mobile.pick'), galleryInput),
          h('label', { class: 'button secondary' }, tr.t('mobile.camera'), cameraInput),
        ),
        seriesPanel.element,
        translateBtn,
        status,
        preview,
        results,
        h(
          'section',
          { class: 'files', 'aria-label': tr.t('files.dropAria') },
          h('p', { class: 'notice' }, h('strong', {}, tr.t('files.legal'))),
          h('label', { class: 'button secondary' }, tr.t('files.open'), filesInput),
          h('p', { class: 'meta' }, tr.t('files.drop')),
          h('p', { class: 'meta' }, tr.t('files.privacy')),
        ),
        languageSelector(),
      ),
    );
  }

  applyPageTexts();
  if (session) void showMain();
  else showLogin();
}
