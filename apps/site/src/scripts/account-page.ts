import { AccountClient, ApiError, isPaymentsDisabled } from '../lib/account';
import { buildBillingView } from '../lib/billing';
import { buildKeyRows, revokeConfirmMessage } from '../lib/api-keys';
import type { Usage } from '../lib/account';
import { BETA_LANGUAGE_WARNING, isTargetLanguage, targetLanguageInfo } from '@manga/shared';
import type { BillingStatus } from '@manga/shared';
import { API_URL } from '../lib/config';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el as T;
}

export function initAccountPage(client = new AccountClient(API_URL)): void {
  const status = byId('status');
  const guest = byId('guest');
  const member = byId('member');

  const say = (msg: string, kind: 'ok' | 'error' | '' = ''): void => {
    status.textContent = msg;
    status.className = `status ${kind}`.trim();
  };
  const fail = (err: unknown): void => say(err instanceof ApiError ? err.message : 'Une erreur est survenue.', 'error');

  function renderUsage(usage: Usage): void {
    const q = usage.quota;
    byId('plan').textContent = q.plan;
    byId('quota-text').textContent = `${q.pagesUsed} / ${q.pagesPerPeriod} pages utilisées ce mois-ci, ${q.pagesRemaining} restantes. Crédits : ${q.credits}.`;
    const bar = byId<HTMLProgressElement>('quota-bar');
    bar.max = Math.max(q.pagesPerPeriod, 1);
    bar.value = Math.min(q.pagesUsed, bar.max);
  }

  // --- Langue de traduction : synchronisée avec le compte ; avertissement (aria-live) pour les langues bêta.
  const langSelect = byId<HTMLSelectElement>('target-language');
  const langWarning = byId('lang-warning');
  const showLanguageWarning = (code: string): void => {
    const beta = targetLanguageInfo(code)?.tier === 'beta';
    langWarning.textContent = beta ? BETA_LANGUAGE_WARNING : '';
    langWarning.hidden = !beta;
  };
  byId<HTMLFormElement>('lang-form').addEventListener('submit', (e) => e.preventDefault());
  langSelect.addEventListener('change', () => {
    const code = langSelect.value;
    if (!isTargetLanguage(code)) return;
    showLanguageWarning(code);
    client
      .setTargetLanguage(code)
      .then(() => say('Langue de traduction enregistrée.', 'ok'))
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
    const view = buildBillingView(status);
    byId('billing-msg').textContent = view.message;
    byId<HTMLButtonElement>('subscribe-monthly').disabled = !view.subscribe.monthly;
    byId<HTMLButtonElement>('subscribe-annual').disabled = !view.subscribe.annual;
    for (const b of packButtons()) b.disabled = !view.packs[b.dataset['pack'] ?? ''];
    byId('billing-portal').hidden = !view.canManage;
  }

  /** Redirige vers Stripe Checkout (le serveur choisit le prix ; aucun montant ne transite par le site). */
  const startCheckout = (input: Parameters<AccountClient['checkout']>[0]): void => {
    say('Redirection vers le paiement…');
    client
      .checkout(input)
      .then((url) => window.location.assign(url))
      .catch((err: unknown) => {
        if (isPaymentsDisabled(err)) {
          void renderBilling().catch(fail);
          say('Le paiement n’est pas disponible pour le moment.', 'error');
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
    const rows = buildKeyRows(await client.listApiKeys());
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
      btn.textContent = 'Révoquer';
      btn.setAttribute('aria-label', row.revokeLabel);
      btn.addEventListener('click', () => {
        if (!window.confirm(revokeConfirmMessage(row.name))) return;
        client
          .revokeApiKey(row.id)
          .then(() => renderKeys())
          .then(() => {
            say(`Clé « ${row.name} » révoquée.`, 'ok');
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
      say('Donnez un nom à la clé.', 'error');
      return;
    }
    say('Création de la clé…');
    client
      .createApiKey(name)
      .then(async (created) => {
        form.reset();
        newKeyValue.value = created.key;
        newKeyBox.hidden = false;
        newKeyValue.focus();
        newKeyValue.select();
        say('Clé créée. Copiez-la maintenant : elle ne sera plus affichée.', 'ok');
        await renderKeys();
      })
      .catch(fail);
  });

  byId('copy-key').addEventListener('click', () => {
    const value = newKeyValue.value;
    navigator.clipboard
      .writeText(value)
      .then(() => say('Clé copiée dans le presse-papiers.', 'ok'))
      .catch(() => {
        newKeyValue.focus();
        newKeyValue.select();
        say('Copie automatique impossible : la clé est sélectionnée, copiez-la avec Ctrl+C.', 'error');
      });
  });

  byId('dismiss-key').addEventListener('click', () => {
    hideSecret();
    say('Clé masquée.', 'ok');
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
    say('Connexion…');
    client
      .login(String(data.get('email')), String(data.get('password')))
      .then(() => {
        say('Connecté.', 'ok');
        return showMember();
      })
      .catch(fail);
  });

  byId<HTMLFormElement>('register-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    say('Création du compte…');
    client
      .register(String(data.get('email')), String(data.get('password')), data.get('acceptTerms') === 'on')
      .then(() => {
        say('Compte créé.', 'ok');
        return showMember();
      })
      .catch(fail);
  });

  byId('logout').addEventListener('click', () => {
    client
      .logout()
      .then(() => {
        say('Déconnecté.', 'ok');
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
        a.download = 'mes-donnees.json';
        a.click();
        URL.revokeObjectURL(url);
        say('Export téléchargé.', 'ok');
      })
      .catch(fail);
  });

  byId<HTMLFormElement>('delete-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget as HTMLFormElement);
    if (!window.confirm('Supprimer définitivement votre compte et vos données ?')) return;
    client
      .deleteAccount(String(data.get('password')))
      .then(() => {
        say('Compte supprimé.', 'ok');
        return showMember();
      })
      .catch(fail);
  });

  refresh();
}
