import { z } from 'zod';
import {
  ANTHROPIC_KEY_HEADER,
  bubbleReviewSchema,
  historyEventSchema,
  memoryVersionResponseSchema,
  preferencesSchema,
  quotaStatusSchema,
  seriesRoleSchema,
  tokenResponseSchema,
  translatePageResponseSchema,
  workPageSchema,
} from '@manga/shared';
import type {
  BubbleReview,
  BubbleReviewStatus,
  HistoryEvent,
  PageAction,
  Preferences,
  TargetLanguageCode,
  QuotaStatus,
  SeriesRole,
  TokenResponse,
  TranslatePageRequest,
  TranslatePageResponse,
  WorkBubble,
  WorkPage,
} from '@manga/shared';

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
const seriesListSchema = z.object({ series: z.array(z.object({ id: z.string(), name: z.string(), role: seriesRoleSchema })) });
const glossaryResponseSchema = z.object({
  glossary: z.array(
    z.object({
      sourceTerm: z.string(),
      translations: z.record(z.string(), z.string()),
      avoid: z.record(z.string(), z.array(z.string())).optional(),
    }),
  ),
});
const createdSeriesSchema = z.object({ series: z.object({ id: z.string(), name: z.string() }) });
const glossaryEntriesSchema = z.object({
  glossary: z.array(
    z.object({ id: z.string(), sourceTerm: z.string(), translations: z.record(z.string(), z.string()), locked: z.boolean().optional() }),
  ),
});
const glossaryEntrySchema = z.object({
  entry: z.object({ id: z.string(), sourceTerm: z.string(), translations: z.record(z.string(), z.string()), locked: z.boolean().optional() }),
});
const charactersSchema = z.object({
  characters: z.array(z.object({ id: z.string(), sourceName: z.string(), names: z.record(z.string(), z.string()).optional() })),
});
const seriesRoleResponseSchema = z.object({ role: seriesRoleSchema });
const pageResponseSchema = z.object({ page: workPageSchema });
const historyResponseSchema = z.object({ history: z.array(historyEventSchema) });
const bubbleReviewsResponseSchema = z.object({ role: seriesRoleSchema, reviews: z.array(bubbleReviewSchema) });
const bubbleReviewResponseSchema = z.object({ review: bubbleReviewSchema });
const commentResponseSchema = z.object({ event: historyEventSchema });

/** Empreinte d'un texte de bulle : SHA-256 (UTF-8) en hexadécimal minuscule, identique à celle du serveur. */
export async function hashBubbleText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Jeton Bearer ; absent avant la connexion. */
  token?: string | undefined;
  /**
   * Clé Anthropic de l'utilisateur : envoyée dans l'en-tête `X-Anthropic-Key`, uniquement avec `translate`
   * (jamais avec les autres requêtes). L'API s'en sert pour cette requête sans la stocker.
   */
  anthropicKey?: string | undefined;
  fetch?: typeof fetch;
}

export interface GlossaryItem {
  id: string;
  sourceTerm: string;
  translations: Record<string, string>;
  locked?: boolean | undefined;
}

export interface CharacterItem {
  id: string;
  sourceName: string;
  names?: Record<string, string> | undefined;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly token: string | undefined;
  private readonly anthropicKey: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.anthropicKey = opts.anthropicKey?.trim() || undefined;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(method: string, path: string, schema: z.ZodType<T>, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders };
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

  /** Préférences du compte (langue cible). */
  preferences(): Promise<Preferences> {
    return this.request('GET', '/me/preferences', preferencesSchema);
  }

  setTargetLanguage(targetLanguage: TargetLanguageCode): Promise<Preferences> {
    return this.request('PATCH', '/me/preferences', preferencesSchema, { targetLanguage });
  }

  translate(req: TranslatePageRequest): Promise<TranslatePageResponse> {
    const headers: Record<string, string> = this.anthropicKey ? { [ANTHROPIC_KEY_HEADER]: this.anthropicKey } : {};
    return this.request('POST', '/pages/translate', translatePageResponseSchema, req, headers);
  }

  /** Séries accessibles (possédées ou partagées) avec le rôle de l'utilisateur. */
  async listSeries(): Promise<Array<{ id: string; name: string; role: SeriesRole }>> {
    return (await this.request('GET', '/series', seriesListSchema)).series;
  }

  /** Crée une série (possédée par l'utilisateur) : `POST /series`. */
  async createSeries(name: string): Promise<{ id: string; name: string }> {
    return (await this.request('POST', '/series', createdSeriesSchema, { name })).series;
  }

  /** Entrées du glossaire avec leur identifiant (lecture, ajout et suppression depuis l'application mobile). */
  async listGlossaryEntries(seriesId: string): Promise<GlossaryItem[]> {
    return (await this.request('GET', `/series/${encodeURIComponent(seriesId)}/glossary`, glossaryEntriesSchema)).glossary;
  }

  /** Ajoute un terme (ou met à jour le terme source existant) : `POST /series/:id/glossary`, rôle « mémoire » requis. */
  async addGlossaryEntry(seriesId: string, sourceTerm: string, translations: Record<string, string>): Promise<GlossaryItem> {
    const path = `/series/${encodeURIComponent(seriesId)}/glossary`;
    return (await this.request('POST', path, glossaryEntrySchema, { sourceTerm, translations })).entry;
  }

  async deleteGlossaryEntry(seriesId: string, itemId: string): Promise<void> {
    await this.request('DELETE', `/series/${encodeURIComponent(seriesId)}/glossary/${encodeURIComponent(itemId)}`, z.unknown());
  }

  /** Personnages de la série (lecture seule côté client). */
  async listCharacters(seriesId: string): Promise<CharacterItem[]> {
    return (await this.request('GET', `/series/${encodeURIComponent(seriesId)}/characters`, charactersSchema)).characters;
  }

  async seriesRole(seriesId: string): Promise<SeriesRole> {
    return (await this.request('GET', `/series/${encodeURIComponent(seriesId)}`, seriesRoleResponseSchema)).role;
  }

  /** Empreinte légère de la mémoire de série (change dès que le glossaire, un personnage ou une expression change). */
  async memoryVersion(seriesId: string): Promise<string> {
    const path = `/series/${encodeURIComponent(seriesId)}/memory-version`;
    return (await this.request('GET', path, memoryVersionResponseSchema)).memoryVersion;
  }

  /** Glossaire de la série pour une langue cible (termes ayant une traduction imposée dans cette langue). */
  async glossary(seriesId: string, targetLang: string): Promise<Array<{ source: string; target: string; avoid?: string[] }>> {
    const { glossary } = await this.request('GET', `/series/${encodeURIComponent(seriesId)}/glossary`, glossaryResponseSchema);
    return glossary.flatMap((g) => {
      const target = g.translations[targetLang];
      const avoid = g.avoid?.[targetLang];
      return target ? [{ source: g.sourceTerm, target, ...(avoid && avoid.length > 0 ? { avoid } : {}) }] : [];
    });
  }

  private pagePath(seriesId: string, chapterId: string, pageIndex: number): string {
    return `/series/${encodeURIComponent(seriesId)}/chapters/${encodeURIComponent(chapterId)}/pages/${pageIndex}`;
  }

  /** Page de travail liée au serveur, ou undefined si elle n'existe pas encore (404). */
  async getWorkPage(seriesId: string, chapterId: string, pageIndex: number): Promise<WorkPage | undefined> {
    try {
      return (await this.request('GET', this.pagePath(seriesId, chapterId, pageIndex), pageResponseSchema)).page;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return undefined;
      throw e;
    }
  }

  async saveWorkPage(
    seriesId: string,
    chapterId: string,
    pageIndex: number,
    bubbles: WorkBubble[],
    version?: number,
  ): Promise<WorkPage> {
    return (await this.request('PUT', this.pagePath(seriesId, chapterId, pageIndex), pageResponseSchema, {
      bubbles,
      ...(version !== undefined ? { version } : {}),
    })).page;
  }

  async transitionWorkPage(
    seriesId: string,
    chapterId: string,
    pageIndex: number,
    action: PageAction,
    comment?: string,
  ): Promise<WorkPage> {
    const path = `${this.pagePath(seriesId, chapterId, pageIndex)}/${action.replace('_', '-')}`;
    return (await this.request('POST', path, pageResponseSchema, comment ? { comment } : {})).page;
  }

  /** Commentaire sur la page ou sur une bulle (0-based) ; n'altère pas le texte ni le statut. */
  async commentWorkPage(
    seriesId: string,
    chapterId: string,
    pageIndex: number,
    text: string,
    bubbleIndex?: number,
  ): Promise<HistoryEvent> {
    const body = { text, ...(bubbleIndex !== undefined ? { bubbleIndex } : {}) };
    return (await this.request('POST', `${this.pagePath(seriesId, chapterId, pageIndex)}/comments`, commentResponseSchema, body)).event;
  }

  async workPageHistory(seriesId: string, chapterId: string, pageIndex: number): Promise<HistoryEvent[]> {
    return (await this.request('GET', `${this.pagePath(seriesId, chapterId, pageIndex)}/history?limit=50`, historyResponseSchema)).history;
  }

  /** Validations par bulle d'une page de travail (`stale` : le texte a changé depuis la revue). */
  async bubbleReviews(workPageId: string): Promise<BubbleReview[]> {
    return (await this.request('GET', `/work-pages/${encodeURIComponent(workPageId)}/bubble-reviews`, bubbleReviewsResponseSchema)).reviews;
  }

  /** Valide la bulle `bubbleIndex` (0-based) ou demande une modification ; `text` est le texte serveur relu (409 STALE_BUBBLE s'il a changé). */
  async reviewBubble(workPageId: string, bubbleIndex: number, status: BubbleReviewStatus, text: string): Promise<BubbleReview> {
    const path = `/work-pages/${encodeURIComponent(workPageId)}/bubbles/${bubbleIndex}/review`;
    const body = { status, textHash: await hashBubbleText(text) };
    return (await this.request('PUT', path, bubbleReviewResponseSchema, body)).review;
  }

  /** Annule la revue de la bulle (validation retirée). */
  async clearBubbleReview(workPageId: string, bubbleIndex: number): Promise<void> {
    await this.request('DELETE', `/work-pages/${encodeURIComponent(workPageId)}/bubbles/${bubbleIndex}/review`, z.undefined());
  }

  async logout(): Promise<void> {
    await this.request('POST', '/auth/logout', z.undefined());
  }
}
