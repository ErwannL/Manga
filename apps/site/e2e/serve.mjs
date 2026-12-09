// Serveur statique minimal pour tester dist/ (comme le ferait n'importe quel hébergeur statique).
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// Rejoue les en-têtes de vercel.json (CSP, HSTS, cache…) pour tester le site comme en production.
const vercel = JSON.parse(readFileSync(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
const headerRules = (vercel.headers ?? []).map((r) => ({ re: new RegExp(`^${r.source}$`), headers: r.headers }));
const extraHeaders = (path) =>
  Object.fromEntries(headerRules.filter((r) => r.re.test(path)).flatMap((r) => r.headers.map((h) => [h.key, h.value])));

const root = fileURLToPath(new URL('../dist', import.meta.url));
const port = Number(process.argv[2] ?? 4321);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
};

createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  const rel = normalize(path).replace(/^([/\\])+/, '');
  const candidates = [join(rel, 'index.html'), `${rel}.html`, rel];
  for (const c of candidates) {
    const file = join(root, c);
    if (!file.startsWith(root)) break;
    if (existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { ...extraHeaders(path), 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
      return;
    }
  }
  // Page 404 de la langue de l'adresse demandée (/en/… → en/404/), comme le ferait un hébergeur qui le permet.
  const notFound = path.startsWith('/en/') && existsSync(join(root, 'en', '404', 'index.html')) ? join(root, 'en', '404', 'index.html') : join(root, '404.html');
  res.writeHead(404, { ...extraHeaders(path), 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(notFound));
}).listen(port, '127.0.0.1');
