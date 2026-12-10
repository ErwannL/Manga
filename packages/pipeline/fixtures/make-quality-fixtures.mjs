#!/usr/bin/env node
// Génère les 10 pages de test « qualité » (lot 306) : CC0, créées par le projet, SANS aucune œuvre existante.
//
//   node packages/pipeline/fixtures/make-quality-fixtures.mjs
//
// Rendu : @napi-rs/canvas (déjà installé via jsdom) + Noto Sans CJK / Noto Serif CJK (SIL OFL 1.1, paquet `fonts-noto-cjk`),
// DejaVu Sans Mono pour la voix robotique. Dessin : dégradés, formes et bonshommes bâtons inventés par ce script ; textes
// banals inventés. Sortie (WebP uniquement) : `packages/pipeline/fixtures/quality/*.webp` + `quality.json` (vérité terrain en pixels).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'quality');
const W = 640;
const H = 900;
const SANS = '"Noto Sans CJK JP", "DejaVu Sans", sans-serif';
const SERIF = '"Noto Serif CJK JP", serif';
const MONO = '"DejaVu Sans Mono", monospace';

// Générateur pseudo-aléatoire déterministe : les pages sont identiques à chaque exécution.
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** @typedef {{x:number,y:number,width:number,height:number}} Box */
/** @type {Array<{name:string,width:number,height:number,regions:object[]}>} */
const truth = [];

// ---------------------------------------------------------------------------------------------------------------------
// Dessin : fonds et personnages

function paper(ctx) {
  ctx.fillStyle = '#f6f1e6';
  ctx.fillRect(0, 0, W, H);
}

function panel(ctx, x, y, w, h, draw) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  draw(ctx, x, y, w, h);
  ctx.restore();
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 4;
  ctx.strokeRect(x, y, w, h);
}

function sky(ctx, x, y, w, h, top, bottom) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
}

function hills(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  for (let i = 0; i <= 8; i++) ctx.lineTo(x + (w * i) / 8, y + h * (0.62 + 0.14 * Math.sin(i * 1.7 + x)));
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();
}

function stick(ctx, cx, cy, s, color = '#222') {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(3, s * 0.06);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy - s * 0.6, s * 0.16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.44);
  ctx.lineTo(cx, cy + s * 0.1);
  ctx.moveTo(cx - s * 0.3, cy - s * 0.25);
  ctx.lineTo(cx + s * 0.3, cy - s * 0.3);
  ctx.moveTo(cx, cy + s * 0.1);
  ctx.lineTo(cx - s * 0.2, cy + s * 0.55);
  ctx.moveTo(cx, cy + s * 0.1);
  ctx.lineTo(cx + s * 0.22, cy + s * 0.55);
  ctx.stroke();
}

function scene(ctx, x, y, w, h, top = '#9ed0ff', bottom = '#e8f6ff', ground = '#6aa86a') {
  sky(ctx, x, y, w, h, top, bottom);
  ctx.fillStyle = '#fff3a0';
  ctx.beginPath();
  ctx.arc(x + w * 0.82, y + h * 0.16, Math.min(w, h) * 0.08, 0, Math.PI * 2);
  ctx.fill();
  hills(ctx, x, y, w, h, ground);
}

// ---------------------------------------------------------------------------------------------------------------------
// Texte : dessin + boîte serrée mesurée

/**
 * Dessine des lignes centrées et retourne la boîte serrée réelle des glyphes (mesure du moteur).
 * `wobble` : chaque caractère est décalé et tourné (voix tremblante).
 */
function drawLines(ctx, { lines, cx, cy, font, size, lineHeight = 1.25, fill = '#111', stroke, strokeWidth = 0, wobble = 0, upper = false }) {
  ctx.font = `${font.replace('{s}', String(size))}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const total = lines.length * size * lineHeight;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  lines.forEach((raw, i) => {
    const line = upper ? raw.toUpperCase() : raw;
    const lw = ctx.measureText(line).width;
    const baseline = cy - total / 2 + i * size * lineHeight + size * 0.95;
    let x = cx - lw / 2;
    const chars = wobble > 0 ? [...line] : [line];
    for (const ch of chars) {
      const w = ctx.measureText(ch).width;
      const dy = wobble > 0 ? (rnd() - 0.5) * wobble * 2 : 0;
      const rot = wobble > 0 ? (rnd() - 0.5) * 0.35 : 0;
      ctx.save();
      ctx.translate(x + w / 2, baseline + dy);
      ctx.rotate(rot);
      if (stroke) {
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = stroke;
        ctx.lineJoin = 'round';
        ctx.strokeText(ch, -w / 2, 0);
      }
      ctx.fillStyle = fill;
      ctx.fillText(ch, -w / 2, 0);
      ctx.restore();
      const m = ctx.measureText(ch);
      // Étendue de l'encre (pas de l'avance) : un point d'exclamation ou une virgule n'occupent pas toute leur chasse.
      if (m.actualBoundingBoxRight - -m.actualBoundingBoxLeft > 0) {
        minX = Math.min(minX, x - m.actualBoundingBoxLeft - strokeWidth / 2 - wobble * 0.3);
        maxX = Math.max(maxX, x + m.actualBoundingBoxRight + strokeWidth / 2 + wobble * 0.3);
      }
      if (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent > 0) {
        minY = Math.min(minY, baseline + dy - m.actualBoundingBoxAscent - strokeWidth / 2 - wobble * 0.5);
        maxY = Math.max(maxY, baseline + dy + m.actualBoundingBoxDescent + strokeWidth / 2 + wobble * 0.5);
      }
      x += w;
    }
  });
  return box(minX, minY, maxX, maxY);
}

/** Texte vertical (tategaki) : colonnes de droite à gauche, caractères de haut en bas. */
function drawVertical(ctx, { columns, rightX, top, font, size, fill = '#111' }) {
  ctx.font = font.replace('{s}', String(size));
  ctx.fillStyle = fill;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  const step = size * 1.08;
  const colW = size * 1.35;
  let maxLen = 0;
  columns.forEach((col, c) => {
    const x = rightX - c * colW;
    [...col].forEach((ch, i) => ctx.fillText(ch, x, top + i * step));
    maxLen = Math.max(maxLen, [...col].length);
  });
  return box(rightX - (columns.length - 1) * colW - size * 0.55, top, rightX + size * 0.55, top + (maxLen - 1) * step + size * 1.05);
}

function box(x0, y0, x1, y1) {
  return { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
}

function ovalBubble(ctx, b, fill = '#fff', line = '#111') {
  ctx.fillStyle = fill;
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width / 2, b.height / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function tail(ctx, fromX, fromY, toX, toY, fill = '#fff') {
  ctx.fillStyle = fill;
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(fromX - 10, fromY);
  ctx.lineTo(toX, toY);
  ctx.lineTo(fromX + 10, fromY);
  ctx.fill();
  ctx.stroke();
}

function jagged(ctx, b, fill, line, spikes = 16, depth = 0.16) {
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  ctx.fillStyle = fill;
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2;
    const k = i % 2 === 0 ? 1 : 1 - depth - rnd() * 0.05;
    const x = cx + Math.cos(a) * (b.width / 2) * k;
    const y = cy + Math.sin(a) * (b.height / 2) * k;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

// ---------------------------------------------------------------------------------------------------------------------
// Pages

const pages = [];
const page = (name, build) => pages.push({ name, build });

/** Enregistre une région de vérité terrain. */
const region = (regions, r) => regions.push({ id: `r${regions.length + 1}`, dir: 'horizontal', voice: 'normal', ...r });

page('q01-small-bubbles', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 420, (c, x, y, w, h) => {
    scene(c, x, y, w, h);
    stick(c, 160, 330, 160);
    stick(c, 450, 340, 150, '#8a2222');
  });
  const talk = [
    { cx: 90, cy: 90, w: 110, h: 70, lines: ['あっ'] },
    { cx: 250, cy: 70, w: 130, h: 80, lines: ['えっ？'] },
    { cx: 420, cy: 100, w: 150, h: 84, lines: ['まさか', '本当に？'] },
    { cx: 545, cy: 190, w: 100, h: 64, lines: ['うん'] },
    { cx: 120, cy: 215, w: 140, h: 80, lines: ['だれ？'] },
    { cx: 330, cy: 235, w: 170, h: 96, lines: ['ここは', 'どこだ…'] },
  ];
  for (const t of talk) {
    const b = { x: t.cx - t.w / 2, y: t.cy - t.h / 2, width: t.w, height: t.h };
    ovalBubble(ctx, b);
    const size = t.lines.length > 1 ? 24 : 26;
    const tb = drawLines(ctx, { lines: t.lines, cx: t.cx, cy: t.cy, font: `bold {s}px ${SANS}`, size });
    region(regions, { kind: 'bubble', shape: 'oval', bbox: b, textBox: tb, text: t.lines.join(''), lang: 'ja', fill: '#ffffff', ink: '#111111' });
  }
  panel(ctx, 20, 460, 600, 420, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#ffd6a5', '#fff4e0', '#8aa05a');
    stick(c, 320, 780, 200);
  });
});

page('q02-large-bubble-long', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 860, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#b7d8ff', '#f1f9ff');
    stick(c, 320, 760, 240);
  });
  const b = { x: 60, y: 70, width: 520, height: 440 };
  ovalBubble(ctx, b);
  tail(ctx, 320, 505, 330, 600);
  const lines = ['어제 밤새 생각해 봤는데,', '아무래도 우리가 처음부터', '다시 계획을 세워야 할 것', '같아요. 시간이 많지는 않지만', '지금이라도 시작해야 해요.', '다들 괜찮으시죠?'];
  const tb = drawLines(ctx, { lines, cx: 320, cy: 290, font: `bold {s}px ${SANS}`, size: 30 });
  region(regions, { kind: 'bubble', shape: 'oval', bbox: b, textBox: tb, text: lines.join(' '), lang: 'ko', fill: '#ffffff', ink: '#111111' });
});

page('q03-no-text', (ctx) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 400, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#a0e0c8', '#f0fff8');
    stick(c, 200, 320, 170);
    stick(c, 420, 330, 150, '#224488');
  });
  panel(ctx, 20, 440, 290, 440, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#3a2a6a', '#c86a4a');
    hills(c, x, y, w, h, '#1a1030');
    stick(c, x + 140, y + 330, 150, '#f0e0c0');
  });
  panel(ctx, 330, 440, 290, 440, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#ffe0e0', '#fff8f0', '#a8c070');
    for (let i = 0; i < 6; i++) {
      c.fillStyle = `hsl(${i * 50}, 70%, 60%)`;
      c.beginPath();
      c.arc(x + 40 + i * 42, y + 250 + (i % 2) * 30, 18, 0, Math.PI * 2);
      c.fill();
    }
  });
});

page('q04-narration-colour', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 520, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#4a0508', '#c01a22');
    stick(c, 330, 440, 200, '#1a0204');
  });
  // Narration sans cadre : texte blanc posé sur le dégradé rouge.
  const lines = ['눈에 보이는 모든 것이', '붉게 물들어 있었다.'];
  const tb = drawLines(ctx, { lines, cx: 320, cy: 130, font: `{s}px ${SANS}`, size: 34, fill: '#fff', stroke: '#2a0204', strokeWidth: 4 });
  region(regions, { kind: 'narration', shape: 'none', bbox: tb, textBox: tb, text: lines.join(' '), lang: 'ko', fill: '#6a0a10', ink: '#ffffff' });
  // Récitatif cadré jaune pâle.
  panel(ctx, 20, 560, 600, 320, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#cfe8ff', '#f4fbff');
    stick(c, 300, 760, 150);
  });
  const nb = { x: 40, y: 580, width: 300, height: 90 };
  ctx.fillStyle = '#fff3b8';
  ctx.fillRect(nb.x, nb.y, nb.width, nb.height);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 3;
  ctx.strokeRect(nb.x, nb.y, nb.width, nb.height);
  const nl = ['三日後、', '北の港にて。'];
  const nt = drawLines(ctx, { lines: nl, cx: nb.x + nb.width / 2, cy: nb.y + nb.height / 2, font: `bold {s}px ${SANS}`, size: 28 });
  region(regions, { kind: 'narration', shape: 'rect', bbox: nb, textBox: nt, text: nl.join(''), lang: 'zh', fill: '#fff3b8', ink: '#111111' });
});

page('q05-free-text-art', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 860, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#5a0a0e', '#b01822');
    for (let i = 0; i < 40; i++) {
      c.fillStyle = `rgba(255,255,255,${0.05 + rnd() * 0.08})`;
      c.beginPath();
      c.arc(x + rnd() * w, y + rnd() * h, 8 + rnd() * 30, 0, Math.PI * 2);
      c.fill();
    }
    stick(c, 360, 640, 360, '#150204');
  });
  // « Soupir » dessiné à la main : gros, contour noir épais, blanc, légèrement penché.
  ctx.save();
  ctx.translate(210, 300);
  ctx.rotate(-0.09);
  const tb0 = drawLines(ctx, { lines: ['하아…'], cx: 0, cy: 0, font: `bold {s}px ${SANS}`, size: 120, fill: '#fff', stroke: '#111', strokeWidth: 12 });
  ctx.restore();
  // Boîte mesurée dans le repère tourné : on prend l'englobante des quatre coins après rotation.
  const rot = (x, y) => ({ x: 210 + x * Math.cos(-0.09) - y * Math.sin(-0.09), y: 300 + x * Math.sin(-0.09) + y * Math.cos(-0.09) });
  const pts = [rot(tb0.x, tb0.y), rot(tb0.x + tb0.width, tb0.y), rot(tb0.x, tb0.y + tb0.height), rot(tb0.x + tb0.width, tb0.y + tb0.height)];
  const tb = box(Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y)));
  region(regions, { kind: 'free_text', shape: 'none', bbox: tb, textBox: tb, text: '하아…', lang: 'ko', fill: '#a01620', ink: '#ffffff' });
});

page('q06-sfx-stylised', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 560, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#ffe27a', '#ff9a3c');
    for (let i = 0; i < 24; i++) {
      c.strokeStyle = 'rgba(255,255,255,0.5)';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(x + w / 2, y + h / 2);
      c.lineTo(x + w / 2 + Math.cos(i / 24 * Math.PI * 2) * 600, y + h / 2 + Math.sin(i / 24 * Math.PI * 2) * 600);
      c.stroke();
    }
    stick(c, 170, 470, 170);
  });
  // Onomatopée géante, cisaillée, contour épais.
  ctx.save();
  ctx.translate(330, 260);
  ctx.transform(1, 0, -0.25, 1, 0, 0);
  const tb0 = drawLines(ctx, { lines: ['ドン！'], cx: 0, cy: 0, font: `900 {s}px ${SANS}`, size: 170, fill: '#e01818', stroke: '#fff', strokeWidth: 16 });
  ctx.restore();
  const sh = (x, y) => ({ x: 330 + x - 0.25 * y, y: 260 + y });
  const pts = [sh(tb0.x, tb0.y), sh(tb0.x + tb0.width, tb0.y), sh(tb0.x, tb0.y + tb0.height), sh(tb0.x + tb0.width, tb0.y + tb0.height)];
  const tb = box(Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y)));
  region(regions, { kind: 'sfx', shape: 'none', voice: 'shout', bbox: tb, textBox: tb, text: 'ドン！', lang: 'ja', fill: '#ffb040', ink: '#e01818' });
  const b = { x: 330, y: 620, width: 270, height: 120 };
  ovalBubble(ctx, b);
  const lines = ['ひどい音', 'だな…'];
  const t = drawLines(ctx, { lines, cx: 465, cy: 680, font: `bold {s}px ${SANS}`, size: 30 });
  region(regions, { kind: 'bubble', shape: 'oval', bbox: b, textBox: t, text: lines.join(''), lang: 'ja', fill: '#ffffff', ink: '#111111' });
  panel(ctx, 20, 600, 290, 280, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#cde', '#fff');
    stick(c, x + 150, y + 200, 120);
  });
});

page('q07-demonic-jagged', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 860, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#1a0a2a', '#5a1030');
    hills(c, x, y, w, h, '#0a0412');
    stick(c, 320, 700, 280, '#d8c0a0');
  });
  const b = { x: 60, y: 90, width: 520, height: 280 };
  jagged(ctx, b, '#050505', '#f2f2f2', 22, 0.18);
  const lines = ['너희 모두', '내 것이 될 것이다'];
  const tb = drawLines(ctx, { lines, cx: 320, cy: 230, font: `900 {s}px ${SERIF}`, size: 46, fill: '#fff', wobble: 4 });
  region(regions, { kind: 'bubble', shape: 'jagged', voice: 'demonic', bbox: b, textBox: tb, text: lines.join(' '), lang: 'ko', fill: '#050505', ink: '#ffffff' });
  const n = { x: 90, y: 470, width: 230, height: 100 };
  ovalBubble(ctx, n);
  const nl = ['…누구냐?'];
  const nt = drawLines(ctx, { lines: nl, cx: 205, cy: 520, font: `bold {s}px ${SANS}`, size: 30 });
  region(regions, { kind: 'bubble', shape: 'oval', voice: 'normal', bbox: n, textBox: nt, text: '…누구냐?', lang: 'ko', fill: '#ffffff', ink: '#111111' });
});

page('q08-robotic-monitor', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 860, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#2a3a4a', '#8aa0b0');
    c.fillStyle = '#4a5a68';
    c.fillRect(x, y + h * 0.7, w, h * 0.3);
    // robot : tête carrée, corps rectangle
    c.fillStyle = '#9aa7b2';
    c.fillRect(x + 380, y + 360, 150, 120);
    c.fillRect(x + 360, y + 490, 190, 230);
    c.fillStyle = '#2a2a2a';
    c.fillRect(x + 410, y + 400, 30, 22);
    c.fillRect(x + 470, y + 400, 30, 22);
    stick(c, x + 150, y + 620, 200);
  });
  // Bulle « moniteur » carrée, écran vert, police à chasse fixe.
  const b = { x: 50, y: 70, width: 430, height: 190 };
  ctx.fillStyle = '#c0c8cf';
  ctx.fillRect(b.x, b.y, b.width, b.height);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 4;
  ctx.strokeRect(b.x, b.y, b.width, b.height);
  ctx.fillStyle = '#06241a';
  ctx.fillRect(b.x + 14, b.y + 14, b.width - 28, b.height - 28);
  const lines = ['SYSTEM ERROR.', 'RETURNING TO BASE', 'IN 10 SECONDS.'];
  const tb = drawLines(ctx, { lines, cx: b.x + b.width / 2, cy: b.y + b.height / 2, font: `bold {s}px ${MONO}`, size: 25, fill: '#7dffa8' });
  region(regions, { kind: 'bubble', shape: 'rect', voice: 'robotic', bbox: b, textBox: tb, text: lines.join(' '), lang: 'en', fill: '#06241a', ink: '#7dffa8' });
  const n = { x: 70, y: 330, width: 240, height: 100 };
  ovalBubble(ctx, n);
  const nt = drawLines(ctx, { lines: ['Understood.'], cx: 190, cy: 380, font: `bold {s}px ${SANS}`, size: 30 });
  region(regions, { kind: 'bubble', shape: 'oval', voice: 'normal', bbox: n, textBox: nt, text: 'Understood.', lang: 'en', fill: '#ffffff', ink: '#111111' });
});

page('q09-vertical-ja', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 860, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#d6e6ff', '#fff', '#7aa874');
    stick(c, 300, 740, 200);
  });
  const defs = [
    { b: { x: 430, y: 60, width: 150, height: 330 }, cols: ['今日は', 'いい天気だ'], size: 30 },
    { b: { x: 250, y: 120, width: 130, height: 290 }, cols: ['そうだね、', '散歩しよう'], size: 27 },
    { b: { x: 70, y: 70, width: 130, height: 250 }, cols: ['行こう！'], size: 34 },
  ];
  for (const d of defs) {
    ovalBubble(ctx, d.b);
    const colW = d.size * 1.35;
    const rightX = d.b.x + d.b.width / 2 + ((d.cols.length - 1) * colW) / 2;
    const len = Math.max(...d.cols.map((c) => [...c].length));
    const top = d.b.y + d.b.height / 2 - (len * d.size * 1.08) / 2;
    const tb = drawVertical(ctx, { columns: d.cols, rightX, top, font: `bold {s}px ${SANS}`, size: d.size });
    region(regions, { kind: 'bubble', shape: 'oval', dir: 'vertical', bbox: d.b, textBox: tb, text: d.cols.join(''), lang: 'ja', fill: '#ffffff', ink: '#111111' });
  }
});

page('q10-mixed-ko-zh', (ctx, regions) => {
  paper(ctx);
  panel(ctx, 20, 20, 600, 420, (c, x, y, w, h) => {
    scene(c, x, y, w, h, '#ffd0d8', '#fff0f2', '#9ab870');
    stick(c, 150, 340, 150);
    stick(c, 480, 340, 150, '#2a4a8a');
  });
  const k = { x: 40, y: 40, width: 230, height: 120 };
  ovalBubble(ctx, k);
  const kl = ['안녕하세요!', '오랜만이에요'];
  const kt = drawLines(ctx, { lines: kl, cx: 155, cy: 100, font: `bold {s}px ${SANS}`, size: 26 });
  region(regions, { kind: 'bubble', shape: 'oval', bbox: k, textBox: kt, text: kl.join(' '), lang: 'ko', fill: '#ffffff', ink: '#111111' });
  const z = { x: 360, y: 60, width: 240, height: 130 };
  ovalBubble(ctx, z);
  const zl = ['好久不见，', '你还好吗？'];
  const zt = drawLines(ctx, { lines: zl, cx: 480, cy: 125, font: `bold {s}px ${SANS}`, size: 28 });
  region(regions, { kind: 'bubble', shape: 'oval', bbox: z, textBox: zt, text: zl.join(''), lang: 'zh', fill: '#ffffff', ink: '#111111' });
  panel(ctx, 20, 460, 600, 420, (c, x, y, w, h) => {
    sky(c, x, y, w, h, '#20304a', '#6a8ab0');
    hills(c, x, y, w, h, '#102030');
    stick(c, 300, 780, 160, '#e8e8f0');
  });
  const nl = ['그날 밤, 모든 것이 바뀌었다.'];
  const nt = drawLines(ctx, { lines: nl, cx: 320, cy: 520, font: `{s}px ${SANS}`, size: 30, fill: '#fff', stroke: '#101828', strokeWidth: 4 });
  region(regions, { kind: 'narration', shape: 'none', bbox: nt, textBox: nt, text: nl[0], lang: 'ko', fill: '#2a4060', ink: '#ffffff' });
  const w2 = { x: 330, y: 640, width: 260, height: 110 };
  ovalBubble(ctx, w2);
  const wl = ['我们走吧！'];
  const wt = drawLines(ctx, { lines: wl, cx: 460, cy: 695, font: `bold {s}px ${SANS}`, size: 30 });
  region(regions, { kind: 'bubble', shape: 'oval', bbox: w2, textBox: wt, text: wl[0], lang: 'zh', fill: '#ffffff', ink: '#111111' });
});

await mkdir(OUT, { recursive: true });
for (const p of pages) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const regions = [];
  p.build(ctx, regions);
  await sharp(canvas.toBuffer('image/png')).webp({ quality: 88 }).toFile(path.join(OUT, `${p.name}.webp`));
  truth.push({ name: p.name, width: W, height: H, regions });
}
await writeFile(path.join(OUT, 'quality.json'), `${JSON.stringify(truth, null, 1)}\n`);
console.log(`Écrit ${pages.length} pages dans ${OUT} (${truth.reduce((n, t) => n + t.regions.length, 0)} régions de vérité terrain).`);
