import type { BillingStatus, CheckoutInput, Preferences, QuotaStatus, TargetLanguageCode, UserPublic } from '@manga/shared';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Clé d'API éditeurs telle que listée par l'API (jamais de secret). */
export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreatedApiKey {
  apiKey: ApiKeyInfo;
  /** Secret complet : renvoyé une seule fois par l'API. */
  key: string;
}

export interface Usage {
  quota: QuotaStatus;
  totalCostMicroEur: number;
}

/**
 * Statuts qui, avec un corps non JSON, signalent l'absence d'API derrière l'URL appelée : site statique qui répond
 * par sa page 404 (ou 405 sur un POST), proxy dont le backend est arrêté (502-504). L'API, elle, répond toujours en JSON.
 */
const NO_API_STATUSES = new Set([404, 405, 501, 502, 503, 504]);

/** Vrai si l'URL d'API ne mène à aucune API (voir `NO_API_STATUSES`) : les comptes ne sont pas ouverts. */
export const isServiceUnavailable = (err: unknown): boolean => err instanceof ApiError && err.code === 'SERVICE_UNAVAILABLE';

/** Client minimal de l'API Manga (cookie de session, `credentials: 'include'`). */
export class AccountClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: FetchLike = (input, init) => fetch(input, init),
  ) {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        credentials: 'include',
        headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Impossible de joindre le serveur. Réessayez plus tard.');
    }
    if (!res.ok) {
      let code = 'ERROR';
      let message = `Erreur ${res.status}`;
      try {
        const body = (await res.json()) as { error?: string; message?: string };
        code = body.error ?? code;
        message = body.message ?? message;
      } catch {
        // Corps non JSON : ce n'est pas l'API qui répond (hébergeur statique sans API, proxy sans backend).
        if (NO_API_STATUSES.has(res.status)) {
          code = 'SERVICE_UNAVAILABLE';
          message = 'Les comptes ne sont pas encore ouverts.';
        }
      }
      throw new ApiError(res.status, code, message);
    }
    return res;
  }

  async register(email: string, password: string, acceptTerms: boolean): Promise<UserPublic> {
    if (!acceptTerms) throw new ApiError(400, 'TERMS_REQUIRED', 'Vous devez accepter les CGU pour créer un compte.');
    const res = await this.request('/auth/register', { method: 'POST', body: JSON.stringify({ email, password, acceptTerms: true }) });
    return ((await res.json()) as { user: UserPublic }).user;
  }

  async login(email: string, password: string): Promise<UserPublic> {
    const res = await this.request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    return ((await res.json()) as { user: UserPublic }).user;
  }

  async logout(): Promise<void> {
    await this.request('/auth/logout', { method: 'POST' });
  }

  /** Renvoie `null` si aucune session n'est ouverte. */
  async me(): Promise<UserPublic | null> {
    try {
      const res = await this.request('/me');
      return ((await res.json()) as { user: UserPublic }).user;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  }

  async usage(): Promise<Usage> {
    const res = await this.request('/me/usage');
    return (await res.json()) as Usage;
  }

  async preferences(): Promise<Preferences> {
    const res = await this.request('/me/preferences');
    return (await res.json()) as Preferences;
  }

  async setTargetLanguage(targetLanguage: TargetLanguageCode): Promise<Preferences> {
    const res = await this.request('/me/preferences', { method: 'PATCH', body: JSON.stringify({ targetLanguage }) });
    return (await res.json()) as Preferences;
  }

  /** Export RGPD : texte JSON brut, prêt à être téléchargé. */
  async exportData(): Promise<string> {
    const res = await this.request('/me/export');
    return JSON.stringify(await res.json(), null, 2);
  }

  async deleteAccount(password: string): Promise<void> {
    await this.request('/me', { method: 'DELETE', body: JSON.stringify({ password }) });
  }

  /** Clés d'API actives du compte (les clés révoquées sont écartées). */
  async listApiKeys(): Promise<ApiKeyInfo[]> {
    const res = await this.request('/me/api-keys');
    return ((await res.json()) as { apiKeys: ApiKeyInfo[] }).apiKeys.filter((k) => k.revokedAt === null);
  }

  async createApiKey(name: string): Promise<CreatedApiKey> {
    const res = await this.request('/me/api-keys', { method: 'POST', body: JSON.stringify({ name }) });
    return (await res.json()) as CreatedApiKey;
  }

  async revokeApiKey(id: string): Promise<void> {
    await this.request(`/me/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  /** 503 `PAYMENTS_DISABLED` : paiement non configuré côté serveur (voir `isPaymentsDisabled`). */
  async billingStatus(): Promise<BillingStatus> {
    const res = await this.request('/billing/status');
    return (await res.json()) as BillingStatus;
  }

  /** Crée une session Stripe Checkout et renvoie l'URL de redirection. Aucun montant n'est envoyé. */
  async checkout(input: CheckoutInput): Promise<string> {
    const res = await this.request('/billing/checkout', { method: 'POST', body: JSON.stringify(input) });
    return ((await res.json()) as { url: string }).url;
  }

  async billingPortal(): Promise<string> {
    const res = await this.request('/billing/portal', { method: 'POST' });
    return ((await res.json()) as { url: string }).url;
  }
}

export const isPaymentsDisabled = (err: unknown): boolean => err instanceof ApiError && err.status === 503 && err.code === 'PAYMENTS_DISABLED';
