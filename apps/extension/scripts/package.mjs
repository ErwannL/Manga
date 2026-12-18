// npm run package -w @manga/extension [-- --site]
// Construit l'extension (URL d'API : MANGA_API_URL, sinon PUBLIC_API_URL) puis produit
// release/manga-extension-<version>.zip (manifest.json à la racine de l'archive).
// --site : copie aussi le zip vers apps/site/public/downloads/manga-extension.zip (non versionné).
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { createZip } from './zip.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const toSite = process.argv.includes('--site');

const apiUrl = process.env.MANGA_API_URL || process.env.PUBLIC_API_URL;
if (!apiUrl?.trim()) {
  // Le zip du site est celui que les utilisateurs installent : sans URL, il viserait http://localhost:3000 et
  // afficherait « Impossible de joindre l'API ». Pour un essai local, MANGA_API_URL=http://localhost:3000 explicitement.
  if (toSite) {
    console.error("ERREUR : MANGA_API_URL (ou PUBLIC_API_URL) est obligatoire avec --site : le zip publié doit viser l'API de production.");
    process.exit(1);
  }
  console.warn("ATTENTION : MANGA_API_URL absente, l'extension pointera sur http://localhost:3000 (développement).");
}
const build = spawnSync(process.execPath, [join(root, 'build.mjs')], { stdio: 'inherit', env: process.env });
if (build.status !== 0) process.exit(build.status ?? 1);

const walk = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
const files = walk(dist).map((full) => ({
  name: relative(dist, full).split('\\').join('/'),
  data: readFileSync(full),
}));

const { version } = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
const release = join(root, 'release');
mkdirSync(release, { recursive: true });
const zipPath = join(release, `manga-extension-${version}.zip`);
writeFileSync(zipPath, createZip(files));
console.log(`Archive : ${relative(process.cwd(), zipPath) || zipPath} (${files.length} fichiers)`);

if (toSite) {
  const target = join(root, '../site/public/downloads/manga-extension.zip');
  mkdirSync(join(target, '..'), { recursive: true });
  copyFileSync(zipPath, target);
  console.log(`Copie : ${relative(process.cwd(), target)}`);
}
