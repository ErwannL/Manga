// Contrôle d'un site construit pour un sous-dossier (PUBLIC_BASE_PATH) : aucune adresse n'en sort, et chaque fichier appelé existe.
//   node scripts/verifie-base.mjs <dossier du build> </sous-dossier>
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [dist, base] = process.argv.slice(2);
if (!dist || !/^\/[a-z0-9-]+$/.test(base ?? '')) {
  console.error('Usage : node scripts/verifie-base.mjs <dossier du build> </sous-dossier>');
  process.exit(2);
}
const files = readdirSync(dist, { recursive: true }).filter((f) => /\.(html|css)$/.test(f));
const errors = [];
let seen = 0;
for (const f of files) {
  const text = readFileSync(join(dist, f), 'utf8');
  const found = f.endsWith('.css')
    ? [...text.matchAll(/url\(["']?([^"')]+)/g)].map((m) => m[1])
    : [
        ...[...text.matchAll(/\s(?:href|src|action|poster|content|data-src)="([^"]*)"/g)].map((m) => m[1]),
        ...[...text.matchAll(/\ssrcset="([^"]*)"/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+/)[0])),
      ];
  for (const url of found.filter((u) => /^\/(?!\/)/.test(u))) {
    seen++;
    if (url !== base && !url.startsWith(`${base}/`)) {
      errors.push(`${f} : ${url} sort de ${base}`);
      continue;
    }
    const target = join(dist, decodeURIComponent(url.slice(base.length).split(/[?#]/)[0]));
    if (!existsSync(target) || (statSync(target).isDirectory() && !existsSync(join(target, 'index.html')))) errors.push(`${f} : ${url} introuvable`);
  }
}
if (files.length === 0 || seen === 0) errors.push(`aucune adresse trouvée dans ${dist}`);
if (errors.length > 0) {
  const all = [...new Set(errors)];
  console.error(all.slice(0, 20).join('\n') + (all.length > 20 ? `\n… et ${all.length - 20} autres` : ''));
  process.exit(1);
}
console.log(`verifie-base : ${seen} adresses dans ${files.length} fichiers, toutes sous ${base}/ et présentes.`);
