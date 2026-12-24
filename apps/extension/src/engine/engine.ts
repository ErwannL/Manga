import type { EngineMessage } from './protocol.js';

// Cadre invisible de l'extension, posé dans la page à traduire. Un script de contenu ne peut pas créer de worker (il a l'origine du site) ;
// ce cadre, si : il tourne dans le processus de l'extension. Il ne fait que distribuer les pages à analyser entre ses workers.

/** Un cœur reste libre pour le navigateur ; au-delà de quatre pages à la fois, le lecteur ne voit plus la différence. */
const MAX_WORKERS = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));

const token = location.hash.slice(1);
const workers: Array<{ worker: Worker; up: Promise<void> }> = [];
let next = 0;

/** Worker suivant, à tour de rôle ; créé à la première page qui lui revient. */
function takeWorker(): { worker: Worker; up: Promise<void> } {
  const slot = next++ % MAX_WORKERS;
  return (workers[slot] ??= startWorker());
}

function startWorker(): { worker: Worker; up: Promise<void> } {
  const worker = new Worker('engine-worker.js');
  // Premier message du worker : son code est chargé.
  const up = new Promise<void>((resolve) => worker.addEventListener('message', () => resolve(), { once: true }));
  return { worker, up };
}

window.addEventListener('message', (event: MessageEvent<Partial<EngineMessage> | undefined>) => {
  const port = event.ports[0];
  if (!port || token === '' || event.data?.token !== token) return;
  if (event.data.type === 'hello') {
    workers[0] ??= startWorker();
    void workers[0].up.then(() => port.postMessage('ready'));
  } else if (event.data.type === 'page') takeWorker().worker.postMessage(null, [port]);
});
