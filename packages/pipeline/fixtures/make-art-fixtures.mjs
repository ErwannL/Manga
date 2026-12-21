#!/usr/bin/env node
// Génère les pages de test « dessin chargé » : planche de webtoon en couleur, CC0, dessinée par ce script, SANS aucune œuvre existante.
//
//   node packages/pipeline/fixtures/make-art-fixtures.mjs
//
// Chaque page est rendue deux fois : le dessin nu (`<page>-art.webp`) et la page avec ses textes (`<page>.webp`). Le dessin nu est la
// vérité terrain de l'effacement : on sait exactement ce qu'il y avait sous chaque texte. `art.json` : boîtes et textes en pixels.
// Rendu : @napi-rs/canvas + Noto Sans CJK (SIL OFL 1.1, paquet `fonts-noto-cjk`) + Bangers (SIL OFL 1.1, embarquée dans l'extension).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'art');
GlobalFonts.registerFromPath(path.join(here, '..', '..', '..', 'apps', 'extension', 'assets', 'fonts', 'bangers-400.woff2'), 'Bangers Fixture');
const CJK = '"Noto Sans CJK JP", sans-serif';
const COMIC = '"Bangers Fixture", sans-serif';
const W = 800;
const H = 1500;

let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const between = (a, b) => a + rnd() * (b - a);

// ---------------------------------------------------------------------------------------------------------------------
// Dessin

/** Tourbillon peint : milliers d'arcs autour d'un centre, du clair (centre) au sombre (bord). */
function swirl(ctx, cx, cy, radius, hue, n) {
  const g = ctx.createRadialGradient(cx, cy, 20, cx, cy, radius);
  g.addColorStop(0, `hsl(${hue}, 45%, 86%)`);
  g.addColorStop(0.35, `hsl(${hue}, 42%, 52%)`);
  g.addColorStop(1, `hsl(${hue + 8}, 55%, 20%)`);
  ctx.fillStyle = g;
  ctx.fillRect(cx - radius, cy - radius, 2 * radius, 2 * radius);
  ctx.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const r = radius * Math.sqrt(rnd());
    const a = between(0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${hue + between(-14, 14)}, ${between(35, 70)}%, ${between(18, 84) * (1 - (0.45 * r) / radius)}%, ${between(0.15, 0.6)})`;
    ctx.lineWidth = between(1, 7);
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * between(0.86, 0.94), between(-0.1, 0.1), a, a + between(0.15, 0.9));
    ctx.stroke();
  }
}

function sparks(ctx, x, y, w, h, n) {
  for (let i = 0; i < n; i++) {
    const px = x + rnd() * w;
    const py = y + rnd() * h;
    const r = between(3, 13);
    const g = ctx.createRadialGradient(px, py, 0, px, py, r * 2);
    g.addColorStop(0, 'rgba(225,255,255,0.95)');
    g.addColorStop(0.4, 'rgba(150,235,245,0.5)');
    g.addColorStop(1, 'rgba(90,200,220,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - 2 * r, py - 2 * r, 4 * r, 4 * r);
  }
}

/** Personnage de dos : cheveux noirs en mèches, épaules, cape, bras ouverts. */
function hero(ctx, x, y) {
  ctx.lineJoin = 'round';
  const limb = (pts, width, fill) => {
    ctx.strokeStyle = '#12161c';
    ctx.lineWidth = width + 5;
    ctx.beginPath();
    pts.forEach(([a, b], i) => (i ? ctx.lineTo(x + a, y + b) : ctx.moveTo(x + a, y + b)));
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  limb([[60, 190], [170, 120], [270, 40]], 44, '#dfe6ea');
  limb([[-60, 190], [-120, 110], [-150, 10]], 40, '#cfd8de');
  limb([[262, 46], [292, 22]], 24, '#f1dccb');
  limb([[-150, 14], [-156, -18]], 22, '#f1dccb');
  // Cape.
  const cape = ctx.createLinearGradient(0, y + 120, 0, y + 420);
  cape.addColorStop(0, '#2b5560');
  cape.addColorStop(1, '#173039');
  ctx.fillStyle = cape;
  ctx.strokeStyle = '#0c1116';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x - 95, y + 150);
  ctx.quadraticCurveTo(x, y + 120, x + 100, y + 150);
  ctx.quadraticCurveTo(x + 150, y + 300, x + 120, y + 460);
  ctx.lineTo(x - 80, y + 460);
  ctx.quadraticCurveTo(x - 140, y + 300, x - 95, y + 150);
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < 9; i++) {
    ctx.strokeStyle = i % 2 ? 'rgba(10,20,26,0.75)' : 'rgba(120,180,190,0.35)';
    ctx.lineWidth = between(2, 5);
    const sx = x - 80 + i * 21;
    ctx.beginPath();
    ctx.moveTo(sx, y + 160);
    ctx.quadraticCurveTo(sx + between(-20, 20), y + 300, sx + between(-30, 30), y + 440);
    ctx.stroke();
  }
  // Cheveux : masse sombre, pointes et reflets bleutés.
  ctx.fillStyle = '#0e1016';
  ctx.beginPath();
  const spikes = 26;
  for (let i = 0; i <= spikes; i++) {
    const a = Math.PI * (0.82 + (1.36 * i) / spikes);
    const r = i % 2 ? 78 : 112 + (i % 3) * 9;
    const px = x + Math.cos(a) * r;
    const py = y + 60 + Math.sin(a) * r * 1.05;
    if (i) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
  }
  ctx.lineTo(x + 66, y + 160);
  ctx.lineTo(x + 30, y + 132);
  ctx.lineTo(x + 8, y + 172);
  ctx.lineTo(x - 22, y + 134);
  ctx.lineTo(x - 60, y + 164);
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 46; i++) {
    const a = between(-2.9, -0.2);
    ctx.strokeStyle = `rgba(${70 + between(0, 50)}, ${95 + between(0, 50)}, ${130 + between(0, 50)}, ${between(0.25, 0.7)})`;
    ctx.lineWidth = between(1, 3);
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * 28, y + 60 + Math.sin(a) * 28);
    ctx.quadraticCurveTo(x + Math.cos(a + 0.2) * 62, y + 60 + Math.sin(a + 0.2) * 62, x + Math.cos(a) * between(76, 98), y + 60 + Math.sin(a) * between(76, 98));
    ctx.stroke();
  }
}

/** Petite silhouette au loin (manteau, tête, épée). */
function figure(ctx, x, y, s, coat, hair) {
  ctx.fillStyle = coat;
  ctx.strokeStyle = '#10141a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 14 * s, y - 60 * s);
  ctx.lineTo(x + 14 * s, y - 60 * s);
  ctx.lineTo(x + 26 * s, y + 40 * s);
  ctx.lineTo(x - 26 * s, y + 40 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#efd9c6';
  ctx.beginPath();
  ctx.arc(x, y - 74 * s, 12 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.arc(x, y - 78 * s, 13 * s, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c9d3da';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - 12 * s, y - 30 * s);
  ctx.lineTo(x - 56 * s, y + 6 * s);
  ctx.stroke();
}

/** Nuage d'encre noire bordé d'éclaboussures bleues, qui déborde sur la gouttière. */
function inkCloud(ctx, cx, cy, rx, ry) {
  for (let i = 0; i < 900; i++) {
    const a = between(0, Math.PI * 2);
    const k = between(0.9, 1.22);
    const px = cx + Math.cos(a) * rx * k;
    const py = cy + Math.sin(a) * ry * k;
    const r = between(1.5, 15) * (1.3 - Math.abs(k - 1));
    const g = ctx.createRadialGradient(px, py, 0, px, py, r * 1.6);
    g.addColorStop(0, `rgba(${40 + between(0, 40)}, ${70 + between(0, 50)}, ${150 + between(0, 80)}, 0.5)`);
    g.addColorStop(1, 'rgba(20,30,80,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - 2 * r, py - 2 * r, 4 * r, 4 * r);
  }
  ctx.fillStyle = '#020204';
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const k = 0.95 + 0.05 * Math.sin(i * 2.7) + 0.03 * Math.sin(i * 5.1);
    const px = cx + Math.cos(a) * rx * k;
    const py = cy + Math.sin(a) * ry * k;
    if (i) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
  }
  ctx.fill();
}

function clipPoly(ctx, pts, draw) {
  ctx.save();
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.clip();
  draw();
  ctx.restore();
}

function drawArt() {
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  clipPoly(ctx, [[0, 205], [650, 205], [650, 790], [0, 990]], () => {
    swirl(ctx, 380, 520, 620, 190, 2600);
    figure(ctx, 335, 580, 1.05, '#26303f', '#9fb4c8');
    figure(ctx, 440, 560, 1.25, '#1d242c', '#d9c489');
    sparks(ctx, 0, 205, 650, 780, 46);
    hero(ctx, 190, 480);
  });
  clipPoly(ctx, [[0, 1500], [0, 1440], [800, 1260], [800, 1500]], () => {
    swirl(ctx, 560, 1520, 620, 205, 1700);
    sparks(ctx, 0, 1260, 800, 240, 24);
  });
  inkCloud(ctx, 500, 930, 205, 270);
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------
// Textes : boîte serrée mesurée sur les pixels réellement dessinés.

function inkBox(draw) {
  const c = createCanvas(W, H);
  draw(c.getContext('2d'));
  const d = c.getContext('2d').getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (d[(y * W + x) * 4 + 3] > 100) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Onomatopée dessinée : lettres une à une, penchées, à contour. */
const sfx = (chars, { size, fill, outline, width, angle = 0 }) => (ctx) => {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const pass of ['stroke', 'fill'])
    chars.forEach(([ch, x, y, k = 1]) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.transform(1, 0, -0.18, 1, 0, 0);
      ctx.font = `900 ${Math.round(size * k)}px ${CJK}`;
      if (pass === 'stroke') {
        ctx.strokeStyle = outline;
        ctx.lineWidth = width;
        ctx.strokeText(ch, 0, 0);
      } else {
        ctx.fillStyle = fill;
        ctx.fillText(ch, 0, 0);
      }
      ctx.restore();
    });
};

/** Réplique sans bulle : lettres claires entourées d'un halo lumineux. */
const glow = (lines, cx, cy, size, halo) => (ctx) => {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `400 ${size}px ${COMIC}`;
  lines.forEach((l, i) => {
    const y = cy + (i - (lines.length - 1) / 2) * size * 1.05;
    ctx.shadowColor = halo;
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#eceae6';
    ctx.fillText(l, cx, y);
    ctx.fillText(l, cx, y);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.fillText(l, cx, y);
  });
};

const PAGES = [
  {
    name: 'a01-vortex',
    regions: [
      { kind: 'sfx', text: 'ズバッ', lang: 'ja', fr: 'SLASH !', draw: sfx([['ズ', 455, 215, 1.1], ['バ', 575, 285], ['ッ', 640, 390, 0.95]], { size: 150, fill: '#0b0b0d', outline: '#f4f4f0', width: 14, angle: 0.12 }) },
      { kind: 'sfx', text: 'キラ…', lang: 'ja', fr: 'SCINTILLE…', draw: sfx([['キ', 150, 512], ['ラ', 205, 532], ['…', 256, 552]], { size: 54, fill: '#35b9f2', outline: '#f2fbff', width: 7, angle: 0.2 }) },
      { kind: 'text', text: 'ANOTHER ONE OF THOSE SO-CALLED HEROES, HUH?!', lang: 'en', fr: 'ENCORE UN DE CES PRÉTENDUS HÉROS, HEIN ?!', draw: glow(['ANOTHER', 'ONE OF THOSE', 'SO-CALLED', 'HEROES,', 'HUH?!'], 520, 850, 44, '#5b74ff') },
      { kind: 'text', text: 'HOW TIRESOME!', lang: 'en', fr: 'QUELLE PLAIE !', draw: glow(['HOW', 'TIRESOME!'], 440, 1085, 58, '#5b74ff') },
      { kind: 'sfx', text: 'あー', lang: 'ja', fr: 'AAH…', draw: sfx([['あ', 715, 600], ['ı', 712, 690]], { size: 92, fill: '#08080a', outline: '#f4f4f0', width: 12, angle: 0.08 }) },
      { kind: 'sfx', text: 'パキ', lang: 'ja', fr: 'CRAC !', draw: sfx([['パ', 640, 1240], ['キ', 672, 1392]], { size: 160, fill: '#175f9c', outline: '#f4f8fb', width: 13, angle: 0.06 }) },
    ],
  },
];

await mkdir(OUT, { recursive: true });
const truth = [];
for (const page of PAGES) {
  const art = drawArt();
  await sharp(art.toBuffer('image/png')).webp({ quality: 88 }).toFile(path.join(OUT, `${page.name}-art.webp`));
  const full = createCanvas(W, H);
  const ctx = full.getContext('2d');
  ctx.drawImage(art, 0, 0);
  const regions = [];
  for (const r of page.regions) {
    r.draw(ctx);
    ctx.shadowBlur = 0;
    regions.push({ kind: r.kind, text: r.text, lang: r.lang, fr: r.fr, box: inkBox(r.draw) });
  }
  await sharp(full.toBuffer('image/png')).webp({ quality: 88 }).toFile(path.join(OUT, `${page.name}.webp`));
  truth.push({ name: page.name, width: W, height: H, regions });
}
await writeFile(path.join(OUT, 'art.json'), `${JSON.stringify({ license: 'CC0-1.0', pages: truth }, null, 2)}\n`);
console.log(`${truth.length} page(s) dans ${OUT}`);
