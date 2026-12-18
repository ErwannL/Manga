import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildManifest, parseBuildApiUrl } from '../scripts/manifest.mjs';
import { createZip, crc32 } from '../scripts/zip.mjs';

const read = (rel: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as Record<string, unknown>;
const manifest = read('../manifest.json');

/** Lecteur ZIP minimal (répertoire central), indépendant de l'écrivain. */
function readZip(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let p = zip.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(p)).toBe(0x02014b50);
    const crc = zip.readUInt32LE(p + 16);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = zip.readUInt16LE(local + 26);
    const data = zip.subarray(local + 30 + lNameLen, local + 30 + lNameLen + size);
    const content = inflateRawSync(data);
    expect(crc32(content)).toBe(crc);
    out.set(name, content);
    p += 46 + nameLen;
  }
  return out;
}

describe('archive ZIP', () => {
  it('contient manifest.json à la racine et restitue les fichiers à l’identique', () => {
    const files = [
      { name: 'icons/icon16.png', data: Buffer.from([1, 2, 3, 4]) },
      { name: 'manifest.json', data: Buffer.from('{"a":1}') },
      { name: 'popup.js', data: Buffer.from('x'.repeat(5000)) },
    ];
    const zip = createZip(files);
    const entries = readZip(zip);
    expect([...entries.keys()]).toEqual(['icons/icon16.png', 'manifest.json', 'popup.js']);
    expect(entries.get('popup.js')?.toString()).toBe('x'.repeat(5000));
    expect(createZip(files).equals(zip)).toBe(true); // reproductible
  });

  it('refuse les chemins hors archive', () => {
    expect(() => createZip([{ name: '../evil', data: Buffer.alloc(0) }])).toThrow();
    expect(() => createZip([{ name: '/abs', data: Buffer.alloc(0) }])).toThrow();
  });
});

describe('URL d’API de production (build)', () => {
  it('valide https hors localhost, sans chemin', () => {
    expect(parseBuildApiUrl(undefined)).toBeUndefined();
    expect(parseBuildApiUrl('  ')).toBeUndefined();
    expect(parseBuildApiUrl('https://api.exemple.com/')).toBe('https://api.exemple.com');
    expect(parseBuildApiUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(() => parseBuildApiUrl('http://api.exemple.com')).toThrow(/https/);
    expect(() => parseBuildApiUrl('https://api.exemple.com/v1')).toThrow(/origine/);
    expect(() => parseBuildApiUrl('pas une url')).toThrow();
  });

  it('sans URL : manifest source inchangé', () => {
    expect(buildManifest(manifest, undefined)).toEqual(manifest);
  });

  it('avec une URL https : API seule host_permission, localhost optionnel, rien de plus large', () => {
    const built = buildManifest(manifest, 'https://api.exemple.com') as {
      host_permissions: string[];
      optional_host_permissions: string[];
    };
    expect(built.host_permissions).toEqual(['https://api.exemple.com/*']);
    expect(built.optional_host_permissions).toContain('http://localhost/*');
    expect(built.optional_host_permissions).toContain('https://*/*');
    expect(JSON.stringify(built)).not.toContain('<all_urls>');
  });

  it('--site (zip publié sur le site) : refuse de construire sans URL d’API, qui viserait localhost', () => {
    const env = { ...process.env };
    delete env['MANGA_API_URL'];
    delete env['PUBLIC_API_URL'];
    const script = fileURLToPath(new URL('../scripts/package.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, '--site'], { env, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/MANGA_API_URL.*obligatoire avec --site/);
  });

  it('la version du manifest suit celle du package', () => {
    expect(manifest['version']).toBe(read('../package.json')['version']);
  });
});
