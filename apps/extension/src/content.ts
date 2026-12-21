import { base64ToBlob, captureImage, fromCanvas } from './image-capture.js';
import type { CapturedImage } from './image-capture.js';
import { isImageLoaded, waitForImage } from './image-load.js';
import type { ContentMessage, OpenEditorMessage, TranslateMessage, TranslateReply } from './messages.js';
import {
  TILE_HEIGHT_RATIO,
  checkEcoSupport,
  errorText,
  prepareImage,
  translateBubblesLocally,
  translateStrip,
} from '@manga/client-core';
import type { Bubble } from '@manga/shared';
import type { BatchOutcome, BatchProgress } from '@manga/client-core';
import { createBatchPanel } from './batch-panel.js';
import type { BatchPanel } from './batch-panel.js';
import { createOverlay, imageTarget } from './overlay.js';
import type { OverlayController, OverlayTarget } from './overlay.js';
import { canvasRasterizer } from './raster.js';
import { listEligibleImages, startSelection } from './selection.js';
import { CONTEXT_RATIO, MIN_SLICE_HEIGHT_PX, MIN_SLICE_WIDTH_PX, chainBoxes, ownBubbles, planChunks, unitGeometry } from './slices.js';
import type { Box, UnitGeometry } from './slices.js';
import { getSettings, getTranslator } from './settings.js';

// Le script peut être injecté plusieurs fois (menu contextuel, popup) : un seul jeu d'écouteurs.
const GUARD = '__mangaExtensionContent';
/** Erreur portant le code renvoyé par le service worker (pour reconnaître le quota épuisé à travers les tranches). */
class ReplyError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

/**
 * Travail de traduction : une image seule, ou un lot de tranches empilées (bande découpée par le site) traduites d'un
 * bloc, avec une partie des tranches voisines comme contexte.
 */
interface Job {
  /** Première image : clé de l'overlay. */
  key: HTMLImageElement;
  /** Images dont les bulles sont affichées, de haut en bas. */
  images: HTMLImageElement[];
  /** Tranches voisines (contexte seulement). */
  before?: HTMLImageElement | undefined;
  after?: HTMLImageElement | undefined;
}

/** Traductions simultanées (images ou lots de tranches). */
const CONCURRENCY = 4;
/** Tranches d'envoi d'une même bande traduites en même temps, soit 16 appels au plus avec `CONCURRENCY` ; un refus « trop de demandes » est réessayé. */
const STRIP_TILE_CONCURRENCY = 4;
/**
 * Contexte de traduction commun à toutes les images d'une même adresse : noms, tutoiement et ton restent cohérents d'une
 * image à l'autre. Un nouveau chapitre (nouvelle adresse) repart de zéro.
 */
let chapter = { path: '', id: '' };
const chapterId = (): string => {
  if (chapter.path !== location.pathname) chapter = { path: location.pathname, id: `page-${crypto.randomUUID()}` };
  return chapter.id;
};
/** Attente (ms) d'une tranche voisine pas encore chargée avant de traduire le lot sans elle. */
const NEIGHBOR_WAIT_MS = 4000;
/** Hauteur de tranche maximale pour un lot assemblé : les tranches gardent la résolution de la page. */
const UNIT_TILE_HEIGHT_RATIO_MAX = 2.4;
/** Limites d'un canvas assemblé (côté et surface), sous celles des navigateurs. */
const MAX_CANVAS_SIDE = 30000;
const MAX_CANVAS_AREA = 100_000_000;

const g = globalThis as unknown as Record<string, unknown>;

if (!g[GUARD]) {
  g[GUARD] = true;
  const overlays = new WeakMap<HTMLImageElement, OverlayController>();
  /** Images déjà traduites (ou en cours) : le suivi au défilement ne les retraduit pas. */
  let covered = new WeakSet<HTMLImageElement>();
  /** Instant où les images propres d'un lot ont été vues chargées (attente des voisines). */
  const loadedSince = new WeakMap<HTMLImageElement, number>();
  /** Adresse (attributs src et srcset) de chaque image au moment où elle a été lue pour la traduction. */
  const srcAt = new WeakMap<HTMLImageElement, string>();
  const srcKey = (img: HTMLImageElement): string => `${img.getAttribute('src') ?? ''}\n${img.getAttribute('srcset') ?? ''}`;
  /**
   * L'image traduite est-elle affichée ? Non si le site l'a retirée, déchargée (image d'attente, lecteurs qui libèrent les
   * images loin de l'écran), cachée, ou remplacée par une autre : sa traduction est alors masquée jusqu'à son retour.
   */
  const shown = (img: HTMLImageElement): boolean => {
    if (!img.isConnected || !isImageLoaded(img)) return false;
    const at = srcAt.get(img);
    if (at !== undefined && at !== srcKey(img)) return false;
    return typeof img.checkVisibility !== 'function' || img.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  let stopSelection: (() => void) | undefined;

  const isSingle = (job: Job): boolean => job.images.length === 1 && !job.before && !job.after;

  /** Boîte d'une image pouvant faire partie d'une bande (coordonnées de la fenêtre, toutes lues au même instant). */
  const sliceBox = (img: HTMLImageElement): Box | undefined => {
    if (!img.isConnected) return undefined;
    const cs = getComputedStyle(img);
    if (cs.display === 'none' || cs.visibility === 'hidden') return undefined;
    const r = img.getBoundingClientRect();
    if (r.width < MIN_SLICE_WIDTH_PX || r.height < MIN_SLICE_HEIGHT_PX) return undefined;
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };

  /** Chaînes de tranches empilées du document (une image isolée = chaîne d'un élément). */
  const chains = (): HTMLImageElement[][] => {
    const entries = Array.from(document.images).flatMap((img) => {
      const box = sliceBox(img);
      return box ? [{ img, box }] : [];
    });
    return chainBoxes(entries.map((e) => e.box)).map((chain) => chain.map((i) => entries[i]!.img));
  };

  /**
   * Travaux de la page : images seules éligibles, et lots de tranches. Un lot ne regroupe que des tranches déjà
   * chargées et qui se suivent : ce qui est chargé part sans attendre la fin de l'épisode (le dernier lot attend un
   * peu sa voisine du dessous, cf. `isReady`). `skip` : images à laisser de côté (suivi au défilement : ce qui est
   * déjà traduit ou en cours ne l'est pas deux fois, même si la bande s'allonge).
   */
  const planJobs = (skip: (img: HTMLImageElement) => boolean = () => false): Job[] => {
    const eligible = new Set(listEligibleImages());
    const jobs: Job[] = [];
    for (const chain of chains()) {
      if (chain.length < 2) {
        const img = chain[0];
        if (img && eligible.has(img) && !skip(img)) jobs.push({ key: img, images: [img] });
        continue;
      }
      // Suites de tranches à traduire (toutes, ou celles pas encore couvertes).
      let runStart = -1;
      for (let i = 0; i <= chain.length; i++) {
        const open = i < chain.length && isImageLoaded(chain[i]!) && !skip(chain[i]!);
        if (open && runStart < 0) runStart = i;
        if (!open && runStart >= 0) {
          for (const { start, end } of planChunks(i - runStart)) {
            const a = runStart + start;
            const b = runStart + end;
            jobs.push({ key: chain[a]!, images: chain.slice(a, b + 1), before: chain[a - 1], after: chain[b + 1] });
          }
          runStart = -1;
        }
      }
    }
    return jobs;
  };

  /** Travail pour une image choisie (sélection, menu contextuel) : son lot si elle fait partie d'une bande. */
  const jobFor = (img: HTMLImageElement): Job => planJobs().find((j) => j.images.includes(img)) ?? { key: img, images: [img] };

  /** Prêt à traduire : images propres chargées, et voisines chargées (ou attendues assez longtemps). */
  const isReady = (job: Job): boolean => {
    if (!job.images.every(isImageLoaded)) return false;
    const now = Date.now();
    const since = loadedSince.get(job.key) ?? now;
    loadedSince.set(job.key, since);
    const neighborOk = (n: HTMLImageElement | undefined): boolean => !n || isImageLoaded(n) || now - since >= NEIGHBOR_WAIT_MS;
    return neighborOk(job.before) && neighborOk(job.after);
  };

  /** Contexte réellement utilisé par un lot (voisines lisibles), décidé à la capture. */
  interface UnitContext {
    before: boolean;
    after: boolean;
  }

  /** Zone de l'overlay d'un lot : tranches propres, plus le contexte pris sur les voisines. */
  const unitTarget = (job: Job, ctx: UnitContext, natural: () => { width: number; height: number }): OverlayTarget => {
    const contextTop = (): number => (ctx.before && job.before ? job.before.getBoundingClientRect().height * CONTEXT_RATIO : 0);
    const contextBottom = (): number => (ctx.after && job.after ? job.after.getBoundingClientRect().height * CONTEXT_RATIO : 0);
    return {
      rect: () => {
        const first = job.images[0]!.getBoundingClientRect();
        const last = job.images[job.images.length - 1]!.getBoundingClientRect();
        const top = contextTop();
        return { left: first.left, top: first.top - top, width: first.width, height: last.bottom - first.top + top + contextBottom() };
      },
      natural,
      elements: [...job.images, ...(job.before ? [job.before] : []), ...(job.after ? [job.after] : [])],
      toolbarOffset: contextTop,
      present: () => job.images.every(shown),
    };
  };

  /** Lit chaque tranche du lot (avec tous les replis de lecture) et les assemble selon la mise en page. */
  const captureUnit = async (job: Job, ctx: UnitContext): Promise<{ image: CapturedImage; geometry: UnitGeometry; size: { width: number; height: number } }> => {
    const own: ImageBitmap[] = [];
    for (const img of job.images) own.push(await createImageBitmap(toBlob(await captureImage(img))));
    const neighbor = async (img: HTMLImageElement | undefined): Promise<ImageBitmap | undefined> => {
      if (!img || !(await waitForImage(img, 1500))) return undefined;
      try {
        return await createImageBitmap(toBlob(await captureImage(img)));
      } catch {
        return undefined; // contexte facultatif
      }
    };
    const before = await neighbor(job.before);
    const after = await neighbor(job.after);
    ctx.before = before !== undefined;
    ctx.after = after !== undefined;
    const box = (img: HTMLImageElement): Box => {
      const r = img.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const geometry = unitGeometry(
      job.images.map(box),
      before && job.before ? box(job.before) : undefined,
      after && job.after ? box(job.after) : undefined,
    );
    // Résolution : celle de la première tranche lue, bornée par les limites d'un canvas.
    let scale = own[0]!.width / geometry.width;
    scale = Math.min(scale, MAX_CANVAS_SIDE / geometry.height, MAX_CANVAS_SIDE / geometry.width, Math.sqrt(MAX_CANVAS_AREA / (geometry.width * geometry.height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(geometry.width * scale));
    canvas.height = Math.max(1, Math.round(geometry.height * scale));
    const c2d = canvas.getContext('2d');
    if (!c2d) throw new Error('canvas');
    c2d.fillStyle = '#ffffff';
    c2d.fillRect(0, 0, canvas.width, canvas.height);
    for (const piece of geometry.pieces) {
      const bmp = piece.index < 0 ? before : piece.index >= own.length ? after : own[piece.index];
      if (!bmp) continue;
      c2d.drawImage(bmp, 0, piece.srcTop * bmp.height, bmp.width, piece.srcHeight * bmp.height, 0, piece.y * scale, canvas.width, piece.height * scale);
    }
    for (const bmp of [...own, before, after]) bmp?.close();
    return { image: await fromCanvas(canvas), geometry, size: { width: canvas.width, height: canvas.height } };
  };

  const toBlob = (image: CapturedImage): Blob => base64ToBlob(image.data, image.mimeType);

  /** Traduit une image ou un lot de tranches et renvoie le résultat pour la file « toute la page ». */
  const translateJob = async (job: Job): Promise<BatchOutcome> => {
    for (const img of job.images) {
      covered.add(img);
      srcAt.delete(img);
      if (img !== job.key) overlays.get(img)?.destroy();
    }
    overlays.get(job.key)?.destroy();
    const tr = await getTranslator();
    const single = isSingle(job);
    const ctx: UnitContext = { before: false, after: false };
    let unitSize = { width: 1, height: 1 };
    const overlay = createOverlay(
      single ? { ...imageTarget(job.key), present: () => shown(job.key) } : unitTarget(job, ctx, () => unitSize),
      () => overlays.delete(job.key),
      single
        ? (bubbles) => {
            const message: OpenEditorMessage = { type: 'open-editor', imageUrl: job.key.currentSrc || job.key.src, bubbles: [...bubbles] };
            void chrome.runtime.sendMessage(message);
          }
        : undefined,
      tr,
    );
    overlays.set(job.key, overlay);
    overlay.setStatus(tr.t('content.translating'), 'busy');
    try {
      let image: CapturedImage;
      let geometry: UnitGeometry | undefined;
      if (single) {
        image = await captureImage(job.key);
      } else {
        const unit = await captureUnit(job, ctx);
        image = unit.image;
        geometry = unit.geometry;
        unitSize = unit.size;
      }
      // Image(s) telles qu'elles viennent d'être lues : la traduction ne s'affiche que sur celles-ci.
      for (const img of job.images) srcAt.set(img, srcKey(img));
      // Lot de tranches : seules les bulles centrées sur ses propres tranches sont affichées (le contexte l'est par le voisin).
      const shownBubbles = (list: readonly Bubble[]): Bubble[] => (geometry ? ownBubbles(list, geometry) : [...list]);
      // Réduction avant l'envoi (premier poste de coût IA) ; les bulles reviennent en coordonnées relatives (0..1),
      // donc valables telles quelles sur l'image d'origine pour l'overlay et l'éditeur.
      const { maxImageLongSide, targetLang, readingMode, ecoMode } = await getSettings();
      // Mode éco : traduction locale si le navigateur sait faire la paire de langues ; sinon retour au mode normal, avec une note.
      let eco = false;
      let ecoNote = '';
      if (ecoMode) {
        const support = await checkEcoSupport(targetLang);
        eco = support.ok;
        if (!support.ok) ecoNote = tr.t(support.reason === 'unsupported' ? 'content.ecoFallbackUnsupported' : 'content.ecoFallbackUnavailable');
      }
      const localize = async (reply: Extract<TranslateReply, { ok: true }>): Promise<Bubble[]> => {
        if (!reply.eco) return reply.result.bubbles;
        try {
          const local = await translateBubblesLocally(reply.result.bubbles, {
            sourceLang: reply.eco.sourceLang ?? 'ja',
            targetLang,
            glossary: reply.eco.glossary,
          });
          ecoNote = local.failed > 0 ? tr.t('content.ecoLocalFailed', { n: local.failed }) : tr.t('content.ecoLocal');
          return local.bubbles;
        } catch {
          ecoNote = tr.t('content.ecoLocalFailed', { n: reply.result.bubbles.length });
          return reply.result.bubbles;
        }
      };
      const withNote = (text: string): string => (ecoNote ? `${text} ${ecoNote}` : text);
      overlay.setLanguage(targetLang);
      // Bande verticale (webtoon) : découpée en tranches, jamais réduite d'un bloc ; sinon réduction comme avant.
      // Lot assemblé : tranches aussi hautes que le permet le côté long maximal (moins d'appels, même résolution).
      const tileOptions = geometry
        ? { heightRatio: Math.min(UNIT_TILE_HEIGHT_RATIO_MAX, Math.max(TILE_HEIGHT_RATIO, maxImageLongSide / unitSize.width)) }
        : {};
      const prepared = await prepareImage(image, maxImageLongSide, canvasRasterizer, tileOptions);
      // Pixels d'origine pour échantillonner le fond de chaque bulle ; sans eux, le fond est supposé blanc.
      const bitmap = await createImageBitmap(toBlob(image)).catch(() => undefined);
      if (prepared.kind === 'strip') {
        const { strip } = prepared;
        overlay.setSource(bitmap);
        const mode = readingMode === 'auto' ? 'webtoon' : readingMode;
        const total = strip.tiles.length;
        overlay.setStatus(tr.t('content.translatingTile', { done: 0, total }), 'busy');
        const out = await translateStrip(strip, {
          direction: mode === 'manga' ? 'rtl' : mode === 'comics' ? 'ltr' : 'ttb',
          concurrency: STRIP_TILE_CONCURRENCY,
          chapterId: chapterId(),
          translateTile: async ({ prepared: tile, tileIndex, tileCount, chapterId }) => {
            const message: TranslateMessage = {
              type: 'translate',
              image: tile.image,
              readingMode: mode,
              ...(eco ? { eco: true } : {}),
              tile: { index: tileIndex, count: tileCount, chapterId },
            };
            const reply = (await chrome.runtime.sendMessage(message)) as TranslateReply | undefined;
            if (!reply) throw new Error(tr.t('content.noReply'));
            if (!reply.ok) throw new ReplyError(reply.message, reply.code);
            return { bubbles: await localize(reply), cached: reply.cached };
          },
          onProgress: ({ done, bubbles }) => {
            overlay.setBubbles(shownBubbles(bubbles));
            if (done < total) overlay.setStatus(tr.t('content.translatingTile', { done, total }), 'busy');
          },
        });
        const shown = shownBubbles(out.bubbles);
        const n = shown.length;
        const tail = out.truncated ? ` ${tr.t('content.truncated')}` : '';
        const stripOutcome: BatchOutcome =
          out.error instanceof ReplyError && out.error.code === 'QUOTA_EXCEEDED'
            ? 'quota'
            : out.error !== undefined
              ? 'error'
              : out.tilesCached === out.tileCount
                ? 'cached'
                : 'translated';
        if (out.error !== undefined) {
          const why = errorText(out.error, tr);
          overlay.setStatus(withNote(`${tr.t('content.stripError', { why, done: out.tilesDone, total: out.tileCount })}${tail}`), 'error');
        } else {
          const cached = out.tilesCached > 0 ? tr.t('content.stripCached', { n: out.tilesCached }) : '';
          overlay.setStatus(withNote(`${tr.t('content.stripDone', { summary: tr.tn('common.bubblesTranslated', n), tiles: out.tileCount, cached })}${tail}`));
        }
        overlay.setBubbles(shown);
        return stripOutcome;
      }
      const message: TranslateMessage = {
        type: 'translate',
        image: prepared.prepared.image,
        chapterId: chapterId(),
        ...(eco ? { eco: true } : {}),
        ...(prepared.prepared.resized && prepared.prepared.original
          ? { original: prepared.prepared.original, originalSize: prepared.prepared.originalSize }
          : {}),
      };
      const reply = (await chrome.runtime.sendMessage(message)) as TranslateReply | undefined;
      if (!reply) throw new Error(tr.t('content.noReply'));
      if (!reply.ok) {
        overlay.setStatus(reply.message, 'error');
        return reply.code === 'QUOTA_EXCEEDED' ? 'quota' : 'error';
      }
      const shown = shownBubbles(await localize(reply));
      const n = shown.length;
      overlay.setSource(bitmap);
      overlay.setBubbles(shown);
      const summary = tr.tn('common.bubblesTranslated', n);
      overlay.setStatus(withNote(n === 0 ? tr.t('content.noBubbles') : reply.cached ? tr.t('content.fromCache', { summary }) : summary));
      return reply.cached ? 'cached' : 'translated';
    } catch (e) {
      overlay.setStatus(errorText(e, tr), 'error');
      return e instanceof ReplyError && e.code === 'QUOTA_EXCEEDED' ? 'quota' : 'error';
    }
  };

  /**
   * « Traduire toute la page », puis suivi : les images déjà chargées sont traduites tout de suite, celles qui se
   * chargent ensuite (défilement) au fur et à mesure, sans retraduire ce qui l'est déjà. Les traductions restent affichées.
   */
  interface Session {
    stopped: boolean;
    panel: BatchPanel;
    /** Décompte du passage ; le total est recalculé (terminées + en cours + en attente). */
    counts: Omit<BatchProgress, 'total'>;
    /** Travaux prêts à partir ou qui attendent une voisine ; replanifiés à chaque passage du suivi. */
    pending: Job[];
    running: number;
    /** Images des travaux en cours : jamais replanifiées. */
    busy: Set<HTMLImageElement>;
    quota: boolean;
    /** Suivi au défilement actif (observateurs branchés). */
    watching: boolean;
    stopWatching(): void;
  }
  let session: Session | undefined;
  const emptyCounts = (): Session['counts'] => ({ done: 0, translated: 0, cached: 0, failed: 0 });

  const report = async (s: Session): Promise<void> => {
    const tr = await getTranslator();
    const c: BatchProgress = { ...s.counts, total: s.counts.done + s.running + s.pending.length };
    if (s.running > 0 || s.pending.length > 0) return s.panel.progress(c);
    if (c.total === 0) return s.panel.finish(s.watching ? `${tr.t('batch.none')} ${tr.t('batch.watching')}` : tr.t('batch.none'));
    const counts = tr.t('batch.counts', { translated: c.translated, cached: c.cached, failed: c.failed });
    const head = s.quota
      ? tr.t('batch.quotaStopped', { done: c.done, total: c.total })
      : s.stopped
        ? tr.t('batch.stopped', { done: c.done, total: c.total })
        : tr.t('batch.done', { total: c.total });
    const watching = s.watching ? ` ${tr.t('batch.watching')}` : '';
    s.panel.finish(`${head} ${counts}${watching}`);
  };

  /**
   * Ordre de passage : d'abord ce qui est à l'écran (de haut en bas), puis ce qui est juste en dessous (la suite de la
   * lecture), enfin ce qui est au-dessus, du plus proche au plus lointain.
   */
  const urgency = (job: Job): number => {
    const top = job.images[0]!.getBoundingClientRect().top;
    const bottom = job.images[job.images.length - 1]!.getBoundingClientRect().bottom;
    const height = window.innerHeight;
    if (bottom > 0 && top < height) return top;
    if (top >= height) return 1e7 + top;
    return 2e7 - bottom;
  };

  /** Lance les travaux prêts, les plus urgents d'abord, au plus `CONCURRENCY` à la fois. */
  const pump = (s: Session): void => {
    const ranked = s.pending.map((job) => ({ job, rank: urgency(job) })).sort((a, b) => a.rank - b.rank);
    for (const { job } of ranked) {
      if (s.stopped || s.running >= CONCURRENCY) break;
      if (!isReady(job)) continue;
      s.pending.splice(s.pending.indexOf(job), 1);
      s.running++;
      for (const img of job.images) s.busy.add(img);
      void translateJob(job)
        .catch((): BatchOutcome => 'error')
        .then((outcome) => {
          s.running--;
          for (const img of job.images) s.busy.delete(img);
          s.counts.done++;
          if (outcome === 'translated') s.counts.translated++;
          else if (outcome === 'cached') s.counts.cached++;
          else if (outcome === 'quota') s.quota = true;
          else s.counts.failed++;
          if (s.quota) {
            s.pending = [];
            s.stopWatching();
          }
          pump(s);
          void report(s);
        });
    }
  };

  /** Replanifie la page (images chargées, pas encore traduites ni en cours), lance ce qui est prêt, met le panneau à jour. */
  const scan = (s: Session): void => {
    if (s.stopped || s.quota || !s.watching) return;
    s.pending = planJobs((img) => covered.has(img) || s.busy.has(img)).filter((j) => j.images.every(isImageLoaded));
    pump(s);
    void report(s);
  };

  const translateAll = async (): Promise<void> => {
    const tr = await getTranslator();
    if (session && !session.stopped) {
      // Nouveau clic pendant le suivi : on repasse sur toutes les images chargées (le cache local évite de payer deux
      // fois ce qui est identique), avec un nouveau décompte si plus rien n'était en cours.
      const s = session;
      if (s.running === 0 && s.pending.length === 0) s.counts = emptyCounts();
      covered = new WeakSet();
      s.panel.show();
      scan(s);
      return;
    }
    const panel = createBatchPanel(tr);
    let scanTimer = 0;
    let interval = 0;
    const scheduleScan = (): void => {
      if (scanTimer || s.stopped) return;
      scanTimer = window.setTimeout(() => {
        scanTimer = 0;
        scan(s);
      }, 400);
    };
    const observer = new MutationObserver(scheduleScan);
    const s: Session = {
      stopped: false,
      panel,
      counts: emptyCounts(),
      pending: [],
      running: 0,
      busy: new Set(),
      quota: false,
      watching: true,
      stopWatching: () => {
        s.watching = false;
        s.pending = []; // travaux pas encore partis (voisine attendue) : abandonnés avec le suivi
        observer.disconnect();
        document.removeEventListener('load', scheduleScan, true);
        window.removeEventListener('scroll', scheduleScan, true);
        window.clearInterval(interval);
        window.clearTimeout(scanTimer);
        panel.onStopWatching(undefined);
        if (session === s) session = undefined;
      },
    };
    session = s;
    panel.onStop(() => {
      s.stopped = true;
      s.pending = [];
      s.stopWatching();
      void report(s);
    });
    panel.onStopWatching(() => {
      s.stopWatching();
      // Travaux encore en cours : le panneau finira sur le décompte ; sinon, message de fin du suivi.
      if (s.running === 0 && s.pending.length === 0) void getTranslator().then((t) => panel.finish(t.t('batch.watchStopped')));
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });
    // `load` ne remonte pas : écouté en phase de capture pour toutes les images.
    document.addEventListener('load', scheduleScan, true);
    window.addEventListener('scroll', scheduleScan, { capture: true, passive: true });
    // Voisines attendues trop longtemps : un lot finit par partir sans elles.
    interval = window.setInterval(scheduleScan, 2000);
    scan(s);
  };

  chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse: (r: unknown) => void) => {
    const msg = raw as ContentMessage;
    if (msg.type === 'start-selection') {
      stopSelection?.();
      void getTranslator().then((tr) => {
        stopSelection = startSelection((img) => void translateJob(jobFor(img)), undefined, tr);
      });
    } else if (msg.type === 'translate-all') {
      void translateAll();
    } else if (msg.type === 'translate-image') {
      const img = findBySrc(msg.srcUrl);
      if (img) void translateJob(jobFor(img));
    }
    sendResponse(true);
    return false;
  });

  function findBySrc(srcUrl: string): HTMLImageElement | undefined {
    const matches = Array.from(document.images).filter((i) => (i.currentSrc || i.src) === srcUrl);
    return matches.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  }
}
