import { z } from 'zod';
import { quotaStatusSchema, tokenResponseSchema, translatePageResponseSchema } from '@manga/shared';
import type { QuotaStatus, TokenResponse, TranslatePageRequest, TranslatePageResponse } from '@manga/shared';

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

const usageSchema = z.object({ quota: quotaStatusSchema });

export interface ApiClientOptions {
  baseUrl: string;
  /** Jeton Bearer ; absent avant la connexion. */
  token?: string | undefined;
  fetch?: typeof fetch;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(method: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        credentials: 'omit',
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', "Impossible de joindre l'API");
    }
    const payload: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const err = (payload ?? {}) as { error?: unknown; message?: unknown };
      throw new ApiError(
        res.status,
        typeof err.error === 'string' ? err.error : 'HTTP_ERROR',
        typeof err.message === 'string' ? err.message : `Erreur HTTP ${res.status}`,
      );
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) throw new ApiError(res.status, 'BAD_RESPONSE', "Réponse de l'API inattendue");
    return parsed.data;
  }

  login(email: string, password: string): Promise<TokenResponse> {
    return this.request('POST', '/auth/token', tokenResponseSchema, { email, password });
  }

  async usage(): Promise<QuotaStatus> {
    return (await this.request('GET', '/me/usage', usageSchema)).quota;
  }

  translate(req: TranslatePageRequest): Promise<TranslatePageResponse> {
    return this.request('POST', '/pages/translate', translatePageResponseSchema, req);
  }

  async logout(): Promise<void> {
    await this.request('POST', '/auth/logout', z.undefined());
  }
}
