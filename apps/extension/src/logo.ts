/**
 * Logo de l'extension : une bulle de cri de manga, dont les pointes sont aussi les rayons d'un soleil (« lumi ») et dont
 * le rayon le plus long est la queue de la bulle, avec le « L » de Lumiraw. Source unique des tracés : le bandeau de
 * lecture les dessine en SVG, et `scripts/render-icons.mjs` en tire les icônes de l'extension, du site et de la PWA.
 */
export const LOGO_COLORS = { tile: '#c8361d', bubble: '#fbf8f1', letter: '#16140f' } as const;

/** Côté du dessin (unités du `viewBox`). */
export const LOGO_VIEW = 128;

/** Pointe de la bulle : angle (degrés, sens horaire depuis la droite) et distance au centre. */
type Tip = readonly [angle: number, radius: number];

const f = (n: number): number => Math.round(n * 10) / 10;

/** Bulle de cri : pointes reliées par des arcs creux (`depth` = distance du creux au centre). */
function shoutBubble(cx: number, cy: number, sx: number, sy: number, depth: number, tips: readonly Tip[]): string {
  const at = (deg: number, r: number): string => {
    const a = (deg * Math.PI) / 180;
    return `${f(cx + Math.cos(a) * r * sx)} ${f(cy + Math.sin(a) * r * sy)}`;
  };
  const [first] = tips;
  if (!first) return '';
  let d = `M${at(...first)}`;
  tips.forEach(([angle], i) => {
    const next = tips[(i + 1) % tips.length]!;
    const to = next[0] < angle ? next[0] + 360 : next[0];
    d += `Q${at((angle + to) / 2, depth)} ${at(...next)}`;
  });
  return `${d}Z`;
}

/** `n` pointes régulières à partir de `start` ; `tail` = rang de la queue. */
const tips = (n: number, start: number, radius: number, tail: number, tailRadius: number, alternate = 0): Tip[] =>
  Array.from({ length: n }, (_, i): Tip => [start + (i * 360) / n, i === tail ? tailRadius : radius * (1 + (i % 2 === 1 ? alternate : -alternate))]);

export interface LogoShape {
  bubble: string;
  letter: string;
}

/** Dessin normal (24 px et plus). */
export const LOGO: LogoShape = {
  bubble: shoutBubble(66, 59, 1, 0.94, 30, tips(10, -18, 54, 4, 79, 0.04)),
  letter: 'M59.5 35h16.500l-4.200 33h20.500l-2.100 16h-37z',
};

/** Dessin simplifié pour 16 px : moins de pointes, lettre droite calée sur la grille des pixels (1 px = 8 unités). */
export const LOGO_SMALL: LogoShape = {
  bubble: shoutBubble(68, 60, 1, 1, 40, tips(8, 0, 58, 3, 84)),
  letter: 'M48 32h16v40h24v16h-40z',
};

export interface LogoSvgOptions {
  shape?: LogoShape;
  /** Rayon des coins du carré ; 0 = plein bord (icône « maskable » de la PWA). */
  radius?: number;
  /** Échelle de la bulle dans le carré (zone sûre des icônes « maskable »). */
  scale?: number;
}

/** Logo complet (carré vermillon, bulle, lettre) en texte SVG. */
export function logoSvg({ shape = LOGO, radius = 30, scale = 1 }: LogoSvgOptions = {}): string {
  const inset = f((LOGO_VIEW * (1 - scale)) / 2);
  const open = scale === 1 ? '<g>' : `<g transform="translate(${inset} ${inset}) scale(${scale})">`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGO_VIEW} ${LOGO_VIEW}">` +
    `<rect width="${LOGO_VIEW}" height="${LOGO_VIEW}" rx="${radius}" fill="${LOGO_COLORS.tile}"/>` +
    `${open}<path d="${shape.bubble}" fill="${LOGO_COLORS.bubble}"/><path d="${shape.letter}" fill="${LOGO_COLORS.letter}"/></g></svg>\n`
  );
}

/** Logo en élément SVG, construit nœud par nœud (jamais de HTML injecté dans la page). Décoratif. */
export function createLogo(doc: Document = document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const make = <K extends 'svg' | 'rect' | 'path'>(name: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
    const el = doc.createElementNS(ns, name) as SVGElementTagNameMap[K];
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const svg = make('svg', { viewBox: `0 0 ${LOGO_VIEW} ${LOGO_VIEW}`, 'aria-hidden': 'true', focusable: 'false' });
  svg.append(
    make('rect', { class: 'logo-tile', width: String(LOGO_VIEW), height: String(LOGO_VIEW), rx: '30', fill: LOGO_COLORS.tile }),
    make('path', { class: 'logo-bubble', d: LOGO.bubble, fill: LOGO_COLORS.bubble }),
    make('path', { class: 'logo-letter', d: LOGO.letter, fill: LOGO_COLORS.letter }),
  );
  return svg;
}
