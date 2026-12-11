import { AccountClient, ApiError, isPaymentsDisabled, isServiceUnavailable } from '../lib/account';
import { buildBillingView } from '../lib/billing';
import { buildKeyRows, revokeConfirmMessage } from '../lib/api-keys';
import type { Usage } from '../lib/account';
import { LANGUAGE_MESSAGES, isApiErrorCode, isTargetLanguage, targetLanguageInfo } from '@manga/shared';
import { siteTranslator } from '../i18n';
import type { Lang } from '../i18n';
import type { BillingStatus } from '@manga/shared';
import { API_URL } from '../lib/config';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el as T;
}

export function initAccountPage(client = new AccountClient(API_URL)): void {
  // La langue de l'interface est celle de la page (`<html lang>`) : le même script sert /compte/ et /en/account/.
  const lang: Lang = document.documentElement.lang === 'en' ? 'en' : 'fr';
  const t = siteTranslator(lang);
  const status = byId('status');
  const guest = byId('guest');
  const member = byId('member');

  const say = (msg: string, kind: 'ok' | 'error' | '' = ''): void => {
    status.textContent = msg;
    status.className = `status ${kind}`.trim();
  };
  /** Aucune API derrière le site (pas encore déployée) : on le dit clairement et on bloque les formulaires, au lieu d'un « Erreur 404 ». */
  const closeAccounts = (): void => {
    say(t.t('account.error.unavailable'), 'error');
    for (const el of guest.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) el.disabled = true;
  };
  const fail = (err: unknown): void => {
    if (err instanceof ApiError) {
      // Les messages « réseau » et « CGU » sont produits côté client : on les traduit ; ceux de l'API sont traduits d'après leur code ; le message du serveur ne sert que pour un code inconnu.
      if (err.code === 'NETWORK') say(t.t('account.error.network'), 'error');
      else if (isServiceUnavailable(err)) closeAccounts();
      else if (err.code === 'TERMS_REQUIRED') say(t.t('account.error.terms'), 'error');
      else if (isApiErrorCode(err.code)) say(t.t(`account.apiErr.${err.code}`), 'error');
      else say(err.message, 'error');
    } else say(t.t('account.error.generic'), 'error');
  };

  function renderUsage(usage: Usage): void {
    const q = usage.quota;
    byId('plan').textContent = q.plan;
    byId('quota-text').textContent = t.t('account.quota.text', { used: q.pagesUsed, total: q.pagesPerPeriod, remaining: q.pagesRemaining, credits: q.credits });
    const bar = byId<HTMLProgressElement>('quota-bar');
    bar.max = Math.max(q.pagesPerPeriod, 1);
    bar.value = Math.min(q.pagesUsed, bar.max);
  }

  // --- Langue de traduction : synchronisée avec le compte ; avertissement (aria-live) pour les langues bêta.
  const langSelect = byId<HTMLSelectElement>('target-language');
  const langWarning = byId('lang-warning');
  const showLanguageWarning = (code: string): void => {
    const beta = targetLanguageInfo(code)?.tier === 'beta';
    langWarning.textContent = beta ? LANGUAGE_MESSAGES[lang].betaWarning : '';
    langWarning.hidden = !beta;
  };
  byId<HTMLFormElement>('lang-form').addEventListener('submit', (e) => e.preventDefault());
  langSelect.addEventListener('change', () => {
    const code = langSelect.value;
    if (!isTargetLanguage(code)) return;
    showLanguageWarning(code);
    client
      .setTargetLanguage(code)
      .then(() => say(t.t('account.lang.saved'), 'ok'))
      .catch(fail);
  });
  async function renderLanguage(): Promise<void> {
    const { targetLanguage } = await client.preferences();
    langSelect.value = targetLanguage;
    showLanguageWarning(targetLanguage);
  }

  const packButtons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('button[data-pack]')];

  async function renderBilling(): Promise<void> {
    let status: BillingStatus | null = null;
    try {
      status = await client.billingStatus();
    } catch (err) {
      if (!isPaymentsDisabled(err)) throw err;
    }
    const view = buildBillingView(status, undefined, lang);
    byId('billing-msg').textContent = view.message;
    byId<HTMLButtonElement>('subscribe-monthly').disabled = !view.subscribe.monthly;
    byId<HTMLButtonElement>('subscribe-annual').disabled = !view.subscribe.annual;
    for (const b of packButtons()) b.disabled = !view.packs[b.dataset['pack'] ?? ''];
    byId('billing-portal').hidden = !view.canManage;
  }

  /** Redirige vers Stripe Checkout (le serveur choisit le prix ; aucun montant ne transite par le site). */
  const startCheckout = (input: Parameters<AccountClient['checkout']>[0]): void => {
    say(t.t('account.billing.redirect'));
    client
      .checkout(input)
      .then((url) => window.location.assign(url))
      .catch((err: unknown) => {
        if (isPaymentsDisabled(err)) {
          void renderBilling().catch(fail);
          say(t.t('account.billing.disabled'), 'error');
        } else fail(err);
      });
  };
  byId('subscribe-monthly').addEventListener('click', () => startCheckout({ kind: 'monthly' }));
  byId('subscribe-annual').addEventListener('click', () => startCheckout({ kind: 'annual' }));
  for (const b of packButtons()) b.addEventListener('click', () => startCheckout({ kind: 'credits', pack: b.dataset['pack'] ?? '' }));
  byId('billing-portal').addEventListener('click', () => {
    client
      .billingPortal()
      .then((url) => window.location.assign(url))
      .catch(fail);
  });

  // --- Clés d'API : le secret n'existe que dans le DOM, le temps de son unique affichage.
  const newKeyBox = byId('new-key');
  const newKeyValue = byId<HTMLInputElement>('new-key-value');

  function hideSecret(): void {
    newKeyValue.value = '';
    newKeyBox.hidden = true;
  }

  async function renderKeys(): Promise<void> {
    const rows = buildKeyRows(await client.listApiKeys(), lang);
    const body = byId('keys-body');
    body.replaceChildren();
    byId('keys-empty').hidden = rows.length > 0;
    byId('keys-table').hidden = rows.length === 0;
    for (const row of rows) {
      const tr = document.createElement('tr');
      const nameCell = document.createElement('th');
      nameCell.scope = 'row';
      nameCell.textContent = row.name;
      tr.append(nameCell);
      for (const [text, isCode] of [[row.prefix, true], [row.createdAt, false], [row.lastUsedAt, false]] as const) {
        const td = document.createElement('td');
        if (isCode) {
          const code = document.createElement('code');
          code.textContent = text;
          td.append(code);
        } else td.textContent = text;
        tr.append(td);
      }
      const action = document.createElement('td');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn danger';
      btn.textContent = t.t('account.keys.revoke');
      btn.setAttribute('aria-label', row.revokeLabel);
      btn.addEventListener('click', () => {
        if (!window.confirm(revokeConfirmMessage(row.name, lang))) return;
        client
          .revokeApiKey(row.id)
          .then(() => renderKeys())
          .then(() => {
            say(t.t('account.keys.revoked', { name: row.name }), 'ok');
            byId<HTMLFormElement>('key-form').querySelector('input')?.focus();
          })
          .catch(fail);
      });
      action.append(btn);
      tr.append(action);
      body.append(tr);
    }
  }

  byId<HTMLFormElement>('key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (name === '') {
      say(t.t('account.keys.needName'), 'error');
      return;
    }
    say(t.t('account.keys.creating'));
    client
      .createApiKey(name)
      .then(async (created) => {
        form.reset();
        newKeyValue.value = created.key;
        newKeyBox.hidden = false;
        newKeyValue.focus();
        newKeyValue.select();
        say(t.t('account.keys.created'), 'ok');
        await renderKeys();
      })
      .catch(fail);
  });

  byId('copy-key').addEventListener('click', () => {
    const value = newKeyValue.value;
    navigator.clipboard
      .writeText(value)
      .then(() => say(t.t('account.keys.copied'), 'ok'))
      .catch(() => {
        newKeyValue.focus();
        newKeyValue.select();
        say(t.t('account.keys.copyFailed'), 'error');
      });
  });

  byId('dismiss-key').addEventListener('click', () => {
    hideSecret();
    say(t.t('account.keys.hidden'), 'ok');
    byId<HTMLFormElement>('key-form').querySelector('input')?.focus();
  });

  async function showMember(): Promise<void> {
    const user = await client.me();
    guest.hidden = user !== null;
    member.hidden = user === null;
    hideSecret();
    if (!user) return;
    byId('user-email').textContent = user.email;
    renderUsage(await client.usage());
    // Non bloquant : sans préférence lisible, le sélecteur garde la langue par défaut (fr).
    await renderLanguage().catch(() => undefined);
    await renderBilling();
    await renderKeys();
  }

  const refresh = (): void => void showMember().catch(fail);

  byId<HTMLFormElement>('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    say(t.t('account.status.signingIn'));
    client
      .login(String(data.get('email')), String(data.get('password')))
      .then(() => {
        say(t.t('account.status.signedIn'), 'ok');
        return showMember();
      })
      .catch(fail);
  });

  byId<HTMLFormElement>('register-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    say(t.t('account.status.creating'));
    client
      .register(String(data.get('email')), String(data.get('password')), data.get('acceptTerms') === 'on')
      .then(() => {
        say(t.t('account.status.created'), 'ok');
        return showMember();
      })
      .catch(fail);
  });

  byId('logout').addEventListener('click', () => {
    client
      .logout()
      .then(() => {
        say(t.t('account.status.signedOut'), 'ok');
        return showMember();
      })
      .catch(fail);
  });

  byId('export').addEventListener('click', () => {
    client
      .exportData()
      .then((json) => {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = t.t('account.data.exportFile');
        a.click();
        URL.revokeObjectURL(url);
        say(t.t('account.data.exported'), 'ok');
      })
      .catch(fail);
  });

  byId<HTMLFormElement>('delete-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    if (!window.confirm(t.t('account.delete.confirm'))) return;
    client
      .deleteAccount(String(data.get('password')))
      .then(() => {
        say(t.t('account.delete.done'), 'ok');
        return showMember();
      })
      .catch(fail);
  });

  refresh();
}
