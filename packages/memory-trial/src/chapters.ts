import type { FixtureBubble, FixturePage } from '@manga/pipeline';
import type { CharacterInput, GlossaryEntryInput } from '@manga/series-memory';

/**
 * 3 « chapitres » de test créés par le projet (CC0, aucune œuvre existante) pour l'essai réel de la mémoire de série.
 * Série inventée : le sabre « 月影の刃 » (glossaire verrouillé) et le guerrier Kotetsu (tic verbal « でござる »).
 */
export const SERIES_ID = 'essai-lame-lune';
export const TARGET_LANG = 'fr';

/** Terme verrouillé : technique/objet inventé, rendu français imposé. */
export const LOCKED_TERM = { source: '月影の刃', target: "Lame d'Ombre-Lune" } as const;

export const GLOSSARY: GlossaryEntryInput[] = [
  {
    id: 'term-tsukikage',
    seriesId: SERIES_ID,
    sourceTerm: LOCKED_TERM.source,
    translations: { fr: LOCKED_TERM.target },
    category: 'item',
    locked: true,
    avoid: { fr: ['Lame du clair de lune', "Lame de l'ombre de la lune", 'Lame de lune', 'Lame de la Lune'] },
    notes: 'sabre ancestral de Kotetsu',
  },
];

export const CHARACTERS: CharacterInput[] = [
  {
    id: 'char-kotetsu',
    seriesId: SERIES_ID,
    sourceName: '小鉄',
    names: { fr: 'Kotetsu' },
    // Marqueurs de sa façon de parler : le rappel de mémoire les retrouve même quand son nom n'est pas dans la page.
    aliases: ['拙者', 'でござる'],
    gender: 'male',
    register: 'vouvoiement',
    verbalTics: ['finit ses phrases par « でござる » (guerrier à la langue archaïque : rendre par un français légèrement désuet)'],
    notes: 'parle de lui-même avec « 拙者 » ; ton solennel, jamais familier',
  },
  {
    id: 'char-mio',
    seriesId: SERIES_ID,
    sourceName: 'ミオ',
    names: { fr: 'Mio' },
    gender: 'female',
    register: 'tutoiement',
    verbalTics: [],
    notes: 'compagne de route de Kotetsu, ton franc et familier',
  },
];

export interface TrialChapter {
  chapterId: string;
  pages: FixturePage[];
}

const WIDTH = 600;
const HEIGHT = 900;
const PANELS: FixturePage['panels'] = [
  [20, 20, 560, 400],
  [20, 440, 270, 440],
  [310, 440, 270, 440],
];
const SLOTS = [
  { cx: 400, cy: 130, rx: 165, ry: 85 },
  { cx: 200, cy: 300, rx: 160, ry: 85 },
  { cx: 155, cy: 650, rx: 125, ry: 85 },
] as const;

type Line = string[];

function page(name: string, bubbles: Line[]): FixturePage {
  return {
    name,
    sourceLang: 'ja',
    width: WIDTH,
    height: HEIGHT,
    panels: PANELS,
    bubbles: bubbles.map((lines, i): FixtureBubble => ({ ...SLOTS[i]!, text: lines.join(''), lines })),
  };
}

export const TRIAL_CHAPTERS: TrialChapter[] = [
  {
    chapterId: 'chapitre-1',
    pages: [
      page('ch1-p1', [
        ['小鉄、今日こそ', '月影の刃を見せてくれ！'],
        ['よかろう。', '拙者の月影の刃、', 'とくと見るで', 'ござる！'],
        ['その刃は村を', '守るための', 'ものでござる。'],
      ]),
      page('ch1-p2', [
        ['すごい！これが', '月影の刃なのね。'],
        ['まだ序の口で', 'ござるよ。'],
        ['じゃあ、次の', '村へ行こう！'],
      ]),
    ],
  },
  {
    chapterId: 'chapitre-2',
    pages: [
      page('ch2-p1', [
        ['森の奥に', '妖が出るでござる。'],
        ['大丈夫、', '月影の刃があるもの！'],
        ['油断は', '禁物でござるぞ。'],
      ]),
      page('ch2-p2', [
        ['わあ、', '妖が逃げていく！'],
        ['これが', '月影の刃の', '力でござる。'],
        ['やったね、小鉄！'],
      ]),
    ],
  },
  {
    chapterId: 'chapitre-3',
    pages: [
      page('ch3-p1', [
        ['小鉄、どうして', '刀に名前を', 'つけたの？'],
        ['月影の刃は', '師匠の形見', 'でござる。'],
        ['そっか。', '大事に', 'しなきゃね。'],
      ]),
      page('ch3-p2', [
        ['いざ、月影の刃を', '抜くでござる！'],
        ['がんばって、小鉄！'],
        ['拙者に', 'お任せあれ', 'でござる。'],
      ]),
    ],
  },
];

export interface TruthChapter {
  chapterId: string;
  pages: Array<{ name: string; sourceLang: 'ja'; width: number; height: number; bubbles: Array<{ text: string; cx: number; cy: number; rx: number; ry: number }> }>;
}

/** Vérité terrain écrite dans `fixtures/chapters.json` (texte attendu par bulle). */
export function chaptersTruth(): TruthChapter[] {
  return TRIAL_CHAPTERS.map((c) => ({
    chapterId: c.chapterId,
    pages: c.pages.map((p) => ({
      name: p.name,
      sourceLang: 'ja' as const,
      width: p.width,
      height: p.height,
      bubbles: p.bubbles.map((b) => ({ text: b.text, cx: b.cx, cy: b.cy, rx: b.rx, ry: b.ry })),
    })),
  }));
}
