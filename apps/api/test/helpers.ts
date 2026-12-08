import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { AppConfig } from '../src/config.js';
import { MemoryStore } from '../src/repositories/memory.js';

export const PASSWORD = 'correct-horse-battery';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
    ...overrides,
  };
}

export async function makeApp(overrides: Partial<AppConfig> = {}, clock?: () => Date): Promise<FastifyInstance> {
  return buildApp({ config: testConfig(overrides), store: new MemoryStore(), ...(clock ? { clock } : {}) });
}

export function cookieOf(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'sid');
  if (!c) throw new Error('no session cookie');
  return `sid=${c.value}`;
}

export async function register(app: FastifyInstance, email = 'a@example.com'): Promise<{ cookie: string; id: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: PASSWORD, acceptTerms: true },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
  return { cookie: cookieOf(res), id: (res.json() as { user: { id: string } }).user.id };
}

/** Signature PNG suffisante : le stub ne décode pas l'image. */
export const TINY_PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');

export const translatePayload = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  image: { mimeType: 'image/png', data: TINY_PNG_B64 },
  targetLang: 'fr',
  ...extra,
});

export const translate = (app: FastifyInstance, cookie: string): Promise<LightMyRequestResponse> =>
  app.inject({
    method: 'POST',
    url: '/pages/translate',
    headers: { cookie },
    payload: translatePayload(),
  });
