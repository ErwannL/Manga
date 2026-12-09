import {
  BETA_LANGUAGE_WARNING,
  READING_MODES,
  TARGET_LANGUAGE_GROUP_LABELS,
  groupTargetLanguages,
  isTargetLanguage,
  targetLanguageInfo,
  targetLanguageOptionText,
} from '@manga/shared';
import { ApiClient, ApiError } from '@manga/client-core';
import { hostPermissionPattern, normalizeApiUrl } from '@manga/client-core';
import type { SimpleReply } from '../messages.js';
import { getEmail, getSettings, getToken, saveSettings, setSession } from '../settings.js';
import { clearLocalReadingData } from '../local-data.js';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} introuvable`);
  return el as T;
};

const message = $('message');
const say = (text: string, isError = false): void => {
  message.textContent = text;
  message.classList.toggle('error', isError);
};
const errorText = (e: unknown): string => (e instanceof ApiError || e instanceof Error ? e.message : 'Erreur inattendue');

/** Sélecteur de langue cible : « Recommandées » (fr, en) puis « Bêta », comme sur le site. */
function fillLanguageSelect(): void {
  const select = $<HTMLSelectElement>('target-lang');
  const groups = groupTargetLanguages();
  for (const [key, list] of [['recommended', groups.recommended], ['beta', groups.beta]] as const) {
    const group = document.createElement('optgroup');
    group.label = TARGET_LANGUAGE_GROUP_LABELS[key];
    for (const l of list) group.append(new Option(targetLanguageOptionText(l), l.code));
    select.append(group);
  }
}

/** Avertissement (aria-live) quand une langue bêta est sélectionnée. */
function showLanguageWarning(code: string): void {
  const warning = $('lang-warning');
  const beta = targetLanguageInfo(code)?.tier === 'beta';
  warning.textContent = beta ? BETA_LANGUAGE_WARNING : '';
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

async function refreshQuota(apiUrl: string, token: string): Promise<void> {
  const quotaEl = $('quota');
  try {
    const q = await new ApiClient({ baseUrl: apiUrl, token }).usage();
    quotaEl.textContent = `Quota : ${q.pagesRemaining} page(s) restante(s) sur ${q.pagesPerPeriod} (plan ${q.plan}), crédits : ${q.credits}`;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await setSession(undefined);
      await render();
      say('Session expirée, reconnectez-vous', true);
      return;
    }
    quotaEl.textContent = `Quota indisponible : ${errorText(e)}`;
  }
}

/** Remplit le sélecteur de série (séries accessibles) ; une série devenue inaccessible est désélectionnée. */
async function refreshSeries(apiUrl: string, token: string, selected: string | undefined): Promise<void> {
  const select = $<HTMLSelectElement>('series');
  try {
    const list = await new ApiClient({ baseUrl: apiUrl, token }).listSeries();
    select.replaceChildren(new Option('Aucune série', ''));
    for (const s of list) select.append(new Option(s.name, s.id));
    if (selected !== undefined && !list.some((s) => s.id === selected)) await saveSettings({ seriesId: undefined });
    select.value = selected !== undefined && list.some((s) => s.id === selected) ? selected : '';
  } catch {
    select.value = selected ?? ''; // API injoignable : on garde le choix enregistré
  }
}

async function render(): Promise<void> {
  const [settings, token, email] = await Promise.all([getSettings(), getToken(), getEmail()]);
  $<HTMLInputElement>('api-url').value = settings.apiUrl;
  $<HTMLSelectElement>('target-lang').value = settings.targetLang;
  $<HTMLSelectElement>('reading-mode').value = settings.readingMode;
  showLanguageWarning(settings.targetLang);
  const loggedIn = token !== undefined;
  $('login-view').hidden = loggedIn;
  $('main-view').hidden = !loggedIn;
  if (loggedIn) {
    $('user-email').textContent = email ?? '';
    await refreshQuota(settings.apiUrl, token);
    await syncLanguage(settings.apiUrl, token);
    await refreshSeries(settings.apiUrl, token, settings.seriesId);
  }
}

$<HTMLFormElement>('login-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  void (async () => {
    say('Connexion…');
    try {
      const { apiUrl } = await getSettings();
      if (!(await ensureHostAccess(apiUrl))) throw new Error("Accès à l'API refusé");
      const email = $<HTMLInputElement>('email').value.trim();
      const res = await new ApiClient({ baseUrl: apiUrl }).login(email, $<HTMLInputElement>('password').value);
      await setSession({ token: res.token, email: res.user.email });
      $<HTMLInputElement>('password').value = '';
      say('');
      await render();
    } catch (e) {
      say(errorText(e), true);
    }
  })();
});

$<HTMLFormElement>('settings-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  void (async () => {
    try {
      const apiUrl = normalizeApiUrl($<HTMLInputElement>('api-url').value);
      if (!(await ensureHostAccess(apiUrl))) throw new Error("Accès à l'API refusé");
      await saveSettings({ apiUrl });
      // Un jeton émis par une autre API n'est pas valable ici.
      await setSession(undefined);
      say('URL enregistrée, reconnectez-vous');
      await render();
    } catch (e) {
      say(errorText(e), true);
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
      say('Langue enregistrée sur votre compte');
    } catch (e) {
      say(`Langue appliquée sur ce navigateur seulement : ${errorText(e)}`, true);
    }
  })();
});

$<HTMLSelectElement>('reading-mode').addEventListener('change', (ev) => {
  const value = (ev.target as HTMLSelectElement).value;
  const mode = READING_MODES.find((m) => m === value);
  if (mode) void saveSettings({ readingMode: mode });
});

$<HTMLSelectElement>('series').addEventListener('change', (ev) => {
  const value = (ev.target as HTMLSelectElement).value;
  void saveSettings({ seriesId: value === '' ? undefined : value });
});

$('clear-cache').addEventListener('click', () => {
  void (async () => {
    try {
      await clearLocalReadingData();
      say('Cache local vidé');
    } catch {
      say('Impossible de vider le cache', true);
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

$('select-image').addEventListener('click', () => {
  void (async () => {
    // Quand la popup est ouverte dans un onglet (tests), `tabId` peut être passé en paramètre d'URL.
    const forced = Number(new URLSearchParams(location.search).get('tabId'));
    const tabId = Number.isInteger(forced) && forced > 0 ? forced : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    if (tabId === undefined) return say('Aucun onglet actif', true);
    const reply = (await chrome.runtime.sendMessage({ type: 'start-selection', tabId })) as SimpleReply | undefined;
    if (reply?.ok) window.close();
    else say(reply?.message ?? 'Échec', true);
  })();
});

fillLanguageSelect();
void render();
