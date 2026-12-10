/** Mesure la largeur en pixels d'une ligne de texte (à une taille de police fixée par l'appelant). */
export type MeasureLine = (text: string) => number;

/** Langues dont l'écriture n'a pas d'espaces entre les mots : la césure passe par la segmentation en mots. */
const NO_SPACE_LANGS: ReadonlySet<string> = new Set(['th', 'km', 'lo', 'my', 'ja', 'zh']);

/** Sous-étiquette de langue principale en minuscules (`zh-Hans` → `zh`). */
function primaryLang(lang: string | undefined): string {
  return (lang ?? '').split(/[-_]/)[0]?.toLowerCase() ?? '';
}

/** Vrai si la langue s'écrit sans espaces entre les mots (thaï, khmer, lao, birman, japonais, chinois). */
export function isSpacelessLang(lang: string | undefined): boolean {
  return NO_SPACE_LANGS.has(primaryLang(lang));
}

interface SegmentLike {
  segment: string;
  isWordLike?: boolean;
}
interface SegmenterLike {
  segment(input: string): Iterable<SegmentLike>;
}
type SegmenterCtor = new (locale?: string, options?: { granularity: string }) => SegmenterLike;

function makeSegmenter(granularity: 'grapheme' | 'word', lang: string | undefined): SegmenterLike | undefined {
  const Ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (!Ctor) return undefined;
  try {
    return new Ctor(lang || undefined, { granularity });
  } catch {
    return new Ctor(undefined, { granularity });
  }
}

/**
 * Repli sans `Intl.Segmenter` : un point de code de base suivi de ses signes combinants (voyelles et accents
 * indiens, thaï, khmer…), des jonctions ZWJ et des consonnes suivant un virama (conjoints).
 */
const GRAPHEME_FALLBACK =
  /[\s\S](?:[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0C4D\u0CCD\u0D4D\u17D2\u1039][\s\S]|\u200D[\s\S]|[\p{M}\u200C])*/gu;

/** Découpe en graphèmes (jamais un signe combinant séparé de sa lettre de base). */
export function splitGraphemes(text: string, lang?: string): string[] {
  const seg = makeSegmenter('grapheme', lang);
  if (seg) return Array.from(seg.segment(text), (s) => s.segment);
  return text.match(GRAPHEME_FALLBACK) ?? [];
}

/**
 * Découpe un mot sans espaces en unités de césure par segmentation en mots (`Intl.Segmenter`), la
 * ponctuation restant collée au mot précédent. Sans segmenteur, ou hors langues sans espaces : le mot entier.
 */
export function splitWords(word: string, lang?: string): string[] {
  if (!isSpacelessLang(lang)) return [word];
  const seg = makeSegmenter('word', lang);
  if (!seg) return [word];
  const out: string[] = [];
  for (const s of seg.segment(word)) {
    if (!s.isWordLike && out.length > 0) out[out.length - 1] += s.segment;
    else out.push(s.segment);
  }
  return out.length > 0 ? out : [word];
}

/** Coupe un mot trop large par graphème (textes sans espaces, mots très longs) : ne sépare jamais une lettre de ses signes. */
function breakWord(word: string, maxWidth: number, measure: MeasureLine, lang: string | undefined): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of splitGraphemes(word, lang)) {
    if (line && measure(line + ch) > maxWidth) {
      out.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) out.push(line);
  return out;
}

interface Unit {
  text: string;
  /** Collé à l'unité précédente (même mot segmenté) : pas d'espace entre les deux. */
  glue: boolean;
}

function unitsOf(paragraph: string, lang: string | undefined): Unit[] {
  const units: Unit[] = [];
  for (const word of paragraph.split(/\s+/)) {
    if (word === '') continue;
    splitWords(word, lang).forEach((text, i) => units.push({ text, glue: i > 0 }));
  }
  return units;
}

/**
 * Retours à la ligne glouts : coupe aux espaces (et aux frontières de mots pour thaï, khmer, lao, birman,
 * japonais, chinois quand `lang` est donnée), respecte les retours explicites (`\n`) et coupe par graphème les
 * mots plus larges que `maxWidth`. Ne retourne aucune ligne vide.
 */
/** Marqueur d'espace insécable (zone d'usage privé : jamais coupé par `\\s`). */
const TIGHT = '\uE000';

export function wrapText(text: string, maxWidth: number, rawMeasure: MeasureLine, lang?: string): string[] {
  const lines: string[] = [];
  // Typographie française : pas de retour à la ligne avant « ? ! : ; » ni après « « » (l'espace est insécable : un marqueur, rendu en espace).
  const measure: MeasureLine = (t) => rawMeasure(t.replaceAll(TIGHT, ' '));
  const tight = text.replace(/[ \t]+([?!:;»])/g, `${TIGHT}$1`).replace(/(«)[ \t]+/g, `$1${TIGHT}`);
  for (const paragraph of tight.split(/\r?\n/)) {
    let line = '';
    for (const unit of unitsOf(paragraph, lang)) {
      const candidate = line ? `${line}${unit.glue ? '' : ' '}${unit.text}` : unit.text;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (measure(unit.text) <= maxWidth) {
        line = unit.text;
      } else {
        const parts = breakWord(unit.text, maxWidth, measure, lang);
        line = parts.pop() ?? '';
        lines.push(...parts);
      }
    }
    if (line) lines.push(line);
  }
  return lines.map((l) => l.replaceAll(TIGHT, ' '));
}
