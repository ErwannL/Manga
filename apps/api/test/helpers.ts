import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { AppConfig } from '../src/config.js';
import { MemoryStore } from '../src/repositories/memory.js';
import type { Store } from '../src/repositories/types.js';

export const PASSWORD = 'correct-horse-battery';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
    ...overrides,
  };
}

/**
 * Store des tests : MemoryStore par défaut ; en intégration (`npm run test:integration`), le store
 * Postgres fourni par test-integration/setup.ts, ce qui rejoue les mêmes suites sur une vraie base.
 */
export function makeStore(): Store {
  return (globalThis as { __mangaTestStore?: Store }).__mangaTestStore ?? new MemoryStore();
}

export async function makeApp(overrides: Partial<AppConfig> = {}, clock?: () => Date): Promise<FastifyInstance> {
  return buildApp({ config: testConfig(overrides), store: makeStore(), ...(clock ? { clock } : {}) });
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

/** PNG minimal (signature + IHDR) avec des dimensions données : suffisant pour le pipeline factice. */
export function pngWithSize(width: number, height: number): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b.toString('base64');
}

export const png = (w = 800, h = 1200): { mimeType: 'image/png'; data: string } => ({ mimeType: 'image/png', data: pngWithSize(w, h) });

export const postTranslate = (app: FastifyInstance, cookie: string, extra: Record<string, unknown> = {}): Promise<LightMyRequestResponse> =>
  app.inject({ method: 'POST', url: '/pages/translate', headers: { cookie }, payload: translatePayload({ image: png(), ...extra }) });

/** Épuise le quota du plan (pages) de l'utilisateur. */
export async function exhaustPlanQuota(app: FastifyInstance, userId: string): Promise<void> {
  const user = await app.store.users.findById(userId);
  if (!user) throw new Error('user not found');
  const { pagesPerPeriod } = await app.services.quota.status(userId);
  for (let i = 0; i < pagesPerPeriod; i++) await app.services.quota.reserve(user);
}
