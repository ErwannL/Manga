import { bubbleSchema } from '@manga/shared';
import { z } from 'zod';
import { base64ToBlob } from '../image-capture.js';
import type { FetchImageReply } from '../messages.js';
import { ensureFonts } from '../fonts.js';
import { PageRenderer } from './canvas-surface.js';
import { overflowingIds } from './page-render.js';
import { getSettings } from '../settings.js';
import { isRtlLang } from '@manga/client-core';
import { initWorkflow } from './workflow.js';
import { clearEdits, loadEdits, saveEdits } from './storage.js';
import { boxToPx, docFromApi, History, mergeSaved, normalizeFontSize, setBoxPx, updateBubble } from './state.js';
import type { EditBubble, EditDoc } from './state.js';
import { markUntranslated } from './untranslated.js';

const sessionSchema = z.object({ imageUrl: z.string(), bubbles: z.array(bubbleSchema) });

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`élément #${id} manquant`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>('preview');
const selection = $('selection');
const list = $<HTMLOListElement>('bubble-list');
const statusEl = $('status');
const undoBtn = $<HTMLButtonElement>('undo');
const redoBtn = $<HTMLButtonElement>('redo');
const resetBtn = $<HTMLButtonElement>('reset');
const exportBtn = $<HTMLButtonElement>('export');

function setStatus(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', error);
}

/** Télécharge l'image : data: directement, http(s) via le service worker (évite un canvas « tainted »). */
async function fetchImageBlob(url: string): Promise<Blob> {
  if (url.startsWith('data:')) return (await fetch(url)).blob();
  const reply = (await chrome.runtime.sendMessage({ type: 'fetch-image', url })) as FetchImageReply | undefined;
  if (!reply?.ok) throw new Error(reply?.message ?? "Téléchargement de l'image impossible");
  return base64ToBlob(reply.data, reply.mimeType);
}

function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image illisible"));
    img.src = objectUrl;
  });
}

function fileName(imageUrl: string): string {
  try {
    const last = new URL(imageUrl).pathname.split('/').filter(Boolean).pop() ?? '';
    const base = last.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_');
    return `${base || 'page'}-localise.png`;
  } catch {
    return 'page-localise.png';
  }
}

interface Controls {
  fieldset: HTMLFieldSetElement;
  warning: HTMLElement;
  text: HTMLTextAreaElement;
  x: HTMLInputElement;
  y: HTMLInputElement;
  width: HTMLInputElement;
  height: HTMLInputElement;
  font: HTMLInputElement;
}

async function main(): Promise<void> {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return setStatus("Aucune page à éditer : lancez l'éditeur depuis l'overlay de traduction.", true);
  const stored = (await chrome.storage.session.get(`editor:${id}`))[`editor:${id}`] as unknown;
  const session = sessionSchema.safeParse(stored);
  if (!session.success) return setStatus('Session expirée : relancez le mode éditeur depuis la page.', true);
  const { imageUrl } = session.data;

  setStatus("Chargement de l'image…");
  let image: HTMLImageElement;
  try {
    image = await decodeImage(await fetchImageBlob(imageUrl));
  } catch (e) {
    return setStatus(e instanceof Error ? e.message : "Chargement de l'image impossible", true);
  }
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  canvas.width = size.width;
  canvas.height = size.height;

  const original = docFromApi(session.data.bubbles);
  const saved = await loadEdits(imageUrl);
  // Les corrections locales ne valent que si elles décrivent le même nombre de bulles.
  const initial = saved && saved.bubbles.length === original.bubbles.length ? mergeSaved(saved, original) : original;
  await ensureFonts(); // polices BD embarquées : mesures et dessin identiques à l'overlay
  const { targetLang } = await getSettings();
  const renderer = new PageRenderer(canvas, image, targetLang);
  const history = new History<EditDoc>(initial);
  const controls = new Map<string, Controls>();
  let selected: string | undefined;

  const drawSelection = (): void => {
    const b = history.present.bubbles.find((x) => x.id === selected);
    selection.hidden = !b;
    if (!b) return;
    selection.style.left = `${b.bbox.x * 100}%`;
    selection.style.top = `${b.bbox.y * 100}%`;
    selection.style.width = `${b.bbox.w * 100}%`;
    selection.style.height = `${b.bbox.h * 100}%`;
  };

  /** Rend la page et signale les bulles dont le texte ne tient pas (indicateur visuel + aria). */
  const render = (): void => {
    const doc = history.present;
    const overflow = overflowingIds(doc, renderer.render(doc));
    for (const b of doc.bubbles) {
      const c = controls.get(b.id);
      if (!c) continue;
      const tooLong = overflow.has(b.id);
      c.fieldset.classList.toggle('overflow', tooLong);
      if (tooLong) c.text.setAttribute('aria-invalid', 'true');
      else c.text.removeAttribute('aria-invalid');
      c.warning.textContent = tooLong
        ? b.fontSize
          ? 'Texte trop long pour cette taille de police : réduisez le texte, la police ou agrandissez la bulle.'
          : 'Texte trop long : il ne tient pas dans la bulle, même à la taille minimale. Raccourcissez-le ou agrandissez la bulle.'
        : '';
    }
    canvas.dataset['overflow'] = String(overflow.size);
  };

  let raf = 0;
  let saveTimer = 0;
  const redraw = (): void => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render();
      drawSelection();
    });
  };
  const persist = (): void => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void saveEdits(imageUrl, history.present), 250);
  };
  const syncButtons = (): void => {
    undoBtn.disabled = !history.canUndo;
    redoBtn.disabled = !history.canRedo;
  };
  const syncFields = (): void => {
    for (const b of history.present.bubbles) {
      const c = controls.get(b.id);
      if (!c) continue;
      const px = boxToPx(b.bbox, size);
      c.text.value = b.text;
      c.x.value = String(px.x);
      c.y.value = String(px.y);
      c.width.value = String(px.width);
      c.height.value = String(px.height);
      c.font.value = String(b.fontSize ?? 0);
    }
  };
  const commit = (next: EditDoc, key: string): void => {
    history.commit(next, key);
    syncButtons();
    redraw();
    persist();
  };
  const jump = (done: boolean, message: string): void => {
    if (!done) return;
    syncFields();
    syncButtons();
    redraw();
    persist();
    setStatus(message);
  };

  const makeField = (
    parent: HTMLElement,
    labelText: string,
    input: HTMLInputElement | HTMLTextAreaElement,
    inputId: string,
  ): void => {
    const label = document.createElement('label');
    label.htmlFor = inputId;
    label.textContent = labelText;
    input.id = inputId;
    parent.append(label, input);
  };
  const numberInput = (min: number, max: number): HTMLInputElement => {
    const el = document.createElement('input');
    el.type = 'number';
    el.min = String(min);
    el.max = String(max);
    el.step = '1';
    return el;
  };

  history.present.bubbles.forEach((b: EditBubble, i: number) => {
    const li = document.createElement('li');
    const fieldset = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = `Bulle ${i + 1}`;
    const source = document.createElement('p');
    source.className = 'source';
    source.textContent = `Texte d'origine : ${b.sourceText || '(vide)'}`;
    const text = document.createElement('textarea');
    text.lang = targetLang;
    if (isRtlLang(targetLang)) text.dir = 'rtl';
    const grid = document.createElement('div');
    grid.className = 'grid';
    const x = numberInput(0, size.width);
    const y = numberInput(0, size.height);
    const width = numberInput(1, size.width);
    const height = numberInput(1, size.height);
    const font = numberInput(0, 200);
    fieldset.append(legend, source);
    if (b.untranslated) markUntranslated(document, fieldset, i);
    makeField(fieldset, 'Texte traduit', text, `t-${b.id}`);
    // Région live permanente (vide tant que le texte tient) : le lecteur d'écran annonce l'alerte à son apparition.
    const warning = document.createElement('p');
    warning.className = 'warn';
    warning.id = `warn-${b.id}`;
    warning.setAttribute('role', 'status');
    text.setAttribute('aria-describedby', warning.id);
    fieldset.append(warning, grid);
    makeField(grid, 'X (px)', x, `x-${b.id}`);
    makeField(grid, 'Y (px)', y, `y-${b.id}`);
    makeField(grid, 'Largeur (px)', width, `w-${b.id}`);
    makeField(grid, 'Hauteur (px)', height, `h-${b.id}`);
    makeField(grid, 'Police (px, 0 = auto)', font, `f-${b.id}`);
    li.append(fieldset);
    list.append(li);
    controls.set(b.id, { fieldset, warning, text, x, y, width, height, font });

    const select = (): void => {
      selected = b.id;
      for (const [cid, c] of controls) c.fieldset.classList.toggle('current', cid === selected);
      drawSelection();
    };
    fieldset.addEventListener('focusin', select);
    fieldset.addEventListener('change', () => history.seal());

    text.addEventListener('input', () => commit(updateBubble(history.present, b.id, { text: text.value }), `${b.id}:text`));
    font.addEventListener('input', () => {
      if (font.value === '') return;
      commit(updateBubble(history.present, b.id, { fontSize: normalizeFontSize(Number(font.value)) }), `${b.id}:font`);
    });
    const box = (field: 'x' | 'y' | 'width' | 'height', el: HTMLInputElement) =>
      el.addEventListener('input', () => {
        if (el.value === '' || !Number.isFinite(Number(el.value))) return;
        commit(setBoxPx(history.present, b.id, { [field]: Number(el.value) }, size), `${b.id}:${field}`);
      });
    box('x', x);
    box('y', y);
    box('width', width);
    box('height', height);
    // Après une saisie hors limites, on réaffiche la valeur bornée.
    fieldset.addEventListener('focusout', () => syncFields());
  });

  undoBtn.addEventListener('click', () => jump(history.undo(), 'Modification annulée'));
  redoBtn.addEventListener('click', () => jump(history.redo(), 'Modification rétablie'));
  resetBtn.addEventListener('click', () => {
    history.seal();
    history.commit(original, 'reset');
    history.seal();
    void clearEdits(imageUrl);
    syncFields();
    syncButtons();
    redraw();
    setStatus("Traduction d'origine rétablie (annulable)");
  });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault();
      jump(history.undo(), 'Modification annulée');
    } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
      e.preventDefault();
      jump(history.redo(), 'Modification rétablie');
    }
  });

  exportBtn.addEventListener('click', () => {
    exportBtn.disabled = true;
    // Rendu frais et synchrone, puis encodage PNG de la page entière à la taille de l'image d'origine.
    render();
    canvas.toBlob((blob) => {
      exportBtn.disabled = false;
      if (!blob) return setStatus("L'export PNG a échoué", true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(imageUrl);
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setStatus(`PNG exporté (${size.width} × ${size.height} px)`);
    }, 'image/png');
  });

  syncFields();
  syncButtons();
  render();
  exportBtn.disabled = false;
  const n = history.present.bubbles.length;
  setStatus(n === 0 ? 'Aucune bulle à éditer' : `${n} bulle${n > 1 ? 's' : ''} à éditer`);

  // Workflow traducteur → correcteur (facultatif : seulement si connecté et membre d'au moins une série).
  void initWorkflow({
    imageUrl,
    getBubbles: () => history.present.bubbles.map((b) => ({ sourceText: b.sourceText, translatedText: b.text })),
    applyTexts: (texts) => {
      if (texts.length !== history.present.bubbles.length) return false;
      history.seal();
      history.commit({ bubbles: history.present.bubbles.map((b, i) => ({ ...b, text: texts[i] ?? b.text })) }, 'server-text');
      history.seal();
      syncFields();
      syncButtons();
      redraw();
      persist();
      return true;
    },
  }).catch(() => undefined);
}

main().catch((e: unknown) => setStatus(e instanceof Error ? e.message : 'Erreur inattendue', true));
