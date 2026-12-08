import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/repositories/memory.js';
import { selectMigrationUrl, isSslEnforced, poolOptions } from '../src/db/connection.js';
import { loadConfig } from '../src/config.js';
import { testConfig } from './helpers.js';

describe('GET /health', () => {
  it('renvoie 200 sans information sensible', async () => {
    const app = await buildApp({ config: testConfig(), store: new MemoryStore() });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('teste la base : 503 générique si elle est injoignable (aucune fuite)', async () => {
    const store = new MemoryStore();
    let pinged = 0;
    store.ping = () => {
      pinged++;
      return Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=secret'));
    };
    const app = await buildApp({ config: testConfig(), store });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(pinged).toBe(1);
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable' });
    expect(res.body).not.toMatch(/ECONNREFUSED|secret|10\.0\.0\.5/);
  });
});

describe("sélection de l'URL Postgres", () => {
  const pooled = 'postgres://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db?sslmode=require';
  const direct = 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech/db?sslmode=require';
  const base = { NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(40) };

  it('les migrations préfèrent DATABASE_URL_DIRECT', () => {
    expect(selectMigrationUrl({ DATABASE_URL: pooled, DATABASE_URL_DIRECT: direct })).toBe(direct);
  });
  it('sinon DATABASE_URL ; chaîne vide = absente', () => {
    expect(selectMigrationUrl({ DATABASE_URL: pooled })).toBe(pooled);
    expect(selectMigrationUrl({ DATABASE_URL: pooled, DATABASE_URL_DIRECT: '  ' })).toBe(pooled);
    expect(selectMigrationUrl({})).toBeUndefined();
  });
  it("l'API utilise toujours DATABASE_URL (poolée)", () => {
    const cfg = loadConfig({ ...base, DATABASE_URL: pooled, DATABASE_URL_DIRECT: direct });
    expect(cfg.databaseUrl).toBe(pooled);
  });
  it('production : sslmode obligatoire hors hôte local', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: 'postgres://u:p@db.example.com/db' })).toThrow(/sslmode/);
    expect(() => loadConfig({ ...base, DATABASE_URL: 'postgres://u:p@db.example.com/db?sslmode=disable' })).toThrow(/sslmode/);
    expect(() => loadConfig({ ...base, DATABASE_URL: direct })).not.toThrow();
    expect(() => loadConfig({ ...base, DATABASE_URL: 'postgres://u:p@localhost/db' })).not.toThrow();
  });
  it('isSslEnforced et options du pool', () => {
    expect(isSslEnforced('postgres://u:p@h/db?sslmode=verify-full')).toBe(true);
    expect(isSslEnforced('postgres://u:p@h/db?sslmode=prefer')).toBe(false);
    expect(isSslEnforced('pas une url')).toBe(false);
    expect(poolOptions(pooled)).toMatchObject({ connectionString: pooled, max: 10 });
  });
});
