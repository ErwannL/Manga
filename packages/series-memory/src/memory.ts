import { ConsistencyChecker, type ConsistencyIssue, type EnforceInput } from './consistency.js';
import type { Character } from './model.js';
import type { SeriesMemoryStore } from './store.js';
import { containsTerm, termRegex } from './text.js';

/** Entrée de rappel : forme structurellement identique à `SeriesMemoryEntry` du pipeline. */
export interface RecallEntry {
  source: string;
  target: string;
  note?: string;
}

export interface RecallQuery {
  sourceLang?: string;
  targetLang: string;
  texts: string[];
}

export interface TermCandidate {
  term: string;
  occurrences: number;
  kind: 'katakana' | 'name';
}

export interface SeriesMemoryServiceOptions {
  store: SeriesMemoryStore;
  seriesId: string;
  /** Nombre maximal d'entrées rappelées (défaut 50). */
  maxEntries?: number;
  /** Taille maximale cumulée (source + cible + note) des entrées rappelées (défaut 4000 caractères). */
  maxChars?: number;
}

/** Langues dans lesquelles les fiches personnages sont rédigées (déclarées fr/en) : repli sur le nom source. */
const CHARACTER_NOTE_LANGS: readonly string[] = ['fr', 'en'];

function characterNote(c: Character): string {
  const parts: string[] = ['personnage'];
  if (c.gender && c.gender !== 'unknown') parts.push(`genre : ${c.gender}`);
  if (c.pronouns) parts.push(`pronoms : ${c.pronouns}`);
  if (c.register) parts.push(`registre : ${c.register}`);
  if (c.verbalTics.length > 0) parts.push(`tics verbaux : ${c.verbalTics.join(', ')}`);
  if (c.notes) parts.push(c.notes);
  return parts.join(' ; ');
}

/** Mémoire d'une série : rappel, vérification de cohérence et suggestion de nouveaux termes. */
export class SeriesMemoryService {
  readonly checker: ConsistencyChecker;
  private readonly maxEntries: number;
  private readonly maxChars: number;

  constructor(private readonly options: SeriesMemoryServiceOptions) {
    this.maxEntries = options.maxEntries ?? 50;
    this.maxChars = options.maxChars ?? 4000;
    this.checker = new ConsistencyChecker(() => options.store.listGlossary(options.seriesId));
  }

  /**
   * Tous les termes sources connus de la série (glossaire, noms et alias des personnages), pour rapprocher une
   * lecture d'OCR approximative d'un terme connu (`recall` ne rend que les termes déjà présents à l'identique dans le texte).
   */
  async sourceTerms(): Promise<string[]> {
    const { store, seriesId } = this.options;
    const [glossary, characters] = await Promise.all([store.listGlossary(seriesId), store.listCharacters(seriesId)]);
    const terms = new Set<string>();
    for (const g of glossary) terms.add(g.sourceTerm);
    for (const c of characters) for (const n of [c.sourceName, ...c.aliases]) terms.add(n);
    return [...terms].slice(0, 500);
  }

  /**
   * Entrées pertinentes pour les textes donnés : correspondance exacte, insensible à la casse, noms et alias
   * de personnages inclus. Priorité : termes verrouillés, personnages, autres termes, expressions ; borné.
   */
  async recall(query: RecallQuery): Promise<RecallEntry[]> {
    const { store, seriesId } = this.options;
    const { targetLang, texts } = query;
    const hit = (term: string): boolean => texts.some((t) => containsTerm(t, term));

    const [glossary, characters, expressions] = await Promise.all([
      store.listGlossary(seriesId),
      store.listCharacters(seriesId),
      store.listExpressions(seriesId),
    ]);

    const locked: RecallEntry[] = [];
    const free: RecallEntry[] = [];
    for (const g of glossary) {
      const target = g.translations[targetLang];
      if (target === undefined || !hit(g.sourceTerm)) continue;
      const note = [g.locked ? 'terme verrouillé : rendu obligatoire' : '', g.notes ?? ''].filter(Boolean).join(' ; ');
      (g.locked ? locked : free).push({ source: g.sourceTerm, target, ...(note ? { note } : {}) });
    }

    const chars: RecallEntry[] = [];
    for (const c of characters) {
      // Fiche rédigée en fr/en (registre, tics) : pour une autre langue, elle n'est injectée que si le nom y est
      // explicitement traduit (jamais de contenu d'une langue réutilisé tel quel pour une autre).
      const explicit = c.names[targetLang];
      if (explicit === undefined && !CHARACTER_NOTE_LANGS.includes(targetLang)) continue;
      const target = explicit ?? c.sourceName;
      const note = characterNote(c);
      for (const name of [c.sourceName, ...c.aliases]) {
        if (hit(name)) chars.push({ source: name, target, note });
      }
    }

    const exprs: RecallEntry[] = [];
    for (const e of expressions) {
      const target = e.renderings[targetLang];
      if (target !== undefined && hit(e.source)) exprs.push({ source: e.source, target });
    }

    const out: RecallEntry[] = [];
    const seen = new Set<string>();
    let chars_ = 0;
    for (const entry of [...locked, ...chars, ...free, ...exprs]) {
      if (out.length >= this.maxEntries) break;
      const key = `${entry.source.toLowerCase()}\u0000${entry.target}`;
      if (seen.has(key)) continue;
      const size = entry.source.length + entry.target.length + (entry.note?.length ?? 0);
      if (chars_ + size > this.maxChars) continue;
      seen.add(key);
      chars_ += size;
      out.push(entry);
    }
    return out;
  }

  /** Vérifie (et corrige si verrouillé) les traductions d'une page. Voir `ConsistencyChecker.enforce`. */
  async enforce(input: EnforceInput): Promise<{ items: Array<{ id: string; target: string }>; warnings: ConsistencyIssue[] }> {
    const r = await this.checker.enforce(input);
    return { items: r.items, warnings: r.issues };
  }

  /**
   * Propose de nouveaux termes candidats (katakana, noms propres répétés) absents de la mémoire.
   * N'enregistre RIEN : à valider par un humain puis à ajouter via le store.
   */
  async learn(texts: string[], options: { minOccurrences?: number; limit?: number } = {}): Promise<TermCandidate[]> {
    const { store, seriesId } = this.options;
    const min = options.minOccurrences ?? 2;
    const [glossary, characters] = await Promise.all([store.listGlossary(seriesId), store.listCharacters(seriesId)]);
    const known = [...glossary.map((g) => g.sourceTerm), ...characters.flatMap((c) => [c.sourceName, ...c.aliases])];
    const isKnown = (term: string): boolean => known.some((k) => termRegex(k).test(term) || k.toLowerCase() === term.toLowerCase());

    const counts = new Map<string, TermCandidate>();
    const add = (term: string, kind: TermCandidate['kind']): void => {
      const c = counts.get(term);
      if (c) c.occurrences += 1;
      else counts.set(term, { term, occurrences: 1, kind });
    };
    for (const text of texts) {
      for (const m of text.matchAll(/[゠-ヿ]{2,}/gu)) add(m[0], 'katakana');
      for (const m of text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}\p{Ll}{2,}(?:[ -]\p{Lu}\p{Ll}+)*/gu)) add(m[0], 'name');
    }
    return [...counts.values()]
      .filter((c) => c.occurrences >= min && !isKnown(c.term))
      .sort((a, b) => b.occurrences - a.occurrences || a.term.localeCompare(b.term))
      .slice(0, options.limit ?? 20);
  }
}
