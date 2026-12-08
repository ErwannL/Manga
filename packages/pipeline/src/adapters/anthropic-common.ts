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

export interface MessageParams {
  model: string;
  max_tokens: number;
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string | ContentBlockParam[] }>;
}

export interface MessageResponse {
  content: Array<{ type: string; text?: string }>;
  usage: { input_tokens: number; output_tokens: number };
}

/** Tarifs en micro-euros par million de tokens. Valeurs provisoires, à confirmer avec la grille du fournisseur. */
export interface Pricing {
  inputMicroEurPerMTok: number;
  outputMicroEurPerMTok: number;
}

export const DEFAULT_PRICING: Pricing = {
  inputMicroEurPerMTok: 3_000_000,
  outputMicroEurPerMTok: 15_000_000,
};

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

export interface AnthropicAdapterOptions {
  client: MessagesClient;
  model?: string;
  pricing?: Pricing;
  onCost?: OnCost;
}
