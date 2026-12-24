import type { PlanLink } from '@manga/client-core';
import type { EngineMessage } from './engine/protocol.js';

export const ENGINE_HOST_ATTR = 'data-manga-engine';

/** Délai (ms) laissé au cadre pour répondre ; au-delà, l'analyse se fait dans la page. */
const READY_TIMEOUT_MS = 5000;
/** Attente (ms) sans page ouverte avant de retirer le cadre et ses workers. */
const IDLE_MS = 60_000;
/** Cadres créés au plus : un site qui retire sans cesse le cadre finit par s'en passer. */
const MAX_FRAMES = 3;

interface EngineFrame {
  host: HTMLElement;
  iframe: HTMLIFrameElement;
  token: string;
  /** Vrai si le moteur a répondu. */
  ready: Promise<boolean>;
  /** Le cadre a été rechargé : ses workers d'avant ne sont plus là. */
  reloaded: boolean;
  /** Pages ouvertes. */
  users: number;
  idleTimer: number;
}

let frame: EngineFrame | undefined;
let created = 0;
let broken = false;

const alive = (f: EngineFrame): boolean => f === frame && f.host.isConnected && !f.reloaded;

const post = (f: EngineFrame, type: EngineMessage['type'], port: MessagePort): void => {
  const message: EngineMessage = { token: f.token, type };
  // Origine imposée : si le site a remplacé le contenu du cadre, rien ne part.
  f.iframe.contentWindow?.postMessage(message, new URL(chrome.runtime.getURL('')).origin, [port]);
};

const drop = (f: EngineFrame): void => {
  window.clearTimeout(f.idleTimer);
  f.host.remove();
  if (frame === f) frame = undefined;
};

const watchIdle = (f: EngineFrame): void => {
  window.clearTimeout(f.idleTimer);
  if (f.users === 0) f.idleTimer = window.setTimeout(() => drop(f), IDLE_MS);
};

function createFrame(): EngineFrame {
  created++;
  const token = crypto.randomUUID();
  const host = document.createElement('div');
  host.setAttribute(ENGINE_HOST_ATTR, '');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'all: initial; position: fixed; left: 0; top: 0; width: 1px; height: 1px; overflow: hidden; visibility: hidden; pointer-events: none;';
  const iframe = document.createElement('iframe');
  iframe.tabIndex = -1;
  iframe.style.cssText = 'all: initial; width: 1px; height: 1px; border: 0;';
  iframe.src = `${chrome.runtime.getURL('engine.html')}#${token}`;
  host.attachShadow({ mode: 'closed' }).append(iframe);

  const f: EngineFrame = { host, iframe, token, ready: Promise.resolve(false), reloaded: false, users: 0, idleTimer: 0 };
  f.ready = new Promise((resolve) => {
    const settle = (ok: boolean): void => {
      window.clearTimeout(timer);
      window.clearInterval(watch);
      resolve(ok);
    };
    const timer = window.setTimeout(() => settle(false), READY_TIMEOUT_MS);
    // Cadre retiré par le site avant même d'avoir répondu : inutile d'attendre la fin du délai.
    const watch = window.setInterval(() => {
      if (!host.isConnected) settle(false);
    }, 200);
    let loaded = false;
    iframe.addEventListener('load', () => {
      if (loaded) {
        f.reloaded = true;
        return;
      }
      loaded = true;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        settle(true);
      };
      post(f, 'hello', port2);
    });
  });
  void f.ready.then((ok) => {
    if (ok) return;
    // Cadre refusé par le site ou par le navigateur : inutile d'attendre à chaque image.
    broken = true;
    drop(f);
  });
  document.documentElement.append(host);
  watchIdle(f);
  return f;
}

/** Cadre du moteur, créé au besoin ; `undefined` si ce n'est pas possible ici. */
function openFrame(): EngineFrame | undefined {
  if (frame && alive(frame)) return frame;
  if (frame) drop(frame);
  // En navigation privée, une page d'extension ne se charge pas dans un onglet.
  if (broken || created >= MAX_FRAMES || chrome.extension.inIncognitoContext) return undefined;
  try {
    return (frame = createFrame());
  } catch {
    broken = true;
    return undefined;
  }
}

/** Démarre le moteur à l'avance : il est prêt quand la traduction arrive. */
export function warmPlanEngine(): void {
  openFrame();
}

/** Canal vers un worker du moteur (voir `PlanEngine`). */
export async function planEngine(): Promise<PlanLink | undefined> {
  const f = openFrame();
  if (!f) return undefined;
  f.users++;
  window.clearTimeout(f.idleTimer);
  const release = (): void => {
    f.users--;
    watchIdle(f);
  };
  if (!(await f.ready) || !alive(f)) {
    release();
    return undefined;
  }
  const { port1, port2 } = new MessageChannel();
  post(f, 'page', port2);
  return { port: port1, alive: () => alive(f), release };
}
