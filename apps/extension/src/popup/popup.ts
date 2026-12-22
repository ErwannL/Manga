import {
  LANGUAGE_MESSAGES,
  READING_MODES,
  groupTargetLanguages,
  isTargetLanguage,
  isAnthropicKeyFormat,
  isUiLanguagePref,
  maskAnthropicKey,
  targetLanguageInfo,
  targetLanguageOptionText,
} from '@manga/shared';
import { ApiClient, ApiError, applyI18n, errorText, frTranslator, translatorFor } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';
import { DEFAULT_API_URL, hostPermissionPattern, normalizeApiUrl } from '@manga/client-core';
import type { SimpleReply } from '../messages.js';
import { getAnthropicKey, getEmail, getSettings, getToken, saveSettings, setAnthropicKey, setSession } from '../settings.js';
import { imageOriginsToRequest, requestImageAccess } from '../image-access.js';
import { clearLocalReadingData, countCachedPages } from '../local-data.js';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} introuvable`);
  return el as T;
};

/** Traducteur courant (réglage « Langue de l'interface ») ; remplacé par `applyLanguage`. */
let tr: AppTranslator = frTranslator;

const message = $('message');
const say = (text: string, isError = false): void => {
  message.textContent = text;
  message.classList.toggle('error', isError);
};
const failText = (e: unknown): string => errorText(e, tr);

/**
 * API injoignable alors que l'URL des Paramètres n'est pas celle du build (par exemple `http://localhost:3000` restée
 * d'une ancienne version) : le message rappelle l'URL utilisée et l'URL attendue, pour corriger sans aide.
 */
const loginFailText = (e: unknown, apiUrl: string | undefined): string => {
  const text = failText(e);
  if (!(e instanceof ApiError) || e.code !== 'NETWORK' || apiUrl === undefined || apiUrl === DEFAULT_API_URL) return text;
  return `${text}. ${tr.t('popup.apiUrlHint', { url: apiUrl, expected: DEFAULT_API_URL })}`;
};

/** Sélecteur de langue cible : « Recommandées » (fr, en) puis « Bêta », comme sur le site. Reconstruit au changement de langue de l'interface. */
function fillLanguageSelect(): void {
  const select = $<HTMLSelectElement>('target-lang');
  const current = select.value;
  select.replaceChildren();
  const groups = groupTargetLanguages();
  const messages = LANGUAGE_MESSAGES[tr.locale];
  for (const [label, list] of [[messages.groupRecommended, groups.recommended], [messages.groupBeta, groups.beta]] as const) {
    const group = document.createElement('optgroup');
    group.label = label;
    for (const l of list) group.append(new Option(targetLanguageOptionText(l, tr.locale), l.code));
    select.append(group);
  }
  if (current) select.value = current;
}

/** Avertissement (aria-live) quand une langue bêta est sélectionnée. */
function showLanguageWarning(code: string): void {
  const warning = $('lang-warning');
  const beta = targetLanguageInfo(code)?.tier === 'beta';
  warning.textContent = beta ? LANGUAGE_MESSAGES[tr.locale].betaWarning : '';
  warning.hidden = !beta;
}

/** Le compte fait foi : on lit la préférence au chargement et on l'applique au réglage local (et donc à la clé de cache). */
async function syncLanguage(apiUrl: string, token: string): Promise<void> {
  try {
    const { targetLanguage } = await new ApiClient({ baseUrl: apiUrl, token }).preferences();
    await saveSettings({ targetLang: targetLanguage });
    $<HTMLSelectElement>('target-lang').value = targetLanguage;
    showLanguageWarning(targetLanguage);
  } catch {
    /* API injoignable ou ancienne version : on garde le réglage local */
  }
}

/** Demande (au clic de l'utilisateur) l'accès à l'hôte de l'API s'il n'est pas déjà couvert. */
async function ensureHostAccess(apiUrl: string): Promise<boolean> {
  const origins = [hostPermissionPattern(apiUrl)];
  if (await chrome.permissions.contains({ origins })) return true;
  return chrome.permissions.request({ origins });
}

/**
 * Bloc « Ma clé Anthropic » : état masqué (jamais la clé entière), bouton « Retirer » si une clé est enregistrée, lien
 * vers le guide du site (même origine que l'API en production).
 */
function renderKey(key: string | undefined, apiUrl: string): void {
  const status = $('key-status');
  status.textContent = key ? tr.t('popup.key.current', { masked: maskAnthropicKey(key) }) : tr.t('popup.key.none');
  status.className = key ? 'ok' : 'missing';
  $('remove-key').hidden = key === undefined;
  // Sans clé, il faut d'abord en mettre une ; ensuite, « Traduire toute la page » passe en tête.
  const [main, block] = [$('main-view'), $('key-view')];
  if (key !== undefined && main.nextElementSibling !== block) main.after(block);
  else if (key === undefined && block.nextElementSibling !== main) main.before(block);
  const guide = tr.locale === 'en' ? '/en/download/#anthropic-key' : '/telechargement/#anthropic-key';
  $<HTMLAnchorElement>('key-howto').href = `${apiUrl}${guide}`;
}

async function refreshQuota(apiUrl: string, token: string, ownKey = false): Promise<void> {
  const quotaEl = $('quota');
  // Avec sa propre clé, rien n'est décompté : le quota du compte ne concerne pas ces traductions.
  if (ownKey) {
    quotaEl.textContent = tr.t('popup.quota.ownKey');
    return;
  }
  try {
    const q = await new ApiClient({ baseUrl: apiUrl, token }).usage();
    quotaEl.textContent = tr.t('popup.quota.summary', { remaining: q.pagesRemaining, total: q.pagesPerPeriod, plan: q.plan, credits: q.credits });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await setSession(undefined);
      await render();
      say(tr.t('popup.sessionExpired'), true);
      return;
    }
    quotaEl.textContent = tr.t('popup.quota.unavailable', { error: failText(e) });
  }
}

/** Remplit le sélecteur de série (séries accessibles) ; une série devenue inaccessible est désélectionnée. */
async function refreshSeries(apiUrl: string, token: string, selected: string | undefined): Promise<void> {
  const select = $<HTMLSelectElement>('series');
  try {
    const list = await new ApiClient({ baseUrl: apiUrl, token }).listSeries();
    select.replaceChildren(new Option(tr.t('popup.series.none'), ''));
    for (const s of list) select.append(new Option(s.name, s.id));
    if (selected !== undefined && !list.some((s) => s.id === selected)) await saveSettings({ seriesId: undefined });
    select.value = selected !== undefined && list.some((s) => s.id === selected) ? selected : '';
  } catch {
    select.value = selected ?? ''; // API injoignable : on garde le choix enregistré
  }
}

/** Applique la langue de l'interface (réglage `auto`, `fr` ou `en`) aux textes statiques et aux listes remplies par script. */
function applyLanguage(pref: unknown): void {
  tr = translatorFor(pref);
  applyI18n(document, tr);
  $<HTMLSelectElement>('ui-lang').value = isUiLanguagePref(pref) ? pref : 'auto';
  fillLanguageSelect();
}

async function render(): Promise<void> {
  const [settings, token, email, anthropicKey] = await Promise.all([getSettings(), getToken(), getEmail(), getAnthropicKey()]);
  applyLanguage(settings.uiLang);
  $<HTMLInputElement>('api-url').value = settings.apiUrl;
  $<HTMLSelectElement>('target-lang').value = settings.targetLang;
  $<HTMLSelectElement>('reading-mode').value = settings.readingMode;
  showLanguageWarning(settings.targetLang);
  $<HTMLInputElement>('eco-mode').checked = settings.ecoMode;
  const loggedIn = token !== undefined;
  $('login-view').hidden = loggedIn;
  $('main-view').hidden = !loggedIn;
  $('key-view').hidden = !loggedIn;
  renderKey(anthropicKey, settings.apiUrl);
  if (loggedIn) {
    void prepareImageAccess();
    $('user-email').textContent = email ?? '';
    await refreshQuota(settings.apiUrl, token, anthropicKey !== undefined);
    await syncLanguage(settings.apiUrl, token);
    await refreshSeries(settings.apiUrl, token, settings.seriesId);
  }
}

$<HTMLFormElement>('login-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  void (async () => {
    say(tr.t('popup.signingIn'));
    let apiUrl: string | undefined;
    try {
      ({ apiUrl } = await getSettings());
      if (!(await ensureHostAccess(apiUrl))) throw new Error(tr.t('popup.apiAccessDenied'));
      const email = $<HTMLInputElement>('email').value.trim();
      const res = await new ApiClient({ baseUrl: apiUrl }).login(email, $<HTMLInputElement>('password').value);
      await setSession({ token: res.token, email: res.user.email });
      $<HTMLInputElement>('password').value = '';
      say('');
      await render();
    } catch (e) {
      say(loginFailText(e, apiUrl), true);
    }
  })();
});

$<HTMLFormElement>('key-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  void (async () => {
    const input = $<HTMLInputElement>('anthropic-key');
    const value = input.value.trim();
    if (!isAnthropicKeyFormat(value)) return say(tr.t('popup.key.invalid'), true);
    await setAnthropicKey(value);
    input.value = '';
    await render();
    say(tr.t('popup.key.saved'));
  })();
});

$('remove-key').addEventListener('click', () => {
  void (async () => {
    await setAnthropicKey(undefined);
    await render();
    say(tr.t('popup.key.removed'));
  })();
});

$<HTMLFormElement>('settings-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  void (async () => {
    try {
      const apiUrl = normalizeApiUrl($<HTMLInputElement>('api-url').value);
      if (!(await ensureHostAccess(apiUrl))) throw new Error(tr.t('popup.apiAccessDenied'));
      await saveSettings({ apiUrl });
      // Un jeton émis par une autre API n'est pas valable ici.
      await setSession(undefined);
      say(tr.t('popup.urlSaved'));
      await render();
    } catch (e) {
      say(failText(e), true);
    }
  })();
});

$<HTMLSelectElement>('target-lang').addEventListener('change', (ev) => {
  const value = (ev.target as HTMLSelectElement).value;
  if (!isTargetLanguage(value)) return;
  showLanguageWarning(value);
  void (async () => {
    await saveSettings({ targetLang: value });
    const [{ apiUrl }, token] = await Promise.all([getSettings(), getToken()]);
    if (!token) return;
    try {
      await new ApiClient({ baseUrl: apiUrl, token }).setTargetLanguage(value);
      say(tr.t('popup.lang.saved'));
    } catch (e) {
      say(tr.t('popup.lang.localOnly', { error: failText(e) }), true);
    }
  })();
});

$<HTMLSelectElement>('reading-mode').addEventListener('change', (ev) => {
  const value = (ev.target as HTMLSelectElement).value;
  const mode = READING_MODES.find((m) => m === value);
  if (mode) void saveSettings({ readingMode: mode });
});

$<HTMLInputElement>('eco-mode').addEventListener('change', (ev) => {
  void saveSettings({ ecoMode: (ev.target as HTMLInputElement).checked });
});

$<HTMLSelectElement>('series').addEventListener('change', (ev) => {
  const value = (ev.target as HTMLSelectElement).value;
  void saveSettings({ seriesId: value === '' ? undefined : value });
});

$<HTMLSelectElement>('ui-lang').addEventListener('change', (ev) => {
  const value = (ev.target as HTMLSelectElement).value;
  if (!isUiLanguagePref(value)) return;
  void (async () => {
    await saveSettings({ uiLang: value });
    applyLanguage(value);
    void refreshCacheCount();
    // Les textes issus du compte (quota, série) sont reconstruits dans la nouvelle langue.
    await render();
  })();
});

/** « Pages en cache : N » ; en cas d'échec de lecture, on masque simplement le compteur. */
async function refreshCacheCount(): Promise<void> {
  const el = $('cache-count');
  try {
    el.textContent = tr.t('popup.cache.count', { n: await countCachedPages() });
  } catch {
    el.textContent = '';
  }
}
void refreshCacheCount();

$('clear-cache').addEventListener('click', () => {
  void (async () => {
    try {
      await clearLocalReadingData();
      say(tr.t('popup.cache.cleared'));
      await refreshCacheCount();
    } catch {
      say(tr.t('popup.cache.failed'), true);
    }
  })();
});

$('logout').addEventListener('click', () => {
  void (async () => {
    const [{ apiUrl }, token] = await Promise.all([getSettings(), getToken()]);
    if (token) await new ApiClient({ baseUrl: apiUrl, token }).logout().catch(() => undefined);
    await clearLocalReadingData().catch(() => undefined);
    await setSession(undefined);
    say('');
    await render();
  })();
});

/** Onglet à traduire. Quand la popup est ouverte dans un onglet (tests), `tabId` peut être passé en paramètre d'URL. */
async function targetTab(): Promise<number | undefined> {
  const forced = Number(new URLSearchParams(location.search).get('tabId'));
  if (Number.isInteger(forced) && forced > 0) return forced;
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
}

async function launch(type: 'start-selection' | 'start-batch', tabId: number | undefined): Promise<void> {
  if (tabId === undefined) return say(tr.t('popup.noTab'), true);
  const reply = (await chrome.runtime.sendMessage({ type, tabId })) as SimpleReply | undefined;
  if (reply?.ok) window.close();
  else say(reply?.message ?? tr.t('popup.failed'), true);
}

/** Domaines d'images à demander au clic, cherchés dès l'ouverture : la question du navigateur doit partir dans le clic. */
let imageOrigins: string[] = [];
async function prepareImageAccess(): Promise<void> {
  const tabId = await targetTab().catch(() => undefined);
  imageOrigins = tabId === undefined ? [] : await imageOriginsToRequest(tabId);
  const hint = $('image-access');
  hint.textContent = imageOrigins.length > 0 ? tr.t('popup.imageAccess', { hosts: imageOrigins.map((o) => new URL(o).hostname).join(', ') }) : '';
  hint.hidden = imageOrigins.length === 0;
}

$('select-image').addEventListener('click', () => void targetTab().then((tabId) => launch('start-selection', tabId)));

$('translate-all').addEventListener('click', () => {
  void (async () => {
    const tabId = await targetTab();
    // Accordé ou refusé, la traduction part : sans accès, les images sont lues à l'écran.
    if (tabId !== undefined) await requestImageAccess(imageOrigins, tabId);
    await launch('start-batch', tabId);
  })();
});

applyLanguage(undefined); // première peinture selon la langue du navigateur ; `render` applique ensuite le réglage enregistré
void render();
