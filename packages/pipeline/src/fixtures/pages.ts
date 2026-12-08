import type { Lang } from '../langs.js';
import { ADVANCE, GLYPH_H, GLYPH_W, glyph } from './font.js';
import { encodeGrayscalePng } from './png.js';

export interface FixtureBubble {
  /** Centre et demi-axes de l'ellipse, en pixels. */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Texte rendu avec la police bitmap (majuscules ASCII). */
  text: string;
}

export interface FixturePage {
  name: string;
  sourceLang: Lang;
  width: number;
  height: number;
  /** Cases (x, y, w, h) : simples cadres gris clair. */
  panels: Array<[number, number, number, number]>;
  bubbles: FixtureBubble[];
}

/**
 * 3 pages générées par le projet (aucun scan, aucune œuvre existante) : cases + bulles ellipsiques.
 * Pas de police CJK embarquée : la page « ja » porte du japonais en romaji (rendu bitmap) ;
 * `pages.json` conserve la vérité terrain (texte attendu) pour comparer avec l'OCR réel.
 */
export const FIXTURE_PAGES: FixturePage[] = [
  {
    name: 'page-01-ja',
    sourceLang: 'ja',
    width: 600,
    height: 900,
    panels: [
      [20, 20, 560, 400],
      [20, 440, 270, 440],
      [310, 440, 270, 440],
    ],
    bubbles: [
      { cx: 450, cy: 130, rx: 110, ry: 70, text: 'KONNICHIWA!' },
      { cx: 170, cy: 280, rx: 120, ry: 75, text: 'GENKI DESU KA?' },
      { cx: 160, cy: 600, rx: 100, ry: 70, text: 'HAI, GENKI DESU.' },
      { cx: 440, cy: 720, rx: 110, ry: 70, text: 'ITTEKIMASU!' },
    ],
  },
  {
    name: 'page-02-ja',
    sourceLang: 'ja',
    width: 600,
    height: 900,
    panels: [
      [20, 20, 560, 260],
      [20, 300, 560, 280],
      [20, 600, 560, 280],
    ],
    bubbles: [
      { cx: 460, cy: 120, rx: 100, ry: 65, text: 'OISHII!' },
      { cx: 150, cy: 180, rx: 110, ry: 65, text: 'MOU ICHIDO!' },
      { cx: 300, cy: 440, rx: 150, ry: 80, text: 'ARIGATOU GOZAIMASU.' },
    ],
  },
  {
    name: 'page-03-en',
    sourceLang: 'en',
    width: 600,
    height: 900,
    panels: [
      [20, 20, 560, 420],
      [20, 460, 560, 420],
    ],
    bubbles: [
      { cx: 150, cy: 120, rx: 110, ry: 70, text: 'GOOD MORNING!' },
      { cx: 450, cy: 280, rx: 120, ry: 75, text: 'WHERE ARE YOU GOING?' },
      { cx: 300, cy: 650, rx: 140, ry: 80, text: 'TO THE LIBRARY.' },
    ],
  },
];

const SCALE = 3;

function wrap(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur === '' ? word : `${cur} ${word}`;
    if (next.length > maxChars && cur !== '') {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

/** Rendu raster déterministe d'une page (niveaux de gris). */
export function renderFixturePage(page: FixturePage): Buffer {
  const { width, height } = page;
  const px = new Uint8Array(width * height).fill(255);
  const set = (x: number, y: number, v: number): void => {
    if (x >= 0 && y >= 0 && x < width && y < height) px[y * width + x] = v;
  };

  for (const [x, y, w, h] of page.panels) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, 215);
    for (let i = x; i < x + w; i++) for (const t of [0, 1, 2]) {
      set(i, y + t, 0);
      set(i, y + h - 1 - t, 0);
    }
    for (let j = y; j < y + h; j++) for (const t of [0, 1, 2]) {
      set(x + t, j, 0);
      set(x + w - 1 - t, j, 0);
    }
  }

  for (const b of page.bubbles) {
    for (let j = Math.floor(b.cy - b.ry) - 2; j <= Math.ceil(b.cy + b.ry) + 2; j++) {
      for (let i = Math.floor(b.cx - b.rx) - 2; i <= Math.ceil(b.cx + b.rx) + 2; i++) {
        const d = ((i - b.cx) / b.rx) ** 2 + ((j - b.cy) / b.ry) ** 2;
        if (d <= 1) set(i, j, 255);
        else if (d <= 1.06) set(i, j, 0);
      }
    }
    const maxChars = Math.max(4, Math.floor((b.rx * 1.5) / (ADVANCE * SCALE)));
    const lines = wrap(b.text, maxChars);
    const lineH = (GLYPH_H + 2) * SCALE;
    let top = Math.round(b.cy - (lines.length * lineH) / 2);
    for (const line of lines) {
      let left = Math.round(b.cx - (line.length * ADVANCE * SCALE) / 2);
      for (const ch of line) {
        glyph(ch).forEach((row, gy) => {
          for (let gx = 0; gx < GLYPH_W; gx++) {
            if (row[gx] !== '1') continue;
            for (let dy = 0; dy < SCALE; dy++)
              for (let dx = 0; dx < SCALE; dx++) set(left + gx * SCALE + dx, top + gy * SCALE + dy, 0);
          }
        });
        left += ADVANCE * SCALE;
      }
      top += lineH;
    }
  }
  return encodeGrayscalePng(width, height, px);
}
