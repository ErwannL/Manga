import { sampleBubbleBackground, textColorFor } from './background.js';
import { inset, relToPx } from './geometry.js';
import { fitText } from './fit.js';
import type { FitResult } from './fit.js';
import type { PxRect, RelBox, Rgb, Surface } from './types.js';

export interface RenderOptions {
  /** Marge (px) entre la bbox et la zone effacée, pour préserver le contour de la bulle. Défaut : 4 % du petit côté (2 à 8 px). */
  margin?: number;
  /** Marge intérieure (px) entre la zone effacée et le texte. Défaut : 6 % du petit côté (2 px minimum). */
  padding?: number;
  minFont?: number;
  maxFont?: number;
  lineHeight?: number;
  /** Couleur du texte ; par défaut noir ou blanc selon le fond. */
  textColor?: Rgb;
  /** Langue du texte lettré (BCP-47) : césure par mots/graphèmes selon l'écriture. */
  lang?: string;
  /**
   * Politique pour une onomatopée ou un texte libre sur le dessin : `auto` (défaut) l'efface et le redessine dans le même style ; un
   * texte libre sur un dessin chargé garde l'original avec une légende au calme ; une onomatopée n'a de légende que dans le cas
   * « impossible » (`SFX_IMPOSSIBLE_COVER` / `SFX_IMPOSSIBLE_DETAIL`) ; `caption` garde toujours l'original ; `erase` l'efface toujours.
   */
  sfxPolicy?: 'auto' | 'caption' | 'erase';
  /**
   * Texte de panneau (voix `sign` : étiquette d'objet, affiche, couverture) : jamais effacé ni repeint. `skip` (défaut) : l'original reste
   * tel quel, sans légende, sauf les affiches de taille lisible qui reçoivent une légende ; `caption` : tout panneau écrit dans une
   * langue non latine reçoit une légende au calme.
   */
  signText?: 'skip' | 'caption';
  /** Écriture de droite à gauche (arabe, hébreu, persan, ourdou) : direction `rtl` sur la surface. */
  rtl?: boolean;
}

export interface BubbleSpec {
  bbox: RelBox;
  text: string;
  /** Taille de police imposée (px) ; sinon la plus grande qui tient. */
  fontSize?: number | null;
}

export interface BubblePlan {
  /** Zone remplie par le nettoyage (px). */
  cleanRect: PxRect;
  /** Zone disponible pour le texte (px). */
  textRect: PxRect;
  background: Rgb;
}

export interface BubbleReport extends BubblePlan {
  fit: FitResult;
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

/** Zones de nettoyage et de texte d'une bulle, ou undefined si la bbox est vide. */
export function planBubble(surface: Surface, bbox: RelBox, options: RenderOptions = {}): BubblePlan | undefined {
  const box = relToPx(bbox, surface.width, surface.height);
  if (!box) return undefined;
  const small = Math.min(box.width, box.height);
  const margin = options.margin ?? clamp(Math.round(small * 0.04), 2, 8);
  const cleanRect = inset(box, margin);
  const padding = options.padding ?? Math.max(2, Math.round(small * 0.06));
  const textRect = inset(cleanRect, padding);
  // Fond : médiane des pixels de la zone effacée (le texte en couvre une minorité), garde-fou sur le bord si la bulle est très chargée.
  const background = sampleBubbleBackground(surface.getPixels(cleanRect), { rim: { inset: 0, band: 3 } });
  return { cleanRect, textRect, background };
}

/** Efface le texte d'origine : remplit chaque zone par la couleur de fond médiane de son intérieur. */
export function cleanBubbles(surface: Surface, boxes: readonly RelBox[], options: RenderOptions = {}): BubblePlan[] {
  // Tous les échantillons avant tout remplissage, pour que des bulles voisines ne se contaminent pas.
  const plans = boxes.map((b) => planBubble(surface, b, options));
  const done: BubblePlan[] = [];
  for (const plan of plans) {
    if (!plan) continue;
    surface.fillRect(plan.cleanRect, plan.background);
    done.push(plan);
  }
  return done;
}

/** Dessine le texte de chaque bulle, centré, à la plus grande taille qui tient. */
export function letterBubbles(
  surface: Surface,
  specs: readonly BubbleSpec[],
  options: RenderOptions = {},
  plans?: ReadonlyArray<BubblePlan | undefined>,
): BubbleReport[] {
  const reports: BubbleReport[] = [];
  specs.forEach((spec, i) => {
    const plan = plans?.[i] ?? planBubble(surface, spec.bbox, options);
    if (!plan || spec.text.trim() === '') return;
    surface.useTextDirection?.(options.rtl ? 'rtl' : 'ltr');
    const { textRect } = plan;
    const fit = fitText({
      text: spec.text,
      width: textRect.width,
      height: textRect.height,
      measureText: (t, px) => surface.measureText(t, px),
      ...(options.minFont !== undefined ? { minFont: options.minFont } : {}),
      ...(options.maxFont !== undefined ? { maxFont: options.maxFont } : {}),
      ...(options.lineHeight !== undefined ? { lineHeight: options.lineHeight } : {}),
      ...(spec.fontSize ? { fontSize: spec.fontSize } : {}),
      ...(options.lang ? { lang: options.lang } : {}),
    });
    const color = options.textColor ?? textColorFor(plan.background);
    const centerX = textRect.x + textRect.width / 2;
    const top = textRect.y + fit.offsetY;
    fit.lines.forEach((line, n) => {
      surface.drawText(line, centerX, top + n * fit.lineHeightPx, fit.fontSize, color);
    });
    reports.push({ ...plan, fit });
  });
  return reports;
}

/** Page localisée : nettoyage de toutes les bulles puis lettrage. */
export function renderLocalizedPage(surface: Surface, specs: readonly BubbleSpec[], options: RenderOptions = {}): BubbleReport[] {
  const plans = specs.map((s) => planBubble(surface, s.bbox, options));
  for (const plan of plans) if (plan) surface.fillRect(plan.cleanRect, plan.background);
  return letterBubbles(surface, specs, options, plans);
}
