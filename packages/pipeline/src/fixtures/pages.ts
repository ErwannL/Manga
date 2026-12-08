import type { SourceLang } from '../langs.js';

export interface FixtureBubble {
  /** Centre et demi-axes de l'ellipse, en pixels. */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Texte attendu (vérité terrain pour l'OCR), en une seule ligne logique. */
  text: string;
  /** Lignes telles que dessinées dans la bulle (leur concaténation, espaces ignorés, redonne `text`). */
  lines: string[];
}

export interface FixturePage {
  name: string;
  sourceLang: SourceLang;
  width: number;
  height: number;
  /** Cases (x, y, w, h) : simples cadres gris clair. */
  panels: Array<[number, number, number, number]>;
  bubbles: FixtureBubble[];
}

/** Police libre (SIL OFL 1.1) utilisée pour le rendu : Noto Sans CJK (variantes JP / KR / SC). */
export const FIXTURE_FONTS: Record<SourceLang, string> = {
  ja: 'Noto Sans CJK JP',
  ko: 'Noto Sans CJK KR',
  zh: 'Noto Sans CJK SC',
  en: 'Noto Sans CJK JP',
};

const WIDTH = 600;
const HEIGHT = 900;
const PANELS: FixturePage['panels'] = [
  [20, 20, 560, 400],
  [20, 440, 270, 440],
  [310, 440, 270, 440],
];
/** Positions communes : une bulle par case. */
const SLOTS = [
  { cx: 400, cy: 130, rx: 165, ry: 85 },
  { cx: 200, cy: 300, rx: 160, ry: 85 },
  { cx: 155, cy: 650, rx: 125, ry: 85 },
] as const;

function page(name: string, sourceLang: SourceLang, texts: Array<{ text: string; lines: string[] }>): FixturePage {
  return {
    name,
    sourceLang,
    width: WIDTH,
    height: HEIGHT,
    panels: PANELS,
    bubbles: texts.map((t, i) => ({ ...SLOTS[i]!, ...t })),
  };
}

/**
 * 4 pages créées par le projet (une par langue source, aucune œuvre existante) : dialogues banals inventés,
 * cases + bulles dessinées par code, texte rendu avec Noto Sans CJK. `pages.json` conserve la vérité terrain.
 */
export const FIXTURE_PAGES: FixturePage[] = [
  page('page-01-ja', 'ja', [
    { text: 'おはよう！今日はいい天気だね。', lines: ['おはよう！', '今日はいい天気だね。'] },
    { text: 'うん、公園に行こう！', lines: ['うん、公園に', '行こう！'] },
    { text: 'お弁当も持っていくよ。', lines: ['お弁当も', '持っていくよ。'] },
  ]),
  page('page-02-ko', 'ko', [
    { text: '안녕! 오늘 날씨가 좋네.', lines: ['안녕! 오늘', '날씨가 좋네.'] },
    { text: '응, 공원에 가자!', lines: ['응, 공원에', '가자!'] },
    { text: '도시락도 챙겼어.', lines: ['도시락도', '챙겼어.'] },
  ]),
  page('page-03-zh', 'zh', [
    { text: '早上好！今天天气真好。', lines: ['早上好！', '今天天气真好。'] },
    { text: '是啊，我们去公园吧！', lines: ['是啊，我们', '去公园吧！'] },
    { text: '我还带了便当。', lines: ['我还带了', '便当。'] },
  ]),
  page('page-04-en', 'en', [
    { text: 'Good morning! Nice weather today.', lines: ['Good morning!', 'Nice weather today.'] },
    { text: "Yes, let's go to the park!", lines: ["Yes, let's go", 'to the park!'] },
    { text: 'I packed a lunch too.', lines: ['I packed a', 'lunch too.'] },
  ]),
];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Document HTML (SVG inline) déterministe de la page ; rendu en PNG par `npm run fixtures:generate`. */
export function renderFixtureHtml(p: FixturePage): string {
  const fontSize = p.sourceLang === 'en' ? 27 : 28;
  const lineH = Math.round(fontSize * 1.3);
  const family = `'${FIXTURE_FONTS[p.sourceLang]}', sans-serif`;
  const parts: string[] = [];
  for (const [x, y, w, h] of p.panels) {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#d7d7d7" stroke="#000" stroke-width="3"/>`);
  }
  for (const b of p.bubbles) {
    parts.push(`<ellipse cx="${b.cx}" cy="${b.cy}" rx="${b.rx}" ry="${b.ry}" fill="#fff" stroke="#000" stroke-width="3"/>`);
    b.lines.forEach((line, i) => {
      const y = Math.round(b.cy + (i - (b.lines.length - 1) / 2) * lineH + fontSize * 0.35);
      parts.push(
        `<text x="${b.cx}" y="${y}" text-anchor="middle" lang="${p.sourceLang}" font-family="${esc(family)}" font-size="${fontSize}" fill="#000">${esc(line)}</text>`,
      );
    });
  }
  return `<!doctype html><html lang="${p.sourceLang}"><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{display:block}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="${p.width}" height="${p.height}" viewBox="0 0 ${p.width} ${p.height}"><rect width="${p.width}" height="${p.height}" fill="#fff"/>${parts.join('')}</svg></body></html>\n`;
}
