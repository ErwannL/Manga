import { afterEach, describe, expect, it } from 'vitest';
import { planShapedPageSteps } from '@manga/lettering';
import type { PxRect, ShapedBubbleSpec, ShapedPlan, Surface } from '@manga/lettering';
import { PlanQueue, PlanUnavailableError, connectPlans, servePlans } from '../src/plan-protocol.js';
import type { PlanLink, PlanPage } from '../src/plan-protocol.js';

const W = 400;
const H = 1400;

/** Page grise avec trois bulles blanches cernées de noir et leurs lettres. */
function pixels(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(W * H * 4);
  const fill = (r: PxRect, v: number): void => {
    for (let y = r.y; y < r.y + r.height; y++)
      for (let x = r.x; x < r.x + r.width; x++) {
        const o = (y * W + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = v;
        data[o + 3] = 255;
      }
  };
  fill({ x: 0, y: 0, width: W, height: H }, 160);
  for (let k = 0; k < 3; k++) {
    const b = boxOf(k);
    fill(b, 15);
    fill({ x: b.x + 3, y: b.y + 3, width: b.width - 6, height: b.height - 6 }, 255);
    for (let i = 0; i < 6; i++) fill({ x: b.x + 50 + i * 20, y: b.y + 50, width: 9, height: 24 }, 15);
  }
  return data;
}
function boxOf(k: number): PxRect {
  return { x: 80, y: 60 + k * 430, width: 220, height: 130 };
}
function spec(k: number, text = `Réplique ${k}`): ShapedBubbleSpec {
  const b = boxOf(k);
  return { bbox: { x: b.x / W, y: b.y / H, w: b.width / W, h: b.height / H }, text, kind: 'bubble', shape: 'rect', sourceText: '진짜로 그래' };
}
const data = pixels();
const rows = (y: number, n: number): Uint8ClampedArray => data.slice(y * W * 4, (y + n) * W * 4);
const page: PlanPage = { width: W, height: H, read: rows, pause: () => new Promise((r) => setTimeout(r, 0)) };

function expected(specs: ShapedBubbleSpec[]): Array<ShapedPlan | undefined> {
  const surface = {
    width: W,
    height: H,
    getPixels(r: PxRect) {
      const out = new Uint8ClampedArray(r.width * r.height * 4);
      for (let y = 0; y < r.height; y++) out.set(data.subarray(((y + r.y) * W + r.x) * 4, ((y + r.y) * W + r.x + r.width) * 4), y * r.width * 4);
      return { width: r.width, height: r.height, data: out };
    },
  } as unknown as Surface;
  const steps = planShapedPageSteps(surface, specs);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

const opened: MessagePort[] = [];
afterEach(() => opened.splice(0).forEach((p) => p.close()));

function link(queue: PlanQueue | undefined): PlanLink & { released: number; lost: boolean; received: unknown[] } {
  const { port1, port2 } = new MessageChannel();
  opened.push(port1, port2);
  if (queue) servePlans(port2, queue);
  const l = {
    port: port1,
    released: 0,
    lost: false,
    received: [] as unknown[],
    alive: () => !l.lost,
    release: () => void l.released++,
  };
  port1.addEventListener('message', (e) => l.received.push((e as MessageEvent).data));
  return l;
}

describe('analyse des bulles hors de la page', () => {
  it('rend les mêmes plans que l’analyse faite dans la page', async () => {
    const l = link(new PlanQueue());
    const session = connectPlans(l, page);
    const specs = [spec(0), spec(1), spec(2)];
    const plans = await session.plan(specs, {});
    expect(plans).toEqual(expected(specs));
    expect(plans?.every((p) => p?.patch)).toBe(true);
    session.close();
    expect(l.released).toBe(1);
  });

  it('bulles qui arrivent par morceaux : seuls les nouveaux plans repassent par le canal', async () => {
    const l = link(new PlanQueue());
    const session = connectPlans(l, page);
    const first = await session.plan([spec(0), spec(1)], {});
    const second = await session.plan([spec(0, 'Autre texte'), spec(1), spec(2)], {});
    expect(second).toEqual(expected([spec(0), spec(1), spec(2)]));
    expect(second?.[0]).toBe(first?.[0]);
    const replies = l.received.filter((m): m is { type: string; fresh: unknown[] } => (m as { type: string }).type === 'plans');
    expect(replies.map((m) => m.fresh.length)).toEqual([2, 1]);
    // Une bulle retirée puis remise est renvoyée : la page ne l'avait plus.
    await session.plan([spec(1)], {});
    expect(await session.plan([spec(0), spec(1)], {})).toEqual(expected([spec(0), spec(1)]));
    session.close();
  });

  it('demande annulée ou remplacée : rien, et la suivante aboutit', async () => {
    const session = connectPlans(link(new PlanQueue()), page);
    let stop = false;
    const abandoned = session.plan([spec(0), spec(1), spec(2)], {}, () => stop);
    stop = true;
    expect(await abandoned).toBeUndefined();
    const replaced = session.plan([spec(0), spec(1)], {});
    const last = session.plan([spec(1), spec(2)], {});
    expect(await replaced).toBeUndefined();
    expect(await last).toEqual(expected([spec(1), spec(2)]));
    session.close();
  });

  it('fermeture pendant une demande : la réponse arrive d’abord', async () => {
    const l = link(new PlanQueue());
    const session = connectPlans(l, page);
    const wanted = session.plan([spec(0)], {});
    session.close();
    expect(l.released).toBe(0);
    expect(await wanted).toHaveLength(1);
    expect(l.released).toBe(1);
  });

  it('un worker partagé finit une page avant la suivante, et fait patienter les autres', async () => {
    const queue = new PlanQueue();
    const links = [link(queue), link(queue)];
    const sessions = links.map((l) => connectPlans(l, page));
    const order: number[] = [];
    await Promise.all(sessions.map((s, i) => s.plan([spec(0), spec(1), spec(2)], {}).then(() => order.push(i))));
    expect(order).toEqual([0, 1]);
    // La seconde page a eu des nouvelles pendant l'analyse de la première, en plus de ses propres bulles.
    const beats = links.map((l) => l.received.filter((m) => (m as { type: string }).type === 'beat').length);
    expect(beats[1]).toBeGreaterThan(3);
    sessions.forEach((s) => s.close());
  });

  it('worker disparu, muet ou en échec : signalé à l’appelant, qui fera l’analyse lui-même', async () => {
    const gone = link(undefined);
    gone.lost = true;
    await expect(connectPlans(gone, page).plan([spec(0)], {})).rejects.toBeInstanceOf(PlanUnavailableError);
    expect(gone.released).toBe(1);

    const mute = link(undefined);
    await expect(connectPlans(mute, page, 10).plan([spec(0)], {})).rejects.toBeInstanceOf(PlanUnavailableError);
    expect(mute.released).toBe(1);

    // Page trop grande : le worker la refuse, donc la demande échoue.
    const huge = connectPlans(link(new PlanQueue()), { ...page, width: 100_000, height: 100, read: () => new Uint8ClampedArray(4) });
    await expect(huge.plan([spec(0)], {})).rejects.toBeInstanceOf(PlanUnavailableError);
    huge.close();

    const unreadable = connectPlans(link(new PlanQueue()), {
      ...page,
      read: () => {
        throw new Error('image illisible');
      },
    });
    await expect(unreadable.plan([spec(0)], {})).rejects.toBeInstanceOf(PlanUnavailableError);
    unreadable.close();
  });
});
