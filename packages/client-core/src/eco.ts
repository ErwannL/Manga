import type { Bubble } from '@manga/shared';

/**
 * Mode éco (sur l'appareil) : traduction locale du texte des bulles avec l'API `Translator` intégrée au navigateur,
 * quand elle existe. La détection et l'OCR restent côté serveur ; seule l'étape de traduction est locale.
 *
 * Compromis de qualité (voir docs/mode-eco.md) : le modèle local est plus petit que le modèle du serveur, ne reçoit
 * ni le contexte du chapitre ni la fiche des personnages ; le glossaire de la série est appliqué après coup, par
 * substitution (au mieux). Le mode normal reste la référence de qualité.
 */

export interface LocalTranslatorInstance {
  translate(text: string): Promise<string>;
  destroy?(): void;
}

export interface TranslatorApi {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(options: { sourceLanguage: string; targetLanguage: string }): Promise<LocalTranslatorInstance>;
}

/** Langues lues par l'OCR (`LANGS` de l'API). La paire locale dépend de la langue réellement lue. */
export const ECO_SOURCE_LANGS = ['ja', 'ko', 'zh', 'en'] as const;

export type EcoSupport = { ok: true } | { ok: false; reason: 'unsupported' | 'unavailable' };

/** Détection de fonctionnalité : `'Translator' in self`. `scope` est injectable pour les tests. */
export function getTranslatorApi(scope: object = globalThis): TranslatorApi | undefined {
  if (!('Translator' in scope)) return undefined;
  const api = (scope as { Translator?: unknown }).Translator;
  return api !== null && typeof api === 'object' && typeof (api as TranslatorApi).availability === 'function' ? (api as TranslatorApi) : undefined;
}

const usable = (a: string): boolean => a === 'available' || a === 'downloadable' || a === 'downloading';

/**
 * Le mode éco est utilisable si l'API existe et si `availability()` accepte la paire pour chaque langue source
 * possible (hors paire identique). Sinon l'appelant retombe sur le mode normal.
 */
export async function checkEcoSupport(targetLang: string, scope: object = globalThis, sources: readonly string[] = ECO_SOURCE_LANGS): Promise<EcoSupport> {
  const api = getTranslatorApi(scope);
  if (!api) return { ok: false, reason: 'unsupported' };
  const target = targetLang.toLowerCase().split('-')[0] ?? targetLang;
  try {
    for (const source of sources) {
      if (source === target) continue;
      if (!usable(await api.availability({ sourceLanguage: source, targetLanguage: target }))) return { ok: false, reason: 'unavailable' };
    }
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  return { ok: true };
}

/** Terme du glossaire de la série, déjà filtré sur la langue cible. */
export interface GlossaryHint {
  source: string;
  target: string;
  /** Rendus à proscrire (ex. une traduction erronée déjà vue) : remplacés par `target` s'ils apparaissent. */
  avoid?: readonly string[] | undefined;
}

const token = (i: number): string => `⟦${i}⟧`;
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Remplace chaque terme du glossaire présent dans le texte source par un jeton opaque, avant la traduction locale.
 * Le plus long terme est traité en premier.
 */
export function protectGlossaryTerms(text: string, glossary: readonly GlossaryHint[]): { text: string; used: Array<{ index: number; hint: GlossaryHint }> } {
  const used: Array<{ index: number; hint: GlossaryHint }> = [];
  let out = text;
  const ordered = [...glossary].sort((a, b) => b.source.length - a.source.length);
  for (const hint of ordered) {
    if (hint.source === '' || !out.includes(hint.source)) continue;
    const index = used.length;
    out = out.split(hint.source).join(token(index));
    used.push({ index, hint });
  }
  return { text: out, used };
}

/** Remet le rendu du glossaire à la place des jetons ; si un jeton a disparu, remplace les rendus proscrits. */
export function restoreGlossaryTerms(translated: string, used: ReadonlyArray<{ index: number; hint: GlossaryHint }>): string {
  let out = translated;
  for (const { index, hint } of used) {
    const t = token(index);
    if (out.includes(t)) {
      out = out.split(t).join(hint.target);
      continue;
    }
    for (const bad of hint.avoid ?? []) {
      if (bad === '') continue;
      out = out.replace(new RegExp(escapeRegExp(bad), 'gi'), hint.target);
    }
  }
  return out;
}

export interface LocalTranslateResult {
  bubbles: Bubble[];
  translated: number;
  /** Bulles gardées en texte source (erreur du traducteur local ou texte vide). */
  failed: number;
}

export interface LocalTranslateOptions {
  sourceLang: string;
  targetLang: string;
  glossary?: readonly GlossaryHint[];
  scope?: object;
}

/** Traduit localement le texte source de chaque bulle ; une bulle en échec reste `untranslated` avec son texte d'origine. */
export async function translateBubblesLocally(bubbles: readonly Bubble[], opts: LocalTranslateOptions): Promise<LocalTranslateResult> {
  const api = getTranslatorApi(opts.scope);
  if (!api) throw new Error('Translator API indisponible');
  const target = opts.targetLang.toLowerCase().split('-')[0] ?? opts.targetLang;
  const translator = await api.create({ sourceLanguage: opts.sourceLang, targetLanguage: target });
  let translated = 0;
  let failed = 0;
  try {
    const out: Bubble[] = [];
    for (const b of bubbles) {
      const source = b.sourceText;
      if (source.trim() === '') {
        out.push({ ...b, status: 'untranslated' });
        failed++;
        continue;
      }
      try {
        const { text, used } = protectGlossaryTerms(source, opts.glossary ?? []);
        const raw = await translator.translate(text);
        const final = restoreGlossaryTerms(raw, used).trim();
        if (final === '') throw new Error('empty');
        const done: Bubble = { ...b, translatedText: final };
        delete done.status;
        out.push(done);
        translated++;
      } catch {
        out.push({ ...b, translatedText: source, status: 'untranslated' });
        failed++;
      }
    }
    return { bubbles: out, translated, failed };
  } finally {
    translator.destroy?.();
  }
}
