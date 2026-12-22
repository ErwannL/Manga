import type { AppTranslator } from '@manga/client-core';
import { exclusiveScroll, jumpTo, scrollerOf, scrollerView } from './page-scroll.js';
import { minutesLeft, patience, readingRatio, translatedRatio } from './reading-progress.js';
import { createVeil } from './veil.js';

/**
 * Expérience de lecture : le bandeau se pose, l'extension parcourt tout le chapitre à la place du lecteur (les images
 * chargées au défilement se chargent), attend que tout soit traduit et lettré, revient au début et lève le bandeau.
 * Rien ne peut retenir le lecteur : il peut lire sans attendre à tout moment, une image qui échoue compte comme terminée,
 * et si plus rien n'avance le bandeau se lève tout seul (la suite arrive pendant la lecture).
 */
export interface ReadingHost {
  /** Images du chapitre connues, dans l'ordre de la page (chargées ou attendues). */
  images(): HTMLImageElement[];
  isLoaded(img: HTMLImageElement): boolean;
  /** Traduite, en cours, ou en échec : il n'y a plus à la charger. */
  isTaken(img: HTMLImageElement): boolean;
  isDone(img: HTMLImageElement): boolean;
  /** Images qui ne se chargeront jamais (image d'attente répétée, erreur du site) : à ne plus attendre. */
  giveUp(img: HTMLImageElement): void;
  /** Avancement des travaux en cours, en équivalent images. */
  partial(): number;
  /** Un travail en cours lit encore ses images : ne pas s'éloigner d'elles. */
  capturing(): boolean;
  /** Une traduction peut partir tout de suite (place libre, rien en attente). */
  hasRoom(): boolean;
  /** Plus rien en cours ni en attente. */
  idle(): boolean;
  /** Prend en compte les images qui viennent de se charger. */
  scan(): void;
  /** Premier passage terminé : ce qui n'est pas chargé ne viendra plus tout seul. */
  scouted(): void;
  /** Lettrages demandés, dessinés à l'écran. */
  rendered(): Promise<void>;
  translated(): number;
  failed(): number;
  /** Raison d'un arrêt définitif (clé refusée, quota épuisé, API injoignable). */
  halted(): string | undefined;
}

/** `read` : tout est prêt ; `late` : bandeau levé avant la fin ; `skipped` : par le lecteur ; `halted` : arrêt expliqué. */
export type ReadingEnd = 'read' | 'late' | 'skipped' | 'halted';

/** Pas du parcours, en part de la zone visible. */
const STEP_RATIO = 0.85;
/** Temps laissé au site pour réagir à chaque pas (observateurs d'intersection, requêtes). */
const STEP_SETTLE_MS = 140;
/** Même chose quand tout ce qui arrive à l'écran est déjà chargé : le parcours file. */
const STEP_LOADED_MS = 50;
/** Attente des images à l'écran pendant le parcours, puis au second passage (images déchargées ou lentes). */
const STEP_LOAD_MS = 2500;
const RECALL_LOAD_MS = 6000;
/** Attente de la suite quand le bas est atteint (lecteurs qui ajoutent les images au fur et à mesure). */
const GROWTH_MS = 900;
/** Garde-fous : au-delà, la suite est traduite pendant la lecture, comme avant. */
const MAX_STEPS = 600;
const MAX_IMAGES = 250;
/** Place laissée au-dessus de la première image au retour (barre fixe du site). */
const TOP_MARGIN_PX = 64;
/** Le bandeau reste au moins ce temps : un chapitre déjà en cache ne doit pas clignoter. */
const MIN_SHOWN_MS = 1400;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Attend que `cond` soit vraie, au plus `timeoutMs`. */
async function until(cond: () => boolean, timeoutMs: number, stepMs = 80): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() >= end) return false;
    await sleep(stepMs);
  }
  return true;
}

/** Onglet au premier plan : caché, le navigateur ne charge ni ne dessine rien, et la fin se jouerait sans personne. */
function whenVisible(): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const check = (): void => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', check);
      resolve();
    };
    document.addEventListener('visibilitychange', check);
  });
}

export async function runReading(host: ReadingHost, tr: AppTranslator): Promise<ReadingEnd> {
  let skipped = false;
  let over = false;
  const veil = createVeil(tr, () => (skipped = true));
  const startedAt = Date.now();
  const active = (): boolean => !skipped && !over && host.halted() === undefined;

  const first = host.images()[0];
  const scroller = first ? scrollerOf(first) : (document.scrollingElement ?? document.documentElement);
  const origin = scroller.scrollTop;
  /** Chapitre : figé à la fin du parcours (un lecteur sans fin peut ajouter le chapitre suivant en bas de page). */
  let chapter: HTMLImageElement[] | undefined;
  const known = (): HTMLImageElement[] => (chapter ?? host.images()).filter((img) => img.isConnected);
  let scouted = 0;

  const inView = (img: HTMLImageElement): boolean => {
    const r = img.getBoundingClientRect();
    const view = scrollerView(scroller);
    return r.height > 0 && r.bottom > view.top && r.top < view.bottom && r.right > 0 && r.left < window.innerWidth;
  };

  /** Amène l'image en haut de l'écran, sous une éventuelle barre fixe (tous conteneurs compris, lecteurs horizontaux aussi). */
  const reveal = (img: HTMLImageElement): void => {
    img.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    jumpTo(scroller, Math.max(0, scroller.scrollTop - TOP_MARGIN_PX));
  };

  /** Défile, laisse le site réagir et attend les images arrivées à l'écran. */
  const visit = (move: () => void, loadMs: number): Promise<void> =>
    exclusiveScroll(async () => {
      if (!active()) return;
      move();
      const waiting = (): boolean => host.images().some((img) => !host.isLoaded(img) && inView(img));
      await sleep(waiting() ? STEP_SETTLE_MS : STEP_LOADED_MS);
      await until(() => !active() || !waiting(), loadMs);
    });

  /** Premier passage : du haut en bas, pour que le site charge chaque image. */
  const scout = async (): Promise<void> => {
    const address = location.pathname + location.search;
    const viewHeight = (): number => scroller.clientHeight || window.innerHeight;
    const bottomOfImages = (): number => Math.max(0, ...host.images().map((img) => img.getBoundingClientRect().bottom));
    let top = 0;
    if (first) top = Math.max(0, scroller.scrollTop + first.getBoundingClientRect().top - scrollerView(scroller).top - TOP_MARGIN_PX);
    for (let step = 0; step < MAX_STEPS && active(); step++) {
      await whenVisible();
      const before = host.images();
      // Une image dont la lecture commence doit rester chargée : certains sites vident celles qui quittent l'écran.
      await until(() => !active() || !host.capturing(), 3000);
      const target = top;
      await visit(() => jumpTo(scroller, target), STEP_LOAD_MS);
      if (location.pathname + location.search !== address) {
        chapter = before; // le site est passé au chapitre suivant : on s'arrête à celui-ci
        return;
      }
      host.scan();
      const view = scrollerView(scroller);
      const max = scroller.scrollHeight - viewHeight();
      scouted = Math.max(scouted, Math.min(0.98, (scroller.scrollTop + viewHeight()) / Math.max(1, scroller.scrollHeight)));
      const atEnd = (): boolean => scroller.scrollTop >= scroller.scrollHeight - viewHeight() - 2 || bottomOfImages() <= view.bottom;
      if (host.images().length >= MAX_IMAGES) return;
      if (atEnd()) {
        const count = host.images().length;
        if (!(await until(() => !active() || !atEnd() || host.images().length > count, GROWTH_MS))) return;
      }
      top = Math.min(max, scroller.scrollTop + Math.max(200, viewHeight() * STEP_RATIO));
    }
  };

  /** Second passage : retourne voir, une par une, les images que le site n'a pas chargées ou a vidées entre-temps. */
  const recall = async (): Promise<void> => {
    const tried = new WeakSet<HTMLImageElement>();
    while (active()) {
      const next = known().find((img) => !host.isTaken(img) && !host.isLoaded(img) && !tried.has(img));
      if (!next) return;
      if (!host.hasRoom() || host.capturing()) {
        await sleep(250);
        continue;
      }
      await whenVisible();
      tried.add(next);
      await visit(() => reveal(next), RECALL_LOAD_MS);
      if (host.isLoaded(next)) {
        host.scan();
        await until(() => !active() || (host.isTaken(next) && !host.capturing()), RECALL_LOAD_MS);
      } else {
        host.giveUp(next);
      }
    }
  };

  let guided = false;
  const guide = (async () => {
    try {
      await scout();
      chapter ??= host.images();
      scouted = 1;
      host.scouted();
      await recall();
    } finally {
      guided = true;
      scouted = 1;
    }
  })();

  // Bandeau : avancement, temps restant, et patience limitée.
  let advancedAt = Date.now();
  let lastMark = '';
  const refresh = (): 'ok' | 'slow' | 'release' => {
    const images = known();
    const state = { scouted, total: images.length, done: images.filter((img) => host.isDone(img)).length, partial: host.partial() };
    const mark = `${scouted.toFixed(3)}|${state.total}|${state.done}|${state.partial.toFixed(3)}|${images.filter((img) => host.isLoaded(img)).length}`;
    // Onglet caché pendant le parcours : rien ne peut avancer, ce n'est pas une panne.
    if (mark !== lastMark || (document.hidden && !guided)) advancedAt = Date.now();
    lastMark = mark;
    const done = translatedRatio(state);
    const mood = patience(Date.now() - advancedAt, done);
    const left = guided ? minutesLeft(Date.now() - startedAt, done) : undefined;
    veil.update({
      // 100 % est réservé à la fin : le lettrage de la dernière image peut encore être en cours.
      ratio: Math.min(0.99, readingRatio(state)),
      detail: guided || state.done > 0 ? tr.t('read.count', { done: state.done, total: state.total }) : tr.t('read.scouting'),
      note:
        mood === 'slow'
          ? tr.t('read.slow')
          : left === undefined
            ? tr.t('read.hint')
            : left === 0
              ? tr.t('read.left.short')
              : tr.t('read.left', { n: left }),
      urgent: mood === 'slow',
    });
    return mood;
  };

  let end: ReadingEnd = 'read';
  for (;;) {
    const mood = refresh();
    if (skipped) end = 'skipped';
    else if (host.halted() !== undefined) end = 'halted';
    else if (mood === 'release') end = 'late';
    else if (!guided || !host.idle()) {
      await sleep(200);
      continue;
    }
    break;
  }
  over = true;
  await guide.catch(() => undefined);

  /** Retour au début du chapitre (première image), ou à la position du lecteur s'il n'a pas attendu. */
  const back = (): Promise<void> =>
    exclusiveScroll(async () => {
      const start = known().find((img) => host.isTaken(img)) ?? known()[0];
      if (skipped || end === 'halted' || !start) jumpTo(scroller, origin);
      else reveal(start);
      await sleep(60);
    });

  if (end === 'skipped') {
    await back();
    await veil.lift();
    return end;
  }
  // Aucune image traduite alors que certaines ont échoué : ne pas souhaiter bonne lecture sur une page intacte.
  const why = host.halted();
  if (end === 'halted' || (host.translated() === 0 && host.failed() > 0)) {
    await back();
    const some = host.translated() > 0;
    await veil.halt(tr.t(some ? 'read.halted.some' : 'read.halted'), why ?? tr.t('read.halted.unknown'), tr.t(some ? 'read.halted.read' : 'common.close'));
    return 'halted';
  }
  await Promise.race([host.rendered(), sleep(8000)]);
  await sleep(Math.max(0, startedAt + MIN_SHOWN_MS - Date.now()));
  await whenVisible();
  if (!skipped) await back();
  const failed = host.failed();
  await veil.finish(end === 'late' ? tr.t('read.enjoy.late') : failed > 0 ? tr.tn('read.enjoy.failed', failed) : '');
  return skipped ? 'skipped' : end;
}
