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
  calls: MessageParams[];
}

/** Client mocké : renvoie les réponses fournies dans l'ordre (texte brut + usage). */
export function mockClient(replies: Array<{ text: string; input?: number; output?: number }>): MockClient {
  const calls: MessageParams[] = [];
  let i = 0;
  return {
    calls,
    messages: {
      create(params: MessageParams): Promise<MessageResponse> {
        calls.push(params);
        const r = replies[i++];
        if (!r) return Promise.reject(new Error('plus de réponse mockée'));
        return Promise.resolve({
          content: [{ type: 'text', text: r.text }],
          usage: { input_tokens: r.input ?? 100, output_tokens: r.output ?? 50 },
        });
      },
    },
  };
}
