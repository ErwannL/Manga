/**
 * Choix de série et de chapitre, mémorisés par nom de fichier ouvert (localStorage). Données non sensibles : un
 * identifiant de série (UUID) et un numéro de chapitre, jamais le contenu du fichier.
 */

const KEY = 'manga.mobile.seriesChoice';
/** Nombre de fichiers dont on garde le choix (les plus récents) : évite de faire grossir le stockage sans limite. */
export const MAX_REMEMBERED_FILES = 50;

export interface SeriesChoice {
  seriesId?: string | undefined;
  /** Numéro de chapitre saisi (facultatif), déjà normalisé pour l'API. */
  chapter?: string | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAPTER = /^[\w.:-]{1,128}$/;

/** Numéro de chapitre accepté par l'API (`chapterId` : lettres, chiffres, `_ . : -`, 128 signes) ; les espaces deviennent `-`. */
export function normalizeChapter(raw: string | undefined): string | undefined {
  const value = (raw ?? '').trim().replace(/\s+/g, '-');
  return CHAPTER.test(value) ? value : undefined;
}

export const isSeriesId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

type Stored = Record<string, { s?: unknown; c?: unknown }>;

function readAll(storage: Pick<Storage, 'getItem'>): Stored {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Stored) : {};
  } catch {
    return {};
  }
}

/** Choix mémorisé pour ce nom de fichier ; valeurs invalides ignorées. */
export function loadSeriesChoice(storage: Pick<Storage, 'getItem'>, fileName: string): SeriesChoice {
  const all = readAll(storage);
  const entry = Object.hasOwn(all, fileName) ? all[fileName] : undefined;
  const seriesId = isSeriesId(entry?.s) ? entry.s : undefined;
  const chapter = normalizeChapter(typeof entry?.c === 'string' ? entry.c : undefined);
  return { ...(seriesId ? { seriesId } : {}), ...(chapter ? { chapter } : {}) };
}

/** Mémorise le choix ; un choix vide efface l'entrée. Le fichier le plus récemment réglé passe en dernier. */
export function saveSeriesChoice(storage: Pick<Storage, 'getItem' | 'setItem'>, fileName: string, choice: SeriesChoice): void {
  try {
    const all = readAll(storage);
    delete all[fileName];
    if (choice.seriesId || choice.chapter) {
      all[fileName] = { ...(choice.seriesId ? { s: choice.seriesId } : {}), ...(choice.chapter ? { c: choice.chapter } : {}) };
    }
    const names = Object.keys(all);
    for (const old of names.slice(0, Math.max(0, names.length - MAX_REMEMBERED_FILES))) delete all[old];
    storage.setItem(KEY, JSON.stringify(all));
  } catch {
    // stockage indisponible : le choix vaut pour la session
  }
}

/** Champs à joindre à une requête de traduction, comme l'extension : `seriesId`, et `chapterId` si un chapitre est saisi. */
export function seriesRequestFields(choice: SeriesChoice): { seriesId?: string; chapterId?: string } {
  return {
    ...(choice.seriesId ? { seriesId: choice.seriesId } : {}),
    ...(choice.chapter ? { chapterId: choice.chapter } : {}),
  };
}
