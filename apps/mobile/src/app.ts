import { DEFAULT_TARGET_LANGUAGE, PRODUCT_NAME } from '@manga/shared';
import type { Bubble, QuotaStatus, TargetLanguageCode } from '@manga/shared';
import { ApiClient, ApiError } from '@manga/client-core';
import { clearSession, loadSession, saveSession } from './session.js';
import type { Session } from './session.js';
import { RIGHTS_NOTICE, describeError, languageLabel, quotaSummary } from './logic.js';
import { loadPickedImage } from './image-io.js';
import { translatePrepared } from './strip.js';
import type { LoadedImage } from './image-io.js';
import { mountOverlay } from './overlay-view.js';
import type { OverlayView } from './overlay-view.js';

const SOURCE_LANGS = [
  ['ja', 'Japonais'],
  ['ko', 'Coréen'],
  ['zh', 'Chinois'],
  ['en', 'Anglais'],
  ['fr', 'Français'],
] as const;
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
  fetch?: typeof fetch;
}

/** Application : écran de connexion, puis écran « Traduire une image » (choix, envoi, résultat superposé). */
export function startApp({ root, apiUrl, storage, fetch: fetchImpl }: AppOptions): void {
  let session: Session | undefined = loadSession(storage);
  let targetLang: TargetLanguageCode = DEFAULT_TARGET_LANGUAGE;
  /** Vrai une fois /me/preferences lue ; sinon on n'envoie pas de langue et le serveur applique celle du compte. */
  let prefsLoaded = false;
  let quota: QuotaStatus | undefined;
  let overlay: OverlayView | undefined;
  let objectUrl: string | undefined;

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

  const logout = (message?: string): void => {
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
    const error = h('p', { class: 'error', role: 'alert', id: 'login-error' }, message ?? '');
    const email = h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'username', required: true, 'aria-describedby': 'login-error' });
    const password = h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true, 'aria-describedby': 'login-error' });
    const submit = h('button', { type: 'submit', class: 'primary' }, 'Se connecter');
    const form = h(
      'form',
      { novalidate: true },
      h('div', { class: 'field' }, h('label', { for: 'email' }, 'Adresse e-mail'), email),
      h('div', { class: 'field' }, h('label', { for: 'password' }, 'Mot de passe'), password),
      error,
      submit,
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!email.value.trim() || !password.value) {
        error.textContent = 'Saisissez votre e-mail et votre mot de passe.';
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
          error.textContent = e instanceof ApiError && e.status === 401 ? 'E-mail ou mot de passe incorrect.' : describeError(e).message;
          submit.disabled = false;
        }
      })();
    });
    mount(
      h(
        'main',
        { id: 'main' },
        h('h1', { tabindex: '-1' }, PRODUCT_NAME),
        h('p', { class: 'lead' }, 'Connectez-vous avec votre compte pour traduire une image.'),
        form,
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
      if (el) el.textContent = languageLabel(targetLang);
    } catch (e) {
      const d = describeError(e);
      if (d.unauthorized) return logout(d.message);
    }
  }

  function mountMain(): void {
    releaseImage();
    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const sourceLang = h(
      'select',
      { id: 'source-lang', name: 'source-lang' },
      ...SOURCE_LANGS.map(([code, label]) => h('option', { value: code }, label)),
    );
    const results = h('section', { 'aria-label': 'Résultat', class: 'results' });
    const translateBtn = h('button', { type: 'button', class: 'primary', disabled: true }, 'Traduire');
    const preview = h('div', { class: 'stage', hidden: true });
    let loaded: LoadedImage | undefined;

    const setStatus = (text: string): void => {
      status.textContent = text;
    };

    const pick = async (file: File | undefined): Promise<void> => {
      if (!file) return;
      releaseImage();
      loaded = undefined;
      results.replaceChildren();
      translateBtn.disabled = true;
      preview.hidden = true;
      setStatus('Préparation de l’image…');
      try {
        loaded = await loadPickedImage(file);
      } catch (e) {
        setStatus(e instanceof Error ? e.message : 'Image illisible.');
        return;
      }
      objectUrl = URL.createObjectURL(loaded.displayBlob);
      const img = h('img', { src: objectUrl, alt: 'Image choisie, avant traduction', class: 'page' });
      preview.replaceChildren(img);
      preview.hidden = false;
      translateBtn.disabled = false;
      if (loaded.input.kind === 'strip') {
        const { tiles, plan } = loaded.input.strip;
        setStatus(
          `Bande verticale prête : ${tiles.length} tranches, soit ${tiles.length} pages du quota.` +
            (plan.truncated ? ' Bande trop longue : la fin ne sera pas traduite.' : ''),
        );
      } else {
        const { sentSize, originalSize, resized } = loaded.input.prepared;
        setStatus(resized ? `Image prête (réduite de ${originalSize.width}×${originalSize.height} à ${sentSize.width}×${sentSize.height}).` : 'Image prête.');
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
    const galleryInput = input('file-gallery', false);
    const cameraInput = input('file-camera', true);

    translateBtn.addEventListener('click', () => {
      const current = loaded;
      if (!current) return;
      translateBtn.disabled = true;
      setStatus('Traduction en cours…');
      void (async () => {
        try {
          const res = await translatePrepared(
            client(),
            current.input,
            { sourceLang: sourceLang.value as SourceLang, ...(prefsLoaded ? { targetLang } : {}) },
            (done, total) => setStatus(`Traduction en cours… (tranche ${Math.min(done + 1, total)}/${total})`),
          );
          if (res.error !== undefined && res.bubbles.length === 0) throw res.error;
          if (res.quota) quota = res.quota;
          await showResult(res.bubbles, current);
          const n = res.bubbles.length;
          const partial = res.error !== undefined ? ` ${describeError(res.error).message} Les tranches suivantes n’ont pas été envoyées.` : '';
          const tail = res.truncated ? ' Bande trop longue : la fin n’est pas traduite.' : '';
          setStatus(`${n} bulle${n > 1 ? 's' : ''} traduite${n > 1 ? 's' : ''}.${quota ? ` ${quotaSummary(quota)}.` : ''}${partial}${tail}`);
          if (quota) quotaLine.textContent = quotaSummary(quota);
        } catch (e) {
          const d = describeError(e);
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
      img.alt = 'Page traduite : le texte des bulles est lisible ci-dessous';
      overlay = mountOverlay(preview, img, bubbles, bitmap);
      const toggle = h('button', { type: 'button', 'aria-pressed': 'false', class: 'secondary' }, 'Masquer la traduction');
      let hidden = false;
      toggle.addEventListener('click', () => {
        hidden = !hidden;
        overlay?.setHidden(hidden);
        toggle.textContent = hidden ? 'Afficher la traduction' : 'Masquer la traduction';
        toggle.setAttribute('aria-pressed', String(hidden));
      });
      const again = h('button', { type: 'button', class: 'secondary' }, 'Nouvelle image');
      again.addEventListener('click', () => mountMain());
      results.replaceChildren(h('div', { class: 'actions' }, toggle, again));
    };

    const logoutBtn = h('button', { type: 'button', class: 'link' }, 'Se déconnecter');
    logoutBtn.addEventListener('click', () => logout());
    const quotaLine = h('span', { class: 'quota' }, quota ? quotaSummary(quota) : '');

    mount(
      h(
        'main',
        { id: 'main' },
        h(
          'header',
          { class: 'bar' },
          h('h1', { tabindex: '-1' }, 'Traduire une image'),
          h('p', { class: 'account' }, `${session?.email ?? ''} `, logoutBtn),
        ),
        h('p', { class: 'notice' }, h('strong', {}, 'Important : '), `traitez ${RIGHTS_NOTICE}.`),
        h('p', { class: 'meta' }, 'Langue cible : ', h('strong', { 'data-testid': 'target-lang' }, languageLabel(targetLang)), ' · ', quotaLine),
        h('div', { class: 'field' }, h('label', { for: 'source-lang' }, "Langue de l'image"), sourceLang),
        h(
          'div',
          { class: 'pickers' },
          h('label', { class: 'button secondary' }, 'Choisir une image', galleryInput),
          h('label', { class: 'button secondary' }, 'Photographier', cameraInput),
        ),
        translateBtn,
        status,
        preview,
        results,
      ),
    );
  }

  if (session) void showMain();
  else showLogin();
}
