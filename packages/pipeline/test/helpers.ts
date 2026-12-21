import type { MessageParams, MessageResponse, MessagesClient } from '../src/adapters/anthropic-common.js';
import type { Page } from '../src/types.js';

export function makePage(index: number, overrides: Partial<Page> = {}): Page {
  return {
    index,
    image: new Uint8Array([index, 1, 2, 3]),
    mediaType: 'image/png',
    width: 1000,
    height: 1500,
    ...overrides,
  };
}

export interface MockClient extends MessagesClient {
  /** Options de requête reçues par appel (signal d'annulation). */
  requestOptions: Array<{ signal?: AbortSignal } | undefined>;
  calls: MessageParams[];
}

/** Client mocké : renvoie les réponses fournies dans l'ordre (texte brut + usage). */
export function mockClient(
  replies: Array<{ text: string; input?: number; output?: number; stop?: string; cacheWrite?: number; cacheRead?: number }>,
): MockClient {
  const calls: MessageParams[] = [];
  const requestOptions: MockClient['requestOptions'] = [];
  let i = 0;
  return {
    calls,
    requestOptions,
    messages: {
      create(params: MessageParams, options?: { signal?: AbortSignal }): Promise<MessageResponse> {
        requestOptions.push(options);
        calls.push(params);
        const r = replies[i++];
        if (!r) return Promise.reject(new Error('plus de réponse mockée'));
        return Promise.resolve({
          content: [{ type: 'text', text: r.text }],
          stop_reason: r.stop ?? 'end_turn',
          usage: {
            input_tokens: r.input ?? 100,
            output_tokens: r.output ?? 50,
            ...(r.cacheWrite === undefined ? {} : { cache_creation_input_tokens: r.cacheWrite }),
            ...(r.cacheRead === undefined ? {} : { cache_read_input_tokens: r.cacheRead }),
          },
        });
      },
    },
  };
}

/** Texte du prompt système, qu'il soit envoyé en chaîne ou en blocs avec point de cache. */
export function systemText(params: MessageParams | undefined): string {
  const system = params?.system ?? '';
  return typeof system === 'string' ? system : system.map((b) => b.text).join('\n');
}
