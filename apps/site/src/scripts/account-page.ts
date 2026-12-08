import { AccountClient, ApiError, isPaymentsDisabled } from '../lib/account';
import { buildBillingView } from '../lib/billing';
import type { Usage } from '../lib/account';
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

  async function showMember(): Promise<void> {
    const user = await client.me();
    guest.hidden = user !== null;
    member.hidden = user === null;
    if (!user) return;
    byId('user-email').textContent = user.email;
    renderUsage(await client.usage());
    await renderBilling();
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
