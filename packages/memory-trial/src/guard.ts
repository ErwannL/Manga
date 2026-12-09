import { pngSize, type MessageParams, type MessageResponse, type MessagesClient, type Pricing } from '@manga/pipeline';

/** Plafond de coût de l'essai : 1 EUR = 1 000 000 micro-EUR. */
export const DEFAULT_MAX_COST_MICROEUR = 1_000_000;

export class CostCapError extends Error {
  constructor(
    message: string,
    readonly phase: 'before-call' | 'after-call',
  ) {
    super(message);
    this.name = 'CostCapError';
  }
}

/** Borne haute des tokens d'entrée d'une image (limite du fournisseur ~ 1 600 tokens). */
const MAX_IMAGE_TOKENS = 1600;

/** Estimation prudente des tokens d'entrée : 1 token par caractère de texte (CJK) + ~ w*h/750 par image. */
export function estimateInputTokens(params: MessageParams): number {
  let tokens = typeof params.system === 'string' ? params.system.length : params.system.reduce((n, b) => n + b.text.length, 0);
  for (const m of params.messages) {
    if (typeof m.content === 'string') {
      tokens += m.content.length;
      continue;
    }
    for (const block of m.content) {
      if (block.type === 'text') tokens += block.text.length;
      else {
        try {
          const { width, height } = pngSize(Buffer.from(block.source.data.slice(0, 64), 'base64'));
          tokens += Math.min(MAX_IMAGE_TOKENS, Math.ceil((width * height) / 750));
        } catch {
          tokens += MAX_IMAGE_TOKENS;
        }
      }
    }
  }
  return tokens;
}

export function costMicroEur(inputTokens: number, outputTokens: number, pricing: Pricing): number {
  return Math.ceil((inputTokens * pricing.inputMicroEurPerMTok + outputTokens * pricing.outputMicroEurPerMTok) / 1_000_000);
}

export interface CostGuardOptions {
  inner: MessagesClient;
  pricing: Pricing;
  capMicroEur: number;
  /** Coût déjà facturé (cumul rapporté par les adaptateurs via `onCost`). */
  spentMicroEur: () => number;
}

export interface GuardedClient extends MessagesClient {
  /** Nombre d'appels effectivement envoyés au fournisseur. */
  readonly calls: number;
}

/**
 * Enveloppe le client : AVANT chaque appel, abandonne si le coût déjà engagé + le pire coût de cet appel
 * (entrée estimée + `max_tokens` en sortie) dépasse le plafond ; APRÈS, s'arrête si le cumul le dépasse.
 * Aucun réessai : une erreur du fournisseur remonte telle quelle.
 */
export function guardClient(options: CostGuardOptions): GuardedClient {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    messages: {
      async create(params: MessageParams, requestOptions?: { signal?: AbortSignal }): Promise<MessageResponse> {
        const worst = costMicroEur(estimateInputTokens(params), params.max_tokens, options.pricing);
        const spent = options.spentMicroEur();
        if (spent + worst > options.capMicroEur) {
          throw new CostCapError(
            `Abandon avant appel : ${spent} + ${worst} micro-EUR estimés dépasseraient le plafond de ${options.capMicroEur} micro-EUR`,
            'before-call',
          );
        }
        calls += 1;
        const response = await options.inner.messages.create(params, requestOptions);
        return response;
      },
    },
  };
}

/** Appelé après chaque réponse (via `onCost`) : arrêt dès que le cumul dépasse le plafond. */
export function assertWithinCap(spentMicroEur: number, capMicroEur: number): void {
  if (spentMicroEur > capMicroEur) {
    throw new CostCapError(`Arrêt : coût cumulé ${spentMicroEur} micro-EUR > plafond ${capMicroEur} micro-EUR`, 'after-call');
  }
}
