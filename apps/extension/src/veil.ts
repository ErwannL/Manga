import type { AppTranslator } from '@manga/client-core';
import { FONT_STACKS } from '@manga/client-core';
import { ensureFonts } from './fonts.js';
import { createLogo } from './logo.js';

/**
 * Bandeau de lecture : pendant que le chapitre est traduit, la page est floutée (rien à voir avant l'heure) derrière une
 * bande de papier, comme le bandeau (« obi ») qui entoure un manga neuf. À la fin, la bande s'enlève et la lecture
 * commence. Shadow DOM : la page n'est jamais modifiée.
 */

export const VEIL_HOST_ATTR = 'data-manga-veil';
/** Posé pendant la lecture d'une image à l'écran : la page doit rester « touchable » pour repérer les barres du site. */
export const VEIL_THROUGH_ATTR = 'data-through';

// Contrastes : encre #16140f sur papier #f4efe6 (~15:1), #5a5346 sur papier (~6,3:1), papier sur vermillon foncé #a92c16 (~5,7:1).
const STYLE = `
:host { all: initial; }
:host([${VEIL_THROUGH_ATTR}]) * { pointer-events: none !important; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.veil { position: absolute; inset: 0; pointer-events: auto; outline: none; color: #16140f; font: 500 15px/1.45 system-ui, 'Segoe UI', sans-serif; }
.scrim {
  position: absolute; inset: 0; background: rgb(20 18 14 / 72%);
  -webkit-backdrop-filter: blur(28px) saturate(0.8); backdrop-filter: blur(28px) saturate(0.8);
  animation: scrim-in 0.18s ease-out both; transition: opacity 0.75s ease 0.12s;
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .scrim { background: #14120e; } }
.obi {
  position: absolute; left: -2%; right: -2%; top: 50%; padding: 30px 5%; background: #f4efe6;
  border-top: 8px solid #c8361d; border-bottom: 8px solid #c8361d;
  box-shadow: inset 0 3px 0 #f4efe6, inset 0 5px 0 #c8361d, inset 0 -3px 0 #f4efe6, inset 0 -5px 0 #c8361d, 0 18px 60px rgb(0 0 0 / 45%);
  transform: translateY(-50%); animation: obi-in 0.5s cubic-bezier(0.2, 0.9, 0.25, 1) both;
  transition: transform 0.7s cubic-bezier(0.65, 0, 0.3, 1);
}
.inner { max-width: 860px; margin: 0 auto; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 28px; align-items: center; }
.logo { width: 96px; height: 96px; }
.logo svg { display: block; width: 100%; height: 100%; }
.logo-bubble { transform-box: fill-box; transform-origin: 50% 50%; animation: shine 2.4s ease-in-out infinite; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; }
.title, .percent { font-family: var(--display); font-weight: 400; font-size: 36px; line-height: 1.1; letter-spacing: 0.02em; margin: 0; }
.percent { color: #a92c16; font-variant-numeric: tabular-nums; white-space: nowrap; }
.track { position: relative; height: 14px; margin: 12px 0 10px; border: 2px solid #16140f; border-radius: 8px; overflow: hidden; background: #fbf8f2; }
.fill { position: absolute; inset: 0; background: #c8361d; transform: scaleX(0); transform-origin: 0 50%; transition: transform 0.6s ease-out; }
/* Lignes de vitesse qui glissent sur la barre : la page n'est pas figée, même quand une image prend son temps. */
.track::after {
  content: ''; position: absolute; inset: 0 -40px 0 0; opacity: 0.22; animation: speed 1s linear infinite;
  background: repeating-linear-gradient(115deg, #fbf8f2 0 6px, transparent 6px 20px);
}
.foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.texts { flex: 1 1 260px; min-width: 0; }
.detail, .note { margin: 0; }
.detail { font-weight: 650; font-variant-numeric: tabular-nums; }
.note { color: #5a5346; }
.note:empty { display: none; }
button {
  font: 650 14px/1 system-ui, 'Segoe UI', sans-serif; color: #16140f; background: transparent; border: 2px solid #16140f;
  border-radius: 999px; padding: 11px 18px; cursor: pointer; white-space: nowrap; transition: background-color 0.15s, color 0.15s;
}
button:hover, .urgent button { color: #fbf8f2; background: #16140f; }
.urgent button:hover { background: #a92c16; border-color: #a92c16; }
button:focus-visible { outline: 3px solid #c8361d; outline-offset: 3px; }
.jp { display: grid; font: 700 26px/1.2 'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif CJK JP', serif; color: #a92c16; }

/* Fin : « Bonne lecture ! », puis la bande s'enlève. */
.done .inner { grid-template-columns: auto auto; justify-content: center; }
.done .jp, .done .track, .done .percent, .done button { display: none; }
.done .title { font-size: 64px; color: #a92c16; animation: pop 0.5s cubic-bezier(0.2, 1.6, 0.4, 1) both; }
.done .detail:empty { display: none; }
.done .logo { animation: pop 0.45s cubic-bezier(0.2, 1.6, 0.4, 1) both; }
.done .logo-bubble { animation: burst 0.7s ease-out both; }
.leave { pointer-events: none; }
.leave .scrim { opacity: 0; }
.leave .obi { transform: translate(-108%, -50%) rotate(-1.5deg); }

@keyframes scrim-in { from { opacity: 0; } }
@keyframes obi-in { from { transform: translate(108%, -50%); } }
@keyframes shine { 50% { transform: scale(1.06) rotate(3deg); } }
@keyframes speed { to { transform: translateX(22px); } }
@keyframes pop { from { transform: scale(0.6); opacity: 0; } }
@keyframes burst { 40% { transform: scale(1.16) rotate(-6deg); } }

@media (max-width: 640px) {
  .obi { padding: 22px 6%; }
  .inner { grid-template-columns: auto minmax(0, 1fr); gap: 16px; }
  .logo { width: 56px; height: 56px; }
  .jp { display: none; }
  .title, .percent { font-size: 26px; }
  .done .title { font-size: 40px; }
}
@media (prefers-reduced-motion: reduce) {
  /* Ni glissement, ni page qui défile derrière le flou : fond plein et simples fondus. */
  .scrim { background: #14120e; -webkit-backdrop-filter: none; backdrop-filter: none; }
  .obi, .logo, .logo-bubble, .title, .track::after { animation: none !important; }
  .obi { transition: opacity 0.4s ease; }
  .leave .obi { transform: translateY(-50%); opacity: 0; }
}
@media (forced-colors: active) { .fill { background: Highlight; } button { border-color: ButtonText; } }
`;

export interface VeilStatus {
  /** Avancement (0..1) ; la barre ne recule jamais. */
  ratio: number;
  /** Ligne principale (« 12 images sur 40 »). */
  detail: string;
  /** Ligne secondaire (temps restant, conseil). */
  note: string;
  /** Attente anormale : le bouton pour commencer à lire est mis en avant. */
  urgent: boolean;
}

export interface Veil {
  update(status: VeilStatus): void;
  /** « Bonne lecture ! », puis la bande s'enlève. */
  finish(note: string): Promise<void>;
  /** Arrêt avec une explication ; résolu quand le lecteur a fermé le bandeau. */
  halt(title: string, text: string, button: string): Promise<void>;
  /** Retire le bandeau tout de suite (petit glissement). */
  lift(): Promise<void>;
}

/** Durées (ms) : message de fin à l'écran, puis retrait de la bande (transitions CSS ci-dessus). */
const ENJOY_MS = 1500;
const LEAVE_MS = 900;
/** Touches laissées au navigateur (recharger, changer d'onglet…) ; les autres feraient défiler la page ou réagir le site. */
const isBrowserShortcut = (e: KeyboardEvent): boolean => e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createVeil(tr: AppTranslator, onSkip: () => void): Veil {
  document.querySelectorAll(`[${VEIL_HOST_ATTR}]`).forEach((n) => n.remove());
  const host = document.createElement('div');
  host.setAttribute(VEIL_HOST_ATTR, '');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: Node[]): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = className;
    node.append(...children);
    return node;
  };
  const title = el('p', 'title');
  title.id = 'title';
  title.textContent = tr.t('read.title');
  const percent = el('p', 'percent');
  percent.setAttribute('aria-hidden', 'true');
  const fill = el('div', 'fill');
  const track = el('div', 'track', fill);
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-labelledby', 'title');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  const detail = el('p', 'detail');
  const note = el('p', 'note');
  // Seule la ligne secondaire est annoncée : le décompte d'images changerait trop souvent pour un lecteur d'écran.
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  const button = el('button', '');
  button.type = 'button';
  button.textContent = tr.t('read.skip');
  const jp = el('span', 'jp');
  jp.lang = 'ja';
  // Un caractère par ligne : écriture verticale sans dépendre des métriques verticales de la police installée.
  jp.append(...['翻', '訳', '中'].map((c) => Object.assign(document.createElement('span'), { textContent: c })));
  jp.setAttribute('aria-hidden', 'true');
  const inner = el(
    'div',
    'inner',
    el('div', 'logo', createLogo()),
    el('div', 'body', el('div', 'head', title, percent), track, el('div', 'foot', el('div', 'texts', detail, note), button)),
    jp,
  );
  const veil = el('div', 'veil', el('div', 'scrim'), el('div', 'obi', inner));
  veil.style.setProperty('--display', FONT_STACKS.display);
  veil.tabIndex = -1;
  veil.setAttribute('role', 'dialog');
  veil.setAttribute('aria-modal', 'true');
  veil.setAttribute('aria-labelledby', 'title');
  root.append(style, veil);

  const focused = document.activeElement;
  let action = onSkip;
  let ratio = 0;
  let gone = false;

  // Rien ne passe à la page : ni molette, ni clic, ni touches (certains lecteurs changent de chapitre avec les flèches).
  const blockScroll = (e: Event): void => e.preventDefault();
  const onKey = (e: KeyboardEvent): void => {
    if (isBrowserShortcut(e)) return;
    e.stopImmediatePropagation();
    const onButton = root.activeElement === button;
    if (onButton && (e.key === 'Enter' || e.key === ' ')) return; // clic du bouton par le navigateur
    e.preventDefault();
    if (e.type !== 'keydown' || e.repeat) return;
    if (e.key === 'Escape') action();
    else if (e.key === 'Tab') (onButton ? veil : button).focus();
  };
  const KEYS = ['keydown', 'keypress', 'keyup'] as const;
  const SCROLLS = ['wheel', 'touchmove'] as const;
  const POINTERS = ['click', 'auxclick', 'dblclick', 'contextmenu', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend'] as const;
  for (const type of KEYS) window.addEventListener(type, onKey, { capture: true });
  for (const type of SCROLLS) window.addEventListener(type, blockScroll, { capture: true, passive: false });
  for (const type of POINTERS) host.addEventListener(type, (e) => e.stopPropagation());
  button.addEventListener('click', () => action());

  const release = (): void => {
    for (const type of KEYS) window.removeEventListener(type, onKey, { capture: true });
    for (const type of SCROLLS) window.removeEventListener(type, blockScroll, { capture: true });
  };
  const lift = async (): Promise<void> => {
    if (gone) return;
    gone = true;
    release();
    veil.classList.add('leave');
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    // Minuterie plutôt que `transitionend` : une transition coupée (onglet caché, mouvement réduit) ne bloque personne.
    await sleep(LEAVE_MS);
    host.remove();
  };
  const setRatio = (next: number): void => {
    ratio = Math.min(1, Math.max(ratio, next));
    const shown = Math.floor(ratio * 100);
    fill.style.transform = `scaleX(${ratio})`;
    percent.textContent = `${shown} %`;
    track.setAttribute('aria-valuenow', String(shown));
  };

  setRatio(0);
  document.documentElement.append(host);
  veil.focus({ preventScroll: true });
  void ensureFonts();

  return {
    update(status) {
      if (gone) return;
      setRatio(status.ratio);
      detail.textContent = status.detail;
      if (note.textContent !== status.note) note.textContent = status.note;
      veil.classList.toggle('urgent', status.urgent);
    },
    async finish(text) {
      if (gone) return;
      action = () => void lift();
      setRatio(1);
      await sleep(450); // la barre finit de se remplir
      veil.classList.remove('urgent');
      veil.classList.add('done');
      title.textContent = tr.t('read.enjoy');
      detail.textContent = '';
      note.textContent = text;
      await sleep(text ? ENJOY_MS + 1200 : ENJOY_MS);
      await lift();
    },
    halt(heading, text, label) {
      return new Promise((resolve) => {
        action = () => void lift().then(resolve);
        title.textContent = heading;
        percent.textContent = '';
        track.hidden = true;
        jp.hidden = true;
        detail.textContent = '';
        note.textContent = text;
        button.textContent = label;
        veil.classList.add('urgent');
        button.focus({ preventScroll: true });
      });
    },
    lift,
  };
}
