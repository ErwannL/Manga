import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const manifestSchema = z.object({
  manifest_version: z.literal(3),
  name: z.string().min(1),
  version: z.string().regex(/^\d+(\.\d+){0,3}$/),
  description: z.string().max(132),
  minimum_chrome_version: z.string(),
  permissions: z.array(z.string()),
  host_permissions: z.array(z.string()),
  optional_host_permissions: z.array(z.string()),
  background: z.object({ service_worker: z.string(), type: z.literal('module').optional() }),
  action: z.object({ default_popup: z.string() }).passthrough(),
  icons: z.record(z.string(), z.string()),
});

const raw: unknown = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

describe('manifest.json', () => {
  const manifest = manifestSchema.parse(raw);

  it('est un manifest MV3 valide (service worker, popup, icônes)', () => {
    expect(manifest.background.service_worker).toBe('background.js');
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(Object.keys(manifest.icons).sort()).toEqual(['128', '16', '48']);
    expect(Number(manifest.minimum_chrome_version)).toBeGreaterThanOrEqual(102); // storage.session
  });

  it('demande des permissions minimales', () => {
    expect([...manifest.permissions].sort()).toEqual(['activeTab', 'contextMenus', 'scripting', 'storage']);
  });

  it('limite les hôtes à l\'API (localhost) ; les autres hôtes sont optionnels et https', () => {
    expect(manifest.host_permissions).toEqual(['http://localhost/*']);
    for (const p of [...manifest.host_permissions, ...manifest.optional_host_permissions]) {
      expect(p).not.toBe('<all_urls>');
      expect(p).not.toMatch(/^\*:\/\//);
    }
    for (const p of manifest.optional_host_permissions.filter((x) => !x.startsWith('http://127.0.0.1'))) {
      expect(p.startsWith('https://')).toBe(true);
    }
  });

  it('n\'injecte aucun script en permanence et ne contient aucun secret', () => {
    const asRecord = raw as Record<string, unknown>;
    expect(asRecord['content_scripts']).toBeUndefined();
    expect(JSON.stringify(raw)).not.toMatch(/secret|api[_-]?key|password/i);
  });
});
