/**
 * Familles à nom propre pour les polices BD embarquées (voir `fonts.ts`) : elles ne peuvent jamais
 * entrer en conflit avec les polices de la page.
 */
export const COMIC_FAMILY = 'Overlay Comic Neue';
export const DISPLAY_FAMILY = 'Overlay Bangers';
/** Comic Neue Light (murmure) : famille à part, chargée à la demande. */
export const LIGHT_FAMILY = 'Overlay Comic Neue Light';
/** Voix robotique : chasse fixe, polices système (aucune police embarquée). */
export const MONO_STACK = '"DejaVu Sans Mono", "Liberation Mono", "Courier New", Menlo, Consolas, ui-monospace, monospace';

/** Pile CSS complète : police embarquée, puis repli système proche (si le chargement échouait). */
export const FONT_STACKS = {
  comic: `"${COMIC_FAMILY}", "Comic Neue", "Comic Sans MS", "Chalkboard SE", "Segoe UI", system-ui, sans-serif`,
  display: `"${DISPLAY_FAMILY}", Bangers, Impact, "Arial Black", sans-serif`,
  light: `"${LIGHT_FAMILY}", "Comic Neue", "Comic Sans MS", "Chalkboard SE", "Segoe UI", system-ui, sans-serif`,
  mono: MONO_STACK,
} as const;

/**
 * Familles système génériques par écriture, essayées après la police BD (Latin) : aucune police n'est
 * embarquée pour ces écritures, on s'en remet à ce que le système installe (Noto, puis polices natives).
 */
const SCRIPT_FALLBACKS = {
  arabic: ['Noto Sans Arabic', 'Segoe UI', 'Tahoma', 'Geeza Pro', 'Arial'],
  hebrew: ['Noto Sans Hebrew', 'Arial Hebrew', 'Segoe UI', 'Arial'],
  devanagari: ['Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari', 'Mangal'],
  bengali: ['Noto Sans Bengali', 'Nirmala UI', 'Kohinoor Bangla', 'Vrinda'],
  tamil: ['Noto Sans Tamil', 'Nirmala UI', 'Tamil Sangam MN', 'Latha'],
  telugu: ['Noto Sans Telugu', 'Nirmala UI', 'Telugu Sangam MN', 'Gautami'],
  gujarati: ['Noto Sans Gujarati', 'Nirmala UI', 'Gujarati Sangam MN', 'Shruti'],
  kannada: ['Noto Sans Kannada', 'Nirmala UI', 'Kannada Sangam MN', 'Tunga'],
  malayalam: ['Noto Sans Malayalam', 'Nirmala UI', 'Malayalam Sangam MN', 'Kartika'],
  gurmukhi: ['Noto Sans Gurmukhi', 'Nirmala UI', 'Gurmukhi Sangam MN', 'Raavi'],
  sinhala: ['Noto Sans Sinhala', 'Nirmala UI', 'Sinhala Sangam MN', 'Iskoola Pota'],
  thai: ['Noto Sans Thai', 'Leelawadee UI', 'Thonburi', 'Tahoma'],
  khmer: ['Noto Sans Khmer', 'Leelawadee UI', 'Khmer Sangam MN', 'Khmer UI'],
  lao: ['Noto Sans Lao', 'Leelawadee UI', 'Lao Sangam MN', 'DokChampa'],
  myanmar: ['Noto Sans Myanmar', 'Myanmar Text', 'Myanmar Sangam MN'],
  georgian: ['Noto Sans Georgian', 'Segoe UI', 'Sylfaen'],
  armenian: ['Noto Sans Armenian', 'Segoe UI', 'Sylfaen'],
  ethiopic: ['Noto Sans Ethiopic', 'Nyala', 'Kefa'],
  cyrillic: ['Noto Sans', 'Segoe UI', 'Arial'],
  greek: ['Noto Sans', 'Segoe UI', 'Arial'],
  japanese: ['Noto Sans CJK JP', 'Noto Sans JP', 'Hiragino Sans', 'Yu Gothic', 'Meiryo'],
  korean: ['Noto Sans CJK KR', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic'],
  hans: ['Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei'],
  hant: ['Noto Sans CJK TC', 'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei'],
} as const;

type Script = keyof typeof SCRIPT_FALLBACKS;

const LANG_SCRIPT: Readonly<Record<string, Script>> = {
  ar: 'arabic', fa: 'arabic', ur: 'arabic',
  he: 'hebrew',
  hi: 'devanagari', mr: 'devanagari', ne: 'devanagari',
  bn: 'bengali', ta: 'tamil', te: 'telugu', gu: 'gujarati', kn: 'kannada', ml: 'malayalam', pa: 'gurmukhi', si: 'sinhala',
  th: 'thai', km: 'khmer', lo: 'lao', my: 'myanmar',
  ka: 'georgian', hy: 'armenian', am: 'ethiopic',
  ru: 'cyrillic', uk: 'cyrillic', bg: 'cyrillic', sr: 'cyrillic', mk: 'cyrillic', mn: 'cyrillic', kk: 'cyrillic',
  el: 'greek',
  ja: 'japanese', ko: 'korean',
};

/** Écriture d'une langue (BCP-47), ou undefined pour les langues à écriture latine. */
function scriptOf(langCode: string): Script | undefined {
  const [primary = '', ...rest] = langCode.toLowerCase().split(/[-_]/);
  if (primary === 'zh') return rest.some((p) => ['hant', 'tw', 'hk', 'mo'].includes(p)) ? 'hant' : 'hans';
  return LANG_SCRIPT[primary];
}

const quoted = (families: readonly string[]): string => families.map((f) => `"${f}"`).join(', ');

/**
 * Piles de polices pour une langue cible : Comic Neue / Bangers d'abord (écriture latine, chiffres,
 * ponctuation), puis des familles système génériques de l'écriture de la langue, puis `sans-serif`.
 * Langues latines ou inconnues : piles inchangées (`FONT_STACKS`). Aucune police n'est embarquée pour les autres écritures.
 */
export function fontStackFor(langCode: string | undefined): { readonly comic: string; readonly display: string; readonly mono: string; readonly light: string } {
  const script = langCode ? scriptOf(langCode) : undefined;
  if (!script) return FONT_STACKS;
  const extra = quoted(SCRIPT_FALLBACKS[script]);
  const withScript = (stack: string): string => stack.replace(/, sans-serif$/, `, ${extra}, sans-serif`);
  return { comic: withScript(FONT_STACKS.comic), display: withScript(FONT_STACKS.display), mono: FONT_STACKS.mono, light: withScript(FONT_STACKS.light) };
}
