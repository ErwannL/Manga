import type { CostReport, ImageMediaType, OnCost } from '../types.js';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const PROVIDER = 'anthropic';

/** Sous-ensemble minimal du client `@anthropic-ai/sdk` utilisé ici (facilite le mock en test). */
export interface MessagesClient {
  messages: {
    create(params: MessageParams, options?: { signal?: AbortSignal }): Promise<MessageResponse>;
  };
}

export type ContentBlockParam =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: ImageMediaType; data: string } };

/** Bloc système avec point de cache (cache_control éphémère). */
export interface SystemBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral' };
}

export interface MessageParams {
  model: string;
  max_tokens: number;
  system: string | SystemBlock[];
  /** Effort de raisonnement (Haiku 5.5 : uniquement thinking adaptatif + effort, jamais budget_tokens ni temperature). */
  output_config?: { effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' };
  messages: Array<{ role: 'user' | 'assistant'; content: string | ContentBlockParam[] }>;
}

export interface MessageResponse {
  content: Array<{ type: string; text?: string }>;
  usage: { input_tokens: number; output_tokens: number };
}

/** Tarifs en micro-euros par million de tokens (voir `pricing.ts` : table par modèle en USD + taux de conversion). */
export interface Pricing {
  inputMicroEurPerMTok: number;
  outputMicroEurPerMTok: number;
}

export class PipelineOutputError extends Error {
  constructor(
    message: string,
    readonly raw?: string,
  ) {
    super(message);
    this.name = 'PipelineOutputError';
  }
}

export function costOf(usage: MessageResponse['usage'], model: string, pricing: Pricing): CostReport {
  const micro =
    (usage.input_tokens * pricing.inputMicroEurPerMTok + usage.output_tokens * pricing.outputMicroEurPerMTok) /
    1_000_000;
  return {
    provider: PROVIDER,
    model,
    inputUnits: usage.input_tokens,
    outputUnits: usage.output_tokens,
    costMicroEur: Math.ceil(micro),
  };
}

/** Extrait le texte de la réponse, retire d'éventuelles clôtures ```json, parse le JSON. */
export function parseJsonResponse(response: MessageResponse): unknown {
  const text = response.content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced);
  } catch {
    throw new PipelineOutputError('La réponse du modèle n\'est pas du JSON valide', text.slice(0, 500));
  }
}

export async function reportCost(
  onCost: OnCost | undefined,
  response: MessageResponse,
  model: string,
  pricing: Pricing,
): Promise<void> {
  if (onCost) await onCost(costOf(response.usage, model, pricing));
}

/** Options de requête à passer à `messages.create` (annulation propagée au fournisseur). */
export function requestOptions(signal: AbortSignal | undefined): { signal?: AbortSignal } {
  return signal ? { signal } : {};
}

/**
 * Minimum cacheable (tokens) du prompt système pour la famille Haiku 5.x : 4096 (valeur prudente ; en dessous, le
 * fournisseur ignore silencieusement `cache_control`, donc on ne l'envoie pas).
 */
export const HAIKU_MIN_CACHEABLE_TOKENS = 4096;

/** Estimation grossière (≈ 3 caractères par token, prudente pour le français et le CJK). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3);

/**
 * Prompt système en mode coût minimal : `cache_control` ephemeral SEULEMENT s'il dépasse le minimum cacheable.
 * Hors mode lean, la chaîne est renvoyée telle quelle (requête inchangée).
 */
export function systemFor(text: string, lean: LeanOptions | undefined): string | SystemBlock[] {
  if (!lean || estimateTokens(text) < lean.minCacheableTokens) return text;
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

/** Mode « coût minimal » (langues bêta). Absent = requêtes historiques inchangées. */
export interface LeanOptions {
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  minCacheableTokens: number;
}

export interface AnthropicAdapterOptions {
  client: MessagesClient;
  model?: string;
  lean?: LeanOptions;
  pricing?: Pricing;
  onCost?: OnCost;
}
