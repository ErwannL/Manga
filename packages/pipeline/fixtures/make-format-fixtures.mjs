#!/usr/bin/env node
// Génère les pages de test « formats » (webtoon, manga vertical, manhua, comics) : CC0, créées par le projet.
//
//   node packages/pipeline/fixtures/make-format-fixtures.mjs
//
// Rendu : Chromium (Playwright, déjà utilisé par `npm run fixtures:generate`) + polices Noto Sans CJK (SIL OFL 1.1, paquet
// `fonts-noto-cjk`). Aucune œuvre existante : cases, aplats, dégradés et dialogues banals inventés, tout est dessiné par ce
// script. Sortie : `packages/pipeline/fixtures/formats/*.png` et `formats.json` (vérité terrain : bulles en pixels).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'formats');
const FONT = { ja: 'Noto Sans CJK JP', ko: 'Noto Sans CJK KR', zh: 'Noto Sans CJK SC', en: 'Noto Sans CJK JP' };

/**
 * @typedef {{ id: string, cx: number, cy: number, rx: number, ry: number, lines: string[], vertical?: boolean, fill?: string, size?: number }} Bubble
 * @typedef {{ name: string, format: string, sourceLang: 'ja'|'ko'|'zh'|'en', readingDirection: 'rtl'|'ltr'|'ttb', width: number, height: number, background: string, panels: Array<{x:number,y:number,w:number,h:number,fill:string}>, bubbles: Bubble[] }} Page
 */

/** Dégradés de scène d'un webtoon : une bande de couleur toutes les ~1000 px. */
const STRIP_SCENES = ['#9ec9ff', '#ffd1e0', '#bfe8c4', '#ffe3a3', '#d3c4f5', '#a8e0e8'];

/** @type {Page[]} */
export const PAGES = [
  {
    name: 'format-webtoon-ko',
    format: 'webtoon',
    sourceLang: 'ko',
    readingDirection: 'ttb',
    width: 800,
    height: 6000,
    background: `linear-gradient(to bottom, ${STRIP_SCENES.map((c, i) => `${c} ${(i / STRIP_SCENES.length) * 100}%, ${c} ${((i + 1) / STRIP_SCENES.length) * 100 - 3}%`).join(', ')})`,
    // Cases pleine largeur séparées de gouttières blanches, comme une bande défilante.
    panels: [0, 1, 2, 3, 4, 5].map((i) => ({ x: 40, y: 80 + i * 1000, w: 720, h: 840, fill: 'rgba(255,255,255,0.18)' })),
    // Deux bulles (b2, b4) tombent dans une zone de recouvrement entre deux tranches de 1120 px (pas ≈ 976 px).
    bubbles: [
      { id: 'b1', cx: 400, cy: 400, rx: 250, ry: 90, lines: ['안녕! 오늘 날씨가 좋네.'], fill: '#ffffff' },
      { id: 'b2', cx: 520, cy: 1045, rx: 230, ry: 85, lines: ['응, 공원에 가자!'], fill: '#fff6c9' },
      { id: 'b3', cx: 300, cy: 2300, rx: 240, ry: 100, lines: ['도시락도', '챙겼어.'], fill: '#ffffff' },
      { id: 'b4', cx: 430, cy: 3000, rx: 250, ry: 95, lines: ['정말? 고마워!'], fill: '#e5f4ff' },
      { id: 'b5', cx: 520, cy: 4300, rx: 220, ry: 100, lines: ['저기 봐,', '벚꽃이 폈어.'], fill: '#ffffff' },
      { id: 'b6', cx: 330, cy: 5400, rx: 240, ry: 90, lines: ['내년에도 또 오자.'], fill: '#fff0f6' },
    ],
  },
  {
    name: 'format-manga-ja-vertical',
    format: 'manga',
    sourceLang: 'ja',
    readingDirection: 'rtl',
    width: 800,
    height: 1200,
    background: '#ffffff',
    panels: [
      { x: 410, y: 30, w: 360, h: 540, fill: 'repeating-radial-gradient(circle at 0 0, #cfcfcf 0 2px, #f4f4f4 2px 6px)' },
      { x: 30, y: 30, w: 360, h: 540, fill: '#f0f0f0' },
      { x: 410, y: 600, w: 360, h: 570, fill: '#e2e2e2' },
      { x: 30, y: 600, w: 360, h: 570, fill: 'repeating-linear-gradient(135deg, #d0d0d0 0 2px, #f6f6f6 2px 8px)' },
    ],
    // Texte vertical (tategaki) ; ordre de lecture : haut-droite, haut-gauche, bas-droite, bas-gauche.
    bubbles: [
      { id: 'b1', cx: 640, cy: 220, rx: 105, ry: 170, vertical: true, lines: ['おはよう！', '今日はいい天気だね。'], size: 28 },
      { id: 'b2', cx: 200, cy: 280, rx: 90, ry: 130, vertical: true, lines: ['うん、', '公園に行こう！'], size: 30 },
      { id: 'b3', cx: 620, cy: 820, rx: 90, ry: 130, vertical: true, lines: ['お弁当も', '持っていくよ。'], size: 30 },
      { id: 'b4', cx: 200, cy: 940, rx: 100, ry: 150, vertical: true, lines: ['ありがとう！', '楽しみだな。'], size: 30 },
    ],
  },
  {
    name: 'format-manhua-zh',
    format: 'manhua',
    sourceLang: 'zh',
    readingDirection: 'ltr',
    width: 800,
    height: 1200,
    background: 'linear-gradient(160deg, #ffd9a8, #f7a8b8 55%, #9fb8f0)',
    panels: [
      { x: 30, y: 30, w: 740, h: 520, fill: 'linear-gradient(180deg, #7fc8f8, #d5f0ff)' },
      { x: 30, y: 580, w: 360, h: 590, fill: '#f6c59a' },
      { x: 410, y: 580, w: 360, h: 590, fill: '#b8e6b0' },
    ],
    bubbles: [
      { id: 'b1', cx: 250, cy: 190, rx: 190, ry: 85, lines: ['早上好！', '今天天气真好。'], fill: '#fff8d6', size: 30 },
      { id: 'b2', cx: 600, cy: 360, rx: 90, ry: 140, vertical: true, lines: ['是啊，我们', '去公园吧！'], fill: '#e8f4ff', size: 30 },
      { id: 'b3', cx: 210, cy: 860, rx: 150, ry: 85, lines: ['我还带了便当。'], fill: '#ffe9f1', size: 30 },
      { id: 'b4', cx: 590, cy: 880, rx: 150, ry: 85, lines: ['太好了！', '我饿了。'], fill: '#ffffff', size: 30 },
    ],
  },
  {
    name: 'format-comics-en',
    format: 'comics',
    sourceLang: 'en',
    readingDirection: 'ltr',
    width: 800,
    height: 1200,
    background: '#fffdf2',
    panels: [
      { x: 30, y: 30, w: 740, h: 360, fill: '#8fd0ff' },
      { x: 30, y: 420, w: 360, h: 360, fill: '#ffd166' },
      { x: 410, y: 420, w: 360, h: 360, fill: '#ef8f8f' },
      { x: 30, y: 810, w: 740, h: 360, fill: '#b5e48c' },
    ],
    bubbles: [
      { id: 'b1', cx: 250, cy: 170, rx: 200, ry: 80, lines: ['Good morning!', 'Nice weather today.'], size: 28 },
      { id: 'b2', cx: 210, cy: 600, rx: 150, ry: 80, lines: ["Yes, let's go", 'to the park!'], size: 28 },
      { id: 'b3', cx: 590, cy: 600, rx: 150, ry: 80, lines: ['I packed a', 'lunch too.'], size: 28 },
      { id: 'b4', cx: 480, cy: 990, rx: 220, ry: 85, lines: ["You're the best!", 'Race you there?'], size: 28 },
    ],
  },
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** @param {Page} p */
export function renderPageHtml(p) {
  const family = `'${FONT[p.sourceLang]}', sans-serif`;
  const panels = p.panels
    .map((c) => `<div style="position:absolute;left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;background:${c.fill};border:4px solid #000;box-sizing:border-box"></div>`)
    .join('');
  const bubbles = p.bubbles
    .map((b) => {
      const size = b.size ?? 34;
      const lines = b.lines.map((l) => `<div>${esc(l)}</div>`).join('');
      const text = b.vertical
        ? `writing-mode:vertical-rl;text-orientation:upright;letter-spacing:2px;line-height:1.5`
        : `text-align:center;line-height:1.3`;
      return (
        `<div id="${b.id}" lang="${p.sourceLang}" style="position:absolute;left:${b.cx - b.rx}px;top:${b.cy - b.ry}px;width:${2 * b.rx}px;height:${2 * b.ry}px;` +
        `border-radius:50%;background:${b.fill ?? '#fff'};border:3px solid #000;box-sizing:border-box;display:flex;align-items:center;justify-content:center;` +
        `font:700 ${size}px ${family};color:#000"><div style="${text}">${lines}</div></div>`
      );
    })
    .join('');
  return `<!doctype html><html lang="${p.sourceLang}"><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body><div style="position:relative;width:${p.width}px;height:${p.height}px;background:${p.background};overflow:hidden">${panels}${bubbles}</div></body></html>\n`;
}

async function main() {
  const { chromium } = await import('playwright');
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {});
  const truth = [];
  try {
    for (const p of PAGES) {
      const context = await browser.newContext({ viewport: { width: p.width, height: Math.min(p.height, 2000) }, deviceScaleFactor: 1 });
      const tab = await context.newPage();
      await tab.setContent(renderPageHtml(p));
      await tab.evaluate('document.fonts.ready');
      const png = await tab.screenshot({ type: 'png', clip: { x: 0, y: 0, width: p.width, height: p.height }, fullPage: true });
      await writeFile(path.join(OUT, `${p.name}.png`), png);
      await context.close();
      truth.push({
        name: p.name,
        format: p.format,
        sourceLang: p.sourceLang,
        readingDirection: p.readingDirection,
        width: p.width,
        height: p.height,
        // Ordre de lecture attendu = ordre du tableau.
        bubbles: p.bubbles.map((b, i) => ({
          id: b.id,
          order: i,
          text: b.lines.join(''),
          vertical: b.vertical === true,
          bbox: { x: b.cx - b.rx, y: b.cy - b.ry, width: 2 * b.rx, height: 2 * b.ry },
        })),
      });
    }
  } finally {
    await browser.close();
  }
  await writeFile(path.join(OUT, 'formats.json'), `${JSON.stringify(truth, null, 2)}\n`);
  console.log(`${PAGES.length} pages écrites dans ${OUT}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
