import { PlanCache, planShapedPageSteps } from '@manga/lettering';
import type { Pixels, PxRect, RenderOptions, ShapedBubbleSpec, ShapedPlan, Surface } from '@manga/lettering';

// Analyse des bulles hors de la page : la page envoie ses pixels une fois, puis ses bulles ; un worker renvoie les plans d'effacement
// (`planShapedPageSteps`). Un canal (`MessagePort`) par page traduite. Aucune dépendance au DOM ni à chrome.* : `servePlans` tourne dans
// le worker, `connectPlans` dans la page.

/** Surface maximale (pixels) acceptée par le worker : celle de la plus grande couche de rendu, avec l'arrondi. */
const MAX_PAGE_AREA = 2400 * 2400 + 20_000;
/** Pixels envoyés par message : assez peu pour ne pas bloquer la page le temps d'une lecture. */
const BAND_AREA = 600_000;

type PlanRequest =
  | { type: 'page'; width: number; height: number }
  | { type: 'band'; y: number; data: ArrayBuffer }
  | { type: 'plan'; id: number; specs: readonly ShapedBubbleSpec[]; options: RenderOptions }
  | { type: 'cancel'; id: number };

type PlanReply =
  /** Le worker avance (sur cette page ou sur une autre, avant elle dans la file). */
  | { type: 'beat' }
  /** `order` : numéro du plan de chaque bulle (-1 : aucun) ; `fresh` : ceux que la page n'a pas encore. */
  | { type: 'plans'; id: number; order: number[]; fresh: Array<[number, ShapedPlan]> }
  | { type: 'failed'; id: number };

/** Pixels d'une page reçus par bandes. Même lecture que `getImageData` : entiers, transparent hors de l'image. */
class PixelSurface implements Surface {
  readonly data: Uint8ClampedArray;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  getPixels(rect: PxRect): Pixels {
    const x = Math.trunc(rect.x);
    const y = Math.trunc(rect.y);
    const width = Math.trunc(rect.width);
    const height = Math.trunc(rect.height);
    const data = new Uint8ClampedArray(width * height * 4);
    const from = Math.max(0, x);
    const to = Math.min(this.width, x + width);
    if (to > from)
      for (let row = Math.max(0, y); row < Math.min(this.height, y + height); row++) {
        const start = (row * this.width + from) * 4;
        data.set(this.data.subarray(start, start + (to - from) * 4), ((row - y) * width + from - x) * 4);
      }
    return { width, height, data };
  }

  fillRect(): void {
    throw new Error('surface en lecture seule');
  }

  measureText(): number {
    throw new Error('surface en lecture seule');
  }

  drawText(): void {
    throw new Error('surface en lecture seule');
  }
}

/** File d'un worker : une page à la fois, dans l'ordre des demandes, pour que la première demandée soit la première prête. */
export class PlanQueue {
  private tail: Promise<void> = Promise.resolve();
  private readonly waiting = new Set<() => void>();

  /** Exécute `job` après ceux déjà en file ; `beat` est appelé à chaque avancée du worker d'ici là. */
  run(job: () => Promise<void>, beat: () => void): Promise<void> {
    this.waiting.add(beat);
    const done = this.tail.then(job).finally(() => this.waiting.delete(beat));
    this.tail = done.catch(() => undefined);
    return done;
  }

  /** Une bulle de plus est analysée : prévient les pages qui attendent, puis laisse lire les messages arrivés entre-temps. */
  async advance(): Promise<void> {
    for (const beat of this.waiting) beat();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Côté worker : analyse les bulles de la page reçue sur `port`. Une nouvelle demande remplace la précédente. */
export function servePlans(port: MessagePort, queue: PlanQueue): void {
  const send = (reply: PlanReply): void => port.postMessage(reply);
  const beat = (): void => send({ type: 'beat' });
  const cache = new PlanCache();
  const refs = new WeakMap<ShapedPlan, number>();
  let nextRef = 0;
  /** Plans que la page détient : ceux de la dernière réponse. */
  let held = new Set<number>();
  let surface: PixelSurface | undefined;
  /** Demande en cours ; 0 : aucune. */
  let current = 0;

  const analyse = async (id: number, specs: readonly ShapedBubbleSpec[], options: RenderOptions): Promise<void> => {
    if (current !== id) return;
    if (!surface) throw new Error('page inconnue');
    const steps = planShapedPageSteps(surface, specs, options, cache);
    let step = steps.next();
    while (!step.done) {
      await queue.advance();
      if (current !== id) return;
      step = steps.next();
    }
    const fresh: Array<[number, ShapedPlan]> = [];
    const order = step.value.map((plan) => {
      if (!plan) return -1;
      let ref = refs.get(plan);
      if (ref === undefined) refs.set(plan, (ref = nextRef++));
      if (!held.has(ref)) {
        held.add(ref);
        fresh.push([ref, plan]);
      }
      return ref;
    });
    held = new Set(order);
    send({ type: 'plans', id, order, fresh });
  };

  port.onmessage = (event: MessageEvent<PlanRequest>) => {
    const m = event.data;
    if (m.type === 'page') {
      const { width, height } = m;
      if (Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width * height <= MAX_PAGE_AREA) surface = new PixelSurface(width, height);
    } else if (m.type === 'band') {
      const at = m.y * (surface?.width ?? 0) * 4;
      if (surface && at >= 0 && at + m.data.byteLength <= surface.data.length) surface.data.set(new Uint8ClampedArray(m.data), at);
    } else if (m.type === 'cancel') {
      if (current === m.id) current = 0;
    } else {
      const { id, specs, options } = m;
      current = id;
      queue.run(() => analyse(id, specs, options), beat).catch(() => send({ type: 'failed', id }));
    }
  };
}

/** Canal vers un worker qui exécute `servePlans`. */
export interface PlanLink {
  port: MessagePort;
  /** Faux si le worker a disparu : aucune réponse ne viendra plus. */
  alive(): boolean;
  /** Appelé une fois, quand la page n'a plus besoin du canal. */
  release(): void;
}

/** Fournit un canal vers un worker prêt, ou `undefined` s'il n'y en a pas. */
export type PlanEngine = () => Promise<PlanLink | undefined>;

/** Le worker ne répond pas : l'appelant fait l'analyse lui-même. */
export class PlanUnavailableError extends Error {}

type Plans = Array<ShapedPlan | undefined>;

export interface PlanSession {
  /**
   * Plans des bulles ; `undefined` si `cancelled` devient vrai en route ou si une demande plus récente remplace celle-ci. Rejette avec
   * `PlanUnavailableError` si le worker ne peut pas répondre.
   */
  plan(specs: readonly ShapedBubbleSpec[], options: RenderOptions, cancelled?: () => boolean): Promise<Plans | undefined>;
  /** Ferme le canal, après les demandes en cours. */
  close(): void;
}

export interface PlanPage {
  width: number;
  height: number;
  /** Pixels RGBA de `rows` lignes à partir de la ligne `y`, dans un tampon neuf. */
  read(y: number, rows: number): Uint8ClampedArray;
  /** Rend la main entre deux bandes. */
  pause(): Promise<void>;
}

/** Silence (ms) du worker au-delà duquel on ne l'attend plus : bien plus que la pire bulle. */
const SILENCE_MS = 60_000;
/** Pas (ms) de surveillance du worker et de `cancelled` pendant l'attente. */
const WATCH_MS = 250;

/** Côté page : envoie les pixels de `page` au worker, puis lui demande les plans. */
export function connectPlans(link: PlanLink, page: PlanPage, silenceMs = SILENCE_MS): PlanSession {
  const { port } = link;
  const send = (m: PlanRequest, transfer: Transferable[] = []): void => port.postMessage(m, transfer);
  let plans = new Map<number, ShapedPlan>();
  let id = 0;
  /** Appels à `plan` pas encore terminés. */
  let active = 0;
  let closing = false;
  let closed = false;
  let lastNews = 0;
  let pending: { id: number; cancelled: (() => boolean) | undefined; resolve: (r: Plans | undefined) => void; reject: (e: Error) => void } | undefined;

  const shut = (): void => {
    if (closed) return;
    closed = true;
    port.close();
    plans.clear();
    link.release();
  };
  const settle = (result: Plans | undefined | PlanUnavailableError): void => {
    const p = pending;
    pending = undefined;
    if (result instanceof PlanUnavailableError) p?.reject(result);
    else p?.resolve(result);
  };
  const check = (): void => {
    if (!pending) return;
    if (!link.alive() || performance.now() - lastNews > silenceMs) {
      settle(new PlanUnavailableError());
      shut();
    } else if (pending.cancelled?.()) {
      send({ type: 'cancel', id: pending.id });
      settle(undefined);
    }
  };

  port.onmessage = (event: MessageEvent<PlanReply>) => {
    const m = event.data;
    lastNews = performance.now();
    if (m.type === 'beat') check();
    else if (m.type === 'failed') {
      if (m.id === pending?.id) settle(new PlanUnavailableError());
    } else {
      // Même pour une demande abandonnée : le worker sait que la page a reçu ces plans et ne les renverra pas.
      for (const [ref, plan] of m.fresh) plans.set(ref, plan);
      const kept = new Map<number, ShapedPlan>();
      const result = m.order.map((ref) => {
        const plan = plans.get(ref);
        if (plan) kept.set(ref, plan);
        return plan;
      });
      plans = kept;
      if (m.id === pending?.id) settle(result);
    }
  };

  const sendPixels = async (page: PlanPage): Promise<void> => {
    send({ type: 'page', width: page.width, height: page.height });
    const rows = Math.max(1, Math.floor(BAND_AREA / page.width));
    for (let y = 0; y < page.height && !closed; y += rows) {
      const data = page.read(y, Math.min(rows, page.height - y)).buffer as ArrayBuffer;
      send({ type: 'band', y, data }, [data]);
      await page.pause();
    }
  };
  const sent = sendPixels(page);
  // L'échec d'une lecture est signalé à la demande qui attend ces pixels.
  sent.catch(() => undefined);

  const ask = async (mine: number, specs: readonly ShapedBubbleSpec[], options: RenderOptions, cancelled?: () => boolean): Promise<Plans | undefined> => {
    try {
      await sent;
    } catch {
      throw new PlanUnavailableError();
    }
    if (mine !== id || cancelled?.()) return undefined;
    if (closed) throw new PlanUnavailableError();
    const watch = setInterval(check, WATCH_MS);
    try {
      return await new Promise((resolve, reject) => {
        lastNews = performance.now();
        pending = { id: mine, cancelled, resolve, reject };
        send({ type: 'plan', id: mine, specs, options });
      });
    } finally {
      clearInterval(watch);
    }
  };

  return {
    async plan(specs, options, cancelled) {
      settle(undefined);
      active++;
      try {
        return await ask(++id, specs, options, cancelled);
      } finally {
        active--;
        if (closing && active === 0) shut();
      }
    },
    close() {
      closing = true;
      if (active === 0) shut();
    },
  };
}
