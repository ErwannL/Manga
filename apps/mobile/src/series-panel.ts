import { canWriteMemory } from '@manga/shared';
import type { SeriesRole } from '@manga/shared';
import type { ApiClient, AppTranslator, CharacterItem, GlossaryItem } from '@manga/client-core';
import { h } from './files/dom.js';
import { describeError } from './logic.js';
import { loadSeriesChoice, normalizeChapter, saveSeriesChoice } from './series-choice.js';
import type { SeriesChoice } from './series-choice.js';

export type SeriesClient = Pick<ApiClient, 'listSeries' | 'createSeries' | 'listGlossaryEntries' | 'addGlossaryEntry' | 'deleteGlossaryEntry' | 'listCharacters'>;

export interface SeriesPanelDeps {
  tr: AppTranslator;
  client: () => SeriesClient;
  /** Stockage durable (localStorage) du choix par nom de fichier ; sans lui, le choix vaut pour la session. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined;
  /** Nom du fichier ouvert (ou de l'image choisie) : clé de mémorisation. Vide tant qu'aucun fichier n'est choisi. */
  fileName: string;
  /** Langue cible dont on lit et écrit les traductions du glossaire. */
  memoryLang: () => string;
  onUnauthorized: (message: string) => void;
  /** Préfixe des `id` de champs (plusieurs écrans ne coexistent pas, mais les ids restent uniques). */
  idPrefix: string;
}

export interface SeriesPanel {
  element: HTMLElement;
  /** Série et chapitre à joindre aux requêtes de traduction. */
  current(): SeriesChoice;
  /** Nouveau nom de fichier : reprend le choix mémorisé pour lui, sinon garde la sélection en cours. */
  setFile(fileName: string): void;
  destroy(): void;
}

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/**
 * Sélecteur « Série » (liste des séries du compte, création par nom), numéro de chapitre facultatif et panneau
 * « Mémoire » (glossaire et personnages de la série ; ajout et suppression de termes si le rôle le permet).
 * Aucune mémoire de série n'est modifiée sans geste explicite de l'utilisateur.
 */
export function mountSeriesPanel(deps: SeriesPanelDeps): SeriesPanel {
  const { tr } = deps;
  const storage = deps.storage ?? memoryStorage();
  let fileName = deps.fileName;
  let choice: SeriesChoice = loadSeriesChoice(storage, fileName);
  let series: Array<{ id: string; name: string; role: SeriesRole }> = [];
  let listState: 'loading' | 'ready' | 'failed' = 'loading';
  let destroyed = false;
  let memorySeq = 0;

  const p = deps.idPrefix;
  const note = h('p', { class: 'meta', 'aria-live': 'polite' }, tr.t('series.loading'));
  const select = h('select', { id: `${p}-series`, name: `${p}-series`, disabled: true });
  const newName = h('input', { id: `${p}-series-new`, name: `${p}-series-new`, type: 'text', maxlength: '120', autocomplete: 'off' });
  const createBtn = h('button', { type: 'button', class: 'secondary' }, tr.t('series.create'));
  const chapter = h('input', { id: `${p}-chapter`, name: `${p}-chapter`, type: 'text', inputmode: 'decimal', maxlength: '64', autocomplete: 'off' });
  chapter.value = choice.chapter ?? '';

  const save = (): void => {
    if (fileName) saveSeriesChoice(storage, fileName, choice);
  };
  const fail = (e: unknown, into: HTMLElement): void => {
    const d = describeError(e, tr);
    if (d.unauthorized) return deps.onUnauthorized(d.message);
    into.textContent = d.message;
  };

  const renderOptions = (): void => {
    const options = [h('option', { value: '' }, tr.t('series.none')), ...series.map((s) => h('option', { value: s.id }, s.name))];
    // Liste indisponible : on garde la série mémorisée visible (identifiant abrégé) plutôt que de l'oublier en silence.
    if (choice.seriesId && !series.some((s) => s.id === choice.seriesId) && listState === 'failed') {
      options.push(h('option', { value: choice.seriesId }, `· ${choice.seriesId.slice(0, 8)}`));
    }
    select.replaceChildren(...options);
    select.value = choice.seriesId ?? '';
    if (select.value !== (choice.seriesId ?? '')) select.value = '';
    select.disabled = listState === 'loading';
  };

  const roleOfCurrent = (): SeriesRole | undefined => series.find((s) => s.id === choice.seriesId)?.role;

  // --- Panneau « Mémoire » ---------------------------------------------------------------------
  const memoryBody = h('div', { class: 'memory-body' });
  const memoryNote = h('p', { class: 'meta', 'aria-live': 'polite' });
  const memoryDetails = h('details', { class: 'series-memory' }, h('summary', {}, tr.t('series.memory')), memoryBody, memoryNote);

  const renderMemory = (glossary: GlossaryItem[], characters: CharacterItem[]): void => {
    const lang = deps.memoryLang();
    const canWrite = canWriteMemory(roleOfCurrent() ?? 'proofreader');
    const terms = glossary.flatMap((g) => (g.translations[lang] ? [{ id: g.id, source: g.sourceTerm, target: g.translations[lang] }] : []));
    const glossaryList = terms.length
      ? h(
          'ul',
          { class: 'memory-list', 'data-testid': 'glossary-list' },
          ...terms.map((t) => {
            const del = h('button', { type: 'button', class: 'secondary', 'aria-label': tr.t('series.term.delete', { term: t.source }) }, '×');
            del.addEventListener('click', () => void removeTerm(t.id, t.source));
            return h('li', {}, h('span', {}, `${t.source} → ${t.target}`), ...(canWrite ? [del] : []));
          }),
        )
      : h('p', { class: 'meta' }, tr.t('series.glossary.empty', { lang }));
    const characterList = characters.length
      ? h(
          'ul',
          { class: 'memory-list', 'data-testid': 'character-list' },
          ...characters.map((c) => {
            const name = c.names?.[lang];
            return h('li', {}, h('span', {}, name ? `${c.sourceName} → ${name}` : c.sourceName));
          }),
        )
      : h('p', { class: 'meta' }, tr.t('series.characters.empty'));
    const parts: Node[] = [h('h3', {}, tr.t('series.glossary')), glossaryList];
    if (canWrite) {
      const source = h('input', { id: `${p}-term-source`, type: 'text', maxlength: '200', autocomplete: 'off' });
      const target = h('input', { id: `${p}-term-target`, type: 'text', maxlength: '200', autocomplete: 'off' });
      const add = h('button', { type: 'button', class: 'secondary' }, tr.t('series.term.add'));
      add.addEventListener('click', () => void addTerm(source.value.trim(), target.value.trim(), lang));
      parts.push(
        h('div', { class: 'field' }, h('label', { for: `${p}-term-source` }, tr.t('series.term.source')), source),
        h('div', { class: 'field' }, h('label', { for: `${p}-term-target` }, tr.t('series.term.target', { lang })), target),
        add,
      );
    } else {
      parts.push(h('p', { class: 'meta' }, tr.t('series.readonly')));
    }
    parts.push(h('h3', {}, tr.t('series.characters')), characterList, h('p', { class: 'meta' }, tr.t('series.charactersHint')));
    memoryBody.replaceChildren(...parts);
  };

  async function loadMemory(): Promise<void> {
    const seriesId = choice.seriesId;
    const seq = ++memorySeq;
    if (!seriesId) {
      memoryBody.replaceChildren(h('p', { class: 'meta' }, tr.t('series.memory.pick')));
      memoryNote.textContent = '';
      return;
    }
    memoryNote.textContent = tr.t('series.memory.loading');
    try {
      const client = deps.client();
      const [glossary, characters] = await Promise.all([client.listGlossaryEntries(seriesId), client.listCharacters(seriesId)]);
      if (destroyed || seq !== memorySeq) return;
      memoryNote.textContent = '';
      renderMemory(glossary, characters);
    } catch (e) {
      if (destroyed || seq !== memorySeq) return;
      memoryBody.replaceChildren();
      memoryNote.textContent = '';
      fail(e, memoryNote);
    }
  }

  async function addTerm(term: string, translation: string, lang: string): Promise<void> {
    const seriesId = choice.seriesId;
    if (!seriesId) return;
    if (!term || !translation) {
      memoryNote.textContent = tr.t('series.term.missing');
      return;
    }
    try {
      await deps.client().addGlossaryEntry(seriesId, term, { [lang]: translation });
      await loadMemory();
      if (!destroyed) memoryNote.textContent = tr.t('series.term.added', { term });
    } catch (e) {
      fail(e, memoryNote);
    }
  }

  async function removeTerm(itemId: string, term: string): Promise<void> {
    const seriesId = choice.seriesId;
    if (!seriesId) return;
    try {
      await deps.client().deleteGlossaryEntry(seriesId, itemId);
      await loadMemory();
      if (!destroyed) memoryNote.textContent = tr.t('series.term.deleted', { term });
    } catch (e) {
      fail(e, memoryNote);
    }
  }

  memoryDetails.addEventListener('toggle', () => {
    if (memoryDetails.open) void loadMemory();
  });
  memoryBody.append(h('p', { class: 'meta' }, tr.t('series.memory.pick')));

  // --- Sélection, création, chapitre -----------------------------------------------------------
  const selectSeries = (seriesId: string | undefined): void => {
    choice = { ...choice, seriesId };
    save();
    renderOptions();
    if (memoryDetails.open) void loadMemory();
    else if (!seriesId) memoryBody.replaceChildren(h('p', { class: 'meta' }, tr.t('series.memory.pick')));
  };

  select.addEventListener('change', () => selectSeries(select.value || undefined));

  chapter.addEventListener('change', () => {
    choice = { ...choice, chapter: normalizeChapter(chapter.value) };
    chapter.value = choice.chapter ?? '';
    save();
  });

  createBtn.addEventListener('click', () => {
    const name = newName.value.trim();
    if (!name) {
      note.textContent = tr.t('series.nameMissing');
      return;
    }
    createBtn.disabled = true;
    void (async () => {
      try {
        const created = await deps.client().createSeries(name);
        if (destroyed) return;
        series = [...series, { id: created.id, name: created.name, role: 'owner' }];
        newName.value = '';
        note.textContent = tr.t('series.created', { name: created.name });
        selectSeries(created.id);
      } catch (e) {
        fail(e, note);
      } finally {
        createBtn.disabled = false;
      }
    })();
  });

  void (async () => {
    try {
      const list = await deps.client().listSeries();
      if (destroyed) return;
      series = list;
      listState = 'ready';
      note.textContent = '';
      // Série mémorisée qui n'existe plus (supprimée, partage retiré) : on l'oublie.
      if (choice.seriesId && !series.some((s) => s.id === choice.seriesId)) {
        choice = { ...choice, seriesId: undefined };
        save();
      }
    } catch (e) {
      if (destroyed) return;
      listState = 'failed';
      note.textContent = '';
      fail(e, note);
    }
    if (!destroyed) renderOptions();
  })();
  renderOptions();

  const element = h(
    'section',
    { class: 'series-panel' },
    h('div', { class: 'field' }, h('label', { for: `${p}-series` }, tr.t('series.label')), select),
    h(
      'div',
      { class: 'field' },
      h('label', { for: `${p}-series-new` }, tr.t('series.new')),
      h('div', { class: 'inline' }, newName, createBtn),
    ),
    h('div', { class: 'field' }, h('label', { for: `${p}-chapter` }, tr.t('series.chapter')), chapter),
    note,
    memoryDetails,
  );

  return {
    element,
    current: () => ({ ...choice }),
    setFile(name) {
      if (name === fileName) return;
      fileName = name;
      const stored = loadSeriesChoice(storage, name);
      if (stored.seriesId || stored.chapter) {
        choice = stored;
        chapter.value = choice.chapter ?? '';
      } else {
        save(); // première ouverture de ce fichier : il reprend la sélection en cours
      }
      if (listState === 'ready' && choice.seriesId && !series.some((s) => s.id === choice.seriesId)) {
        choice = { ...choice, seriesId: undefined };
        save();
      }
      renderOptions();
      if (memoryDetails.open) void loadMemory();
    },
    destroy() {
      destroyed = true;
    },
  };
}
