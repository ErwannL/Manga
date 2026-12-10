import type { Bubble } from '@manga/shared';
import type { LetterKind, LetterShape, LetterStyle, LetterVoice, RelBox, RelPoint } from '@manga/lettering';
import { z } from 'zod';

/** Bulle en cours d'édition : bbox relative (0..1), texte corrigeable, taille de police optionnelle. */
export interface EditBubble {
  id: string;
  bbox: RelBox;
  text: string;
  sourceText: string;
  /** null = automatique (la plus grande taille qui tient). */
  fontSize: number | null;
  /** Contour de la bulle (relatif à l'image) ; absent : ellipse inscrite dans `bbox`. Suit la bbox quand elle bouge. */
  polygon?: RelPoint[] | undefined;
  /** Nature de la bulle (police, casse, italique) ; absent : dialogue. */
  style?: LetterStyle | undefined;
  /** Boîte serrée du texte d'origine (zone effacée), nature, contour, voix et couleurs vus par le modèle. Non persistés (repris de l'original). Elle suit la bbox quand elle bouge. */
  textBox?: RelBox | undefined;
  kind?: LetterKind | undefined;
  shape?: LetterShape | undefined;
  voice?: LetterVoice | undefined;
  fill?: string | undefined;
  ink?: string | undefined;
  /** Bulle sans traduction de l'IA : `text` est le texte d'origine, à traduire à la main. Non persisté (repris de l'original). */
  untranslated?: boolean | undefined;
}

export interface EditDoc {
  bubbles: EditBubble[];
}

export const MIN_BOX_PX = 8;
export const MAX_FONT_SIZE = 200;

/** Format persisté (chrome.storage.local) : validé à la lecture, car la valeur peut être corrompue. */
export const storedEditsSchema = z.object({
  // Pas d'URL d'image ici (historique de lecture) : la clé de stockage est l'empreinte SHA-256 de l'URL.
  /** Date d'écriture (ms) : sert à évincer les plus anciennes ; absente des entrées d'avant la correction A1. */
  savedAt: z.number().optional(),
  bubbles: z
    .array(
      z.object({
        id: z.string(),
        bbox: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
        text: z.string().max(5000),
        sourceText: z.string().max(5000),
        fontSize: z.number().min(1).max(MAX_FONT_SIZE).nullable(),
        polygon: z.array(z.object({ x: z.number(), y: z.number() })).min(3).max(256).optional(),
        style: z.enum(['speech', 'thought', 'shout', 'sfx', 'narration']).optional(),
      }),
    )
    .max(200),
});
export type StoredEdits = z.infer<typeof storedEditsSchema>;

export function docFromApi(bubbles: readonly Bubble[]): EditDoc {
  return {
    bubbles: bubbles.map((b, i) => ({
      id: `b${i}`,
      bbox: { ...b.bbox },
      text: b.translatedText,
      sourceText: b.sourceText,
      fontSize: null,
      polygon: b.polygon?.map((p) => ({ ...p })),
      style: b.style,
      textBox: b.textBox ? { ...b.textBox } : undefined,
      kind: b.kind,
      shape: b.shape,
      voice: b.voice,
      fill: b.fill,
      ink: b.ink,
      ...(b.status === 'untranslated' ? { untranslated: true } : {}),
    })),
  };
}

/**
 * Corrections enregistrées avant l'ajout du contour et du style : on les complète depuis l'original,
 * le contour seulement si la bbox n'a pas bougé (sinon il ne correspondrait plus).
 */
export function mergeSaved(saved: EditDoc, original: EditDoc): EditDoc {
  return {
    bubbles: saved.bubbles.map((b, i) => {
      const o = original.bubbles[i];
      if (!o) return b;
      const sameBox = b.bbox.x === o.bbox.x && b.bbox.y === o.bbox.y && b.bbox.w === o.bbox.w && b.bbox.h === o.bbox.h;
      return {
        ...b,
        polygon: b.polygon ?? (sameBox ? o.polygon : undefined),
        style: b.style ?? o.style,
        textBox: sameBox ? o.textBox : undefined,
        kind: o.kind,
        shape: o.shape,
        voice: o.voice,
        fill: o.fill,
        ink: o.ink,
        untranslated: o.untranslated,
      };
    }),
  };
}

export type BubblePatch = Partial<Pick<EditBubble, 'text' | 'fontSize' | 'bbox'>>;

export function updateBubble(doc: EditDoc, id: string, patch: BubblePatch): EditDoc {
  return {
    bubbles: doc.bubbles.map((b) => {
      if (b.id !== id) return b;
      const next = { ...b, ...patch };
      // Le contour suit la bbox : déplacement et redimensionnement s'appliquent aussi au polygone.
      if (patch.bbox && b.polygon) next.polygon = mapPolygon(b.polygon, b.bbox, patch.bbox);
      if (patch.bbox && b.textBox) {
        const [p0, p1] = mapPolygon([{ x: b.textBox.x, y: b.textBox.y }, { x: b.textBox.x + b.textBox.w, y: b.textBox.y + b.textBox.h }], b.bbox, patch.bbox);
        next.textBox = { x: p0!.x, y: p0!.y, w: p1!.x - p0!.x, h: p1!.y - p0!.y };
      }
      return next;
    }),
  };
}

/** Transforme un contour d'une bbox vers une autre (translation + mise à l'échelle). */
export function mapPolygon(points: readonly RelPoint[], from: RelBox, to: RelBox): RelPoint[] {
  const fx = from.w > 0 ? to.w / from.w : 1;
  const fy = from.h > 0 ? to.h / from.h : 1;
  return points.map((p) => ({ x: to.x + (p.x - from.x) * fx, y: to.y + (p.y - from.y) * fy }));
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Bbox relative -> pixels de l'image d'origine (entiers). */
export function boxToPx(box: RelBox, size: ImageSize): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.round(box.x * size.width),
    y: Math.round(box.y * size.height),
    width: Math.round(box.w * size.width),
    height: Math.round(box.h * size.height),
  };
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

/**
 * Applique une modification en pixels (champs numériques) : la bbox reste dans l'image et garde
 * au moins MIN_BOX_PX de côté. Les valeurs non finies sont ignorées.
 */
export function setBoxPx(
  doc: EditDoc,
  id: string,
  patch: Partial<{ x: number; y: number; width: number; height: number }>,
  size: ImageSize,
): EditDoc {
  const bubble = doc.bubbles.find((b) => b.id === id);
  if (!bubble) return doc;
  const cur = boxToPx(bubble.bbox, size);
  const num = (v: number | undefined, fallback: number): number => (v !== undefined && Number.isFinite(v) ? Math.round(v) : fallback);
  const minW = Math.min(MIN_BOX_PX, size.width);
  const minH = Math.min(MIN_BOX_PX, size.height);
  const width = clamp(num(patch.width, cur.width), minW, size.width);
  const height = clamp(num(patch.height, cur.height), minH, size.height);
  const x = clamp(num(patch.x, cur.x), 0, size.width - width);
  const y = clamp(num(patch.y, cur.y), 0, size.height - height);
  return updateBubble(doc, id, { bbox: { x: x / size.width, y: y / size.height, w: width / size.width, h: height / size.height } });
}

/** Taille de police : entier 1..MAX_FONT_SIZE, ou null (automatique) pour 0 / vide / invalide. */
export function normalizeFontSize(value: number): number | null {
  if (!Number.isFinite(value) || value < 1) return null;
  return Math.min(MAX_FONT_SIZE, Math.round(value));
}

/**
 * Historique annuler / rétablir. Des validations successives avec la même `key` (frappes dans un
 * même champ) sont fusionnées en une seule étape ; `seal()` coupe la fusion (fin de saisie).
 */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private lastKey: string | undefined;

  constructor(
    private current: T,
    private readonly limit = 200,
  ) {}

  get present(): T {
    return this.current;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  commit(next: T, key?: string): void {
    if (Object.is(next, this.current)) return;
    if (key !== undefined && key === this.lastKey && this.past.length > 0) {
      this.current = next;
      this.future = [];
      return;
    }
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.current = next;
    this.future = [];
    this.lastKey = key;
  }

  seal(): void {
    this.lastKey = undefined;
  }

  undo(): boolean {
    const prev = this.past.pop();
    if (prev === undefined) return false;
    this.future.push(this.current);
    this.current = prev;
    this.lastKey = undefined;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.current);
    this.current = next;
    this.lastKey = undefined;
    return true;
  }
}
