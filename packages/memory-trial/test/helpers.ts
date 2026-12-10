import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { MessageParams, MessageResponse, MessagesClient } from '@manga/pipeline';

export const fixturesDir = fileURLToPath(new URL('../fixtures', import.meta.url));

export interface CannedReply {
  kind: 'vision' | 'translate';
  page: string;
  input: number;
  output: number;
  json: unknown;
}

/** Réponses scriptées (synthétiques, au format de l'API) pour les scénarios `consistent` et `gap`. */
export async function loadCanned(name: 'consistent' | 'gap'): Promise<CannedReply[]> {
  return JSON.parse(await readFile(fileURLToPath(new URL(`./canned/${name}.json`, import.meta.url)), 'utf8')) as CannedReply[];
}

export interface RecordingClient extends MessagesClient {
  calls: MessageParams[];
}

/** Client Anthropic mocké : renvoie les réponses dans l'ordre ; aucun accès réseau ni à l'environnement. */
export function cannedClient(
  replies: CannedReply[],
  options: { failAt?: number; failWith?: Error; rawAt?: Record<number, string>; scale?: number } = {},
): RecordingClient {
  const calls: MessageParams[] = [];
  return {
    calls,
    messages: {
      create(params: MessageParams): Promise<MessageResponse> {
        const n = calls.length;
        calls.push(params);
        if (options.failAt === n) return Promise.reject(options.failWith ?? new Error('panne fournisseur'));
        const raw = options.rawAt?.[n];
        if (raw !== undefined) {
          const k0 = options.scale ?? 1;
          const r0 = replies[n];
          return Promise.resolve({ content: [{ type: 'text', text: raw }], usage: { input_tokens: (r0?.input ?? 100) * k0, output_tokens: (r0?.output ?? 50) * k0 } });
        }
        const reply = replies[n];
        if (!reply) return Promise.reject(new Error('plus de réponse mockée'));
        const isVision = Array.isArray(params.messages[0]?.content);
        if ((reply.kind === 'vision') !== isVision) return Promise.reject(new Error(`ordre d'appels inattendu à l'appel ${n}`));
        const text = options.rawAt?.[n] ?? JSON.stringify(reply.json);
        const k = options.scale ?? 1;
        return Promise.resolve({
          content: [{ type: 'text', text }],
          usage: { input_tokens: reply.input * k, output_tokens: reply.output * k },
        });
      },
    },
  };
}
