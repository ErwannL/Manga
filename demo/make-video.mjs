// Assemble la vidéo MP4 1280×720 unique de la démo : concaténation des .webm (site d'abord, puis un onglet de
// l'extension après l'autre dans l'ordre chronologique d'ouverture). Usage : `npm run demo:video` (ffmpeg requis).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), 'output');
const TARGET = join(OUT, 'video', 'demo-lumiraw.mp4');
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';

const webmIn = (dir) => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.webm'))
    .map((e) => join(e.parentPath, e.name))
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
};

const site = webmIn(join(OUT, 'videos-site'));
const manifestPath = join(OUT, 'videos-extension', 'manifest.json');
if (!existsSync(manifestPath)) {
  console.error(`Manifeste introuvable : ${manifestPath}. Lancez d'abord la démo (npm run demo).`);
  process.exit(1);
}
const extension = JSON.parse(readFileSync(manifestPath, 'utf8'))
  .sort((a, b) => a.startedAt - b.startedAt)
  .map((e) => e.file)
  .filter((f) => existsSync(f) && statSync(f).size > 0);
const inputs = [...site, ...extension];
if (inputs.length === 0) {
  console.error('Aucune vidéo .webm à assembler.');
  process.exit(1);
}

// Chaque entrée est mise à l'échelle 1280×720 (bandes noires si besoin), 25 i/s, puis concaténée.
const filters = inputs.map(
  (_, i) =>
    `[${i}:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25,format=yuv420p[v${i}]`,
);
const graph = `${filters.join(';')};${inputs.map((_, i) => `[v${i}]`).join('')}concat=n=${inputs.length}:v=1:a=0[out]`;
mkdirSync(dirname(TARGET), { recursive: true });
const args = [
  '-nostdin', '-y', '-hide_banner', '-loglevel', 'error',
  ...inputs.flatMap((f) => ['-i', f]),
  '-filter_complex', graph, '-map', '[out]',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', TARGET,
];
const run = spawnSync(FFMPEG, args, { stdio: ['ignore', 'inherit', 'inherit'] });
if (run.error || run.status !== 0) {
  console.error(`ffmpeg a échoué (${run.error?.message ?? `code ${run.status}`}).`);
  process.exit(1);
}
const probe = spawnSync(
  FFMPEG.replace(/ffmpeg$/, 'ffprobe'),
  ['-v', 'error', '-show_entries', 'format=duration:stream=width,height', '-of', 'csv=p=0', TARGET],
  { encoding: 'utf8' },
);
console.log(`[démo] ${inputs.length} vidéos assemblées dans ${TARGET}${probe.status === 0 ? ` (${probe.stdout.trim().replace(/\n/g, ' ; ')})` : ''}`);
