import { PlanCache, drawShapedPageSteps, planShapedPageSteps } from '@manga/lettering';
import type { LetterStyle, Pixels, PxRect, RenderOptions, Rgb, Shape, ShapedBubbleSpec, ShapedPlan, ShapedReport, Surface, TextRotation, TextStyle } from '@manga/lettering';
import { STRIP_ASPECT_THRESHOLD } from '@manga/shared';
import type { Bubble } from '@manga/shared';
import { fontStackFor } from './font-stacks.js';
import { langRenderOptions } from './lang-render.js';
import { I18nError } from './i18n/index.js';
import { connectPlans } from './plan-protocol.js';
import type { PlanEngine, PlanSession } from './plan-protocol.js';

/** Côté maximal de la couche de rendu (pixels) d'une page ordinaire : borne la mémoire pour les très grandes pages. */
export const MAX_LAYER_SIDE = 2400;
/** Surface maximale de la couche (pixels) : une bande verticale (webtoon) garde sa résolution au-delà de `MAX_LAYER_SIDE` de haut. */
export const MAX_LAYER_AREA = MAX_LAYER_SIDE * MAX_LAYER_SIDE;
/** Plafond absolu du côté long de la couche (limites des canvas des navigateurs). */
export const MAX_LAYER_LONG_SIDE = 16_000;

const css = (c: Rgb): string => `rgb(${c.r}, ${c.g}, ${c.b})`;

function font(style: TextStyle, px: number, lang: string | undefined): string {
  const stacks = fontStackFor(lang);
  const stack = style.light && style.family === 'comic' ? stacks.light : stacks[style.family];
  return `${style.italic ? 'italic ' : ''}${style.light ? 300 : style.bold ? 700 : 400} ${px}px ${stack}`;
}

function shapePath(shape: Shape): Path2D {
  const path = new Path2D();
  if (shape.kind === 'mask') {
    path.rect(shape.x, shape.y, shape.width, shape.height);
  } else if (shape.kind === 'ellipse') {
    path.ellipse(shape.cx, shape.cy, shape.rx, shape.ry, 0, 0, Math.PI * 2);
  } else if (shape.kind === 'rect') {
    path.rect(shape.x, shape.y, shape.width, shape.height);
  } else {
    shape.points.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
    path.closePath();
  }
  return path;
}

/**
 * Surface du cœur de lettrage pour l'overlay : les pixels sont lus dans la page d'origine (`source`) et les
 * corrections (remplissage de la forme, texte) sont dessinées sur une couche transparente (`target`),
 * sans jamais modifier l'image du site. Sans `source`, le fond est supposé blanc.
 */
export class LayerSurface implements Surface {
  private style: TextStyle = { family: 'comic', bold: true, italic: false };

  constructor(
    private readonly source: CanvasRenderingContext2D | undefined,
    private readonly target: CanvasRenderingContext2D,
    readonly width: number,
    readonly height: number,
    /** Langue cible (BCP-47) : choisit la pile de polices de l'écriture. */
    private readonly lang?: string,
  ) {}

  getPixels(rect: PxRect): Pixels {
    if (!this.source) {
      return { width: rect.width, height: rect.height, data: new Uint8ClampedArray(rect.width * rect.height * 4).fill(255) };
    }
    const data = this.source.getImageData(rect.x, rect.y, rect.width, rect.height);
    return { width: data.width, height: data.height, data: data.data };
  }

  fillRect(rect: PxRect, color: Rgb): void {
    this.target.fillStyle = css(color);
    this.target.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  drawPixels(rect: PxRect, rgba: Uint8ClampedArray): void {
    const tmp = document.createElement('canvas');
    tmp.width = rect.width;
    tmp.height = rect.height;
    const tctx = tmp.getContext('2d');
    if (!tctx) return;
    tctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), rect.width, rect.height), 0, 0);
    this.target.drawImage(tmp, rect.x, rect.y);
  }

  fillShape(shape: Shape, color: Rgb): void {
    this.target.fillStyle = css(color);
    this.target.fill(shapePath(shape));
  }

  useTextStyle(style: TextStyle): void {
    this.style = style;
  }

  useTextDirection(direction: 'ltr' | 'rtl'): void {
    this.target.direction = direction;
  }

  measureText(text: string, fontPx: number): number {
    this.target.font = font(this.style, fontPx, this.lang);
    return this.target.measureText(text).width;
  }

  drawText(text: string, centerX: number, top: number, fontPx: number, color: Rgb, rotation?: TextRotation): void {
    this.target.font = font(this.style, fontPx, this.lang);
    this.target.textAlign = 'center';
    this.target.textBaseline = 'top';
    if (rotation) {
      this.target.save();
      this.target.translate(rotation.cx, rotation.cy);
      this.target.rotate(rotation.angle);
      this.target.translate(-rotation.cx, -rotation.cy);
    }
    const stroke = this.style.strokeEm;
    if (stroke && stroke > 0) {
      // Contour sous le texte (lisibilité sur le dessin, graisse accentuée) : ligne arrondie, dessinée avant le remplissage.
      this.target.lineJoin = 'round';
      this.target.lineWidth = fontPx * stroke;
      this.target.strokeStyle = css(this.style.strokeColor ?? color);
      this.target.strokeText(text, centerX, top);
    }
    this.target.fillStyle = css(color);
    const shadow = this.style.shadowEm;
    if (shadow && shadow > 0) {
      // Ombre portée douce, deux passes pour la profondeur : texte clair sur fond sombre.
      this.target.shadowColor = css(this.style.shadowColor ?? { r: 0, g: 0, b: 0 });
      this.target.shadowBlur = fontPx * shadow;
      this.target.fillText(text, centerX, top);
      this.target.fillText(text, centerX, top);
      this.target.shadowColor = 'rgba(0,0,0,0)';
      this.target.shadowBlur = 0;
    }
    this.target.fillText(text, centerX, top);
    if (stroke && stroke > 0) {
      // Liseré fin de la couleur du texte : bouche les coutures d'anti-crénelage entre contours superposés d'un glyphe, par où le contour
      // clair transparaîtrait en filets.
      this.target.lineWidth = Math.max(1, fontPx * 0.02);
      this.target.strokeStyle = css(color);
      this.target.strokeText(text, centerX, top);
    }
    if (rotation) this.target.restore();
  }
}

/** Bulles de l'API vers entrées du lettrage (la casse naturelle est conservée ; le style pilote police et capitales). */
export function toSpecs(bubbles: readonly Bubble[]): ShapedBubbleSpec[] {
  // Les bulles non traduites ne sont ni nettoyées ni lettrées : le texte d'origine reste visible dans l'image.
  return bubbles.filter((b) => b.status !== 'untranslated').map((b) => ({
    bbox: b.bbox,
    polygon: b.polygon,
    text: b.translatedText,
    style: b.style as LetterStyle | undefined,
    textBox: b.textBox,
    kind: b.kind,
    shape: b.shape,
    voice: b.voice,
    fill: b.fill,
    ink: b.ink,
    sourceText: b.sourceText,
    vertical: b.orientation === 'vertical',
  }));
}

export interface LayerRender {
  /** Couche transparente : seules les bulles nettoyées et lettrées y sont dessinées. */
  canvas: HTMLCanvasElement;
  reports: ShapedReport[];
}

/**
 * Échelle de la couche : 1 tant que la surface tient dans `MAX_LAYER_AREA` (une bande 800×6000 reste à sa résolution) ;
 * une page ordinaire reste bornée à `MAX_LAYER_SIDE` de côté long.
 */
export function layerScale(natural: { width: number; height: number }): number {
  const long = Math.max(natural.width, natural.height, 1);
  const area = Math.max(1, natural.width * natural.height);
  const ordinary = natural.height / Math.max(1, natural.width) <= STRIP_ASPECT_THRESHOLD && natural.width / Math.max(1, natural.height) <= STRIP_ASPECT_THRESHOLD;
  const bySide = ordinary ? MAX_LAYER_SIDE / long : MAX_LAYER_LONG_SIDE / long;
  return Math.min(1, bySide, Math.sqrt(MAX_LAYER_AREA / area));
}

export interface LayerRenderer {
  /**
   * Rend la couche de l'overlay : pour chaque bulle, nettoyage de sa forme, puis lettrage de la traduction. Les bulles déjà analysées lors
   * d'un rendu précédent ne le sont plus. L'analyse se fait dans le worker de `engine` ; à défaut dans la page, en la laissant respirer
   * entre deux bulles. `undefined` si `cancelled` devient vrai en route (le travail fait reste acquis pour le rendu suivant).
   */
  render(bubbles: readonly Bubble[], lang?: string, cancelled?: () => boolean): Promise<LayerRender | undefined>;
  /** Même rendu, d'une traite et dans la page. */
  renderNow(bubbles: readonly Bubble[], lang?: string): LayerRender;
  /** Libère le worker (après le rendu en cours). */
  dispose(): void;
}

/** Durée (ms) au bout de laquelle un rendu rend la main au navigateur : une image d'animation. */
const RENDER_SLICE_MS = 12;

/** Rend la main au navigateur (défilement, animation, clic) puis reprend aussitôt, même dans un onglet en arrière-plan. */
export function yieldToPage(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(undefined);
  });
}

/**
 * Rendu de la couche d'UNE page, à sa résolution (bornée à `MAX_LAYER_SIDE`). À garder tant que des bulles arrivent (tranches d'une bande) :
 * l'image n'est copiée qu'une fois et chaque bulle n'est analysée qu'une fois.
 */
export function createLayerRenderer(source: ImageBitmap | undefined, natural: { width: number; height: number }, engine?: PlanEngine): LayerRenderer {
  const scale = layerScale(natural);
  const width = Math.max(1, Math.round(natural.width * scale));
  const height = Math.max(1, Math.round(natural.height * scale));

  const copySource = (): CanvasRenderingContext2D | undefined => {
    if (!source) return undefined;
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = height;
    const ctx = copy.getContext('2d', { willReadFrequently: true }) ?? undefined;
    ctx?.drawImage(source, 0, 0, width, height);
    return ctx;
  };
  /** Copie de l'image pour l'analyse dans la page : créée au premier besoin, jamais si le worker répond. */
  let local: { ctx: CanvasRenderingContext2D | undefined; cache: PlanCache } | undefined;
  const localPlans = (specs: readonly ShapedBubbleSpec[], options: RenderOptions, ctx: CanvasRenderingContext2D, lang: string | undefined): Generator<void, Array<ShapedPlan | undefined>> => {
    local ??= { ctx: copySource(), cache: new PlanCache() };
    return planShapedPageSteps(new LayerSurface(local.ctx, ctx, width, height, lang), specs, options, local.cache);
  };

  /** Canal vers le worker, ouvert au premier rendu ; `undefined` s'il n'y en a pas ou s'il a cessé de répondre. */
  let session: Promise<PlanSession | undefined> | undefined;
  const openSession = async (): Promise<PlanSession | undefined> => {
    const link = source && (await engine?.());
    if (!link) return undefined;
    const ctx = copySource();
    if (!ctx) {
      link.release();
      return undefined;
    }
    return connectPlans(link, { width, height, read: (y, rows) => ctx.getImageData(0, y, width, rows).data, pause: yieldToPage });
  };
  const closeSession = (): void => {
    session?.then((opened) => opened?.close()).catch(() => undefined);
    session = Promise.resolve(undefined);
  };
  /** Plans calculés par le worker ; `unavailable` : à faire dans la page. */
  const remotePlans = async (specs: readonly ShapedBubbleSpec[], options: RenderOptions, cancelled?: () => boolean): Promise<Array<ShapedPlan | undefined> | undefined | 'unavailable'> => {
    try {
      const opened = await (session ??= openSession());
      return opened ? await opened.plan(specs, options, cancelled) : 'unavailable';
    } catch {
      closeSession();
      return 'unavailable';
    }
  };

  const newLayer = (): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new I18nError('err.canvas');
    return { canvas, ctx };
  };

  /** Déroule des étapes en rendant la main au navigateur ; `undefined` si abandonné. */
  const unroll = async <T>(steps: Generator<void, T>, cancelled?: () => boolean): Promise<{ value: T } | undefined> => {
    let since = performance.now();
    for (;;) {
      const step = steps.next();
      if (step.done) return { value: step.value };
      if (performance.now() - since < RENDER_SLICE_MS) continue;
      await yieldToPage();
      if (cancelled?.()) return undefined;
      since = performance.now();
    }
  };

  return {
    async render(bubbles, lang, cancelled) {
      const specs = toSpecs(bubbles);
      const options = langRenderOptions(lang);
      const { canvas, ctx } = newLayer();
      let plans = await remotePlans(specs, options, cancelled);
      if (plans === 'unavailable') plans = (await unroll(localPlans(specs, options, ctx, lang), cancelled))?.value;
      if (!plans || cancelled?.()) return undefined;
      const reports = await unroll(drawShapedPageSteps(new LayerSurface(undefined, ctx, width, height, lang), specs, options, plans), cancelled);
      return reports && { canvas, reports: reports.value };
    },
    renderNow(bubbles, lang) {
      const specs = toSpecs(bubbles);
      const options = langRenderOptions(lang);
      const { canvas, ctx } = newLayer();
      const plans = finish(localPlans(specs, options, ctx, lang));
      return { canvas, reports: finish(drawShapedPageSteps(new LayerSurface(undefined, ctx, width, height, lang), specs, options, plans)) };
    },
    dispose: closeSession,
  };
}

function finish<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Rendu unique d'une couche, d'une traite (voir `createLayerRenderer`). */
export function renderLayer(source: ImageBitmap | undefined, natural: { width: number; height: number }, bubbles: readonly Bubble[], lang?: string): LayerRender {
  return createLayerRenderer(source, natural).renderNow(bubbles, lang);
}
