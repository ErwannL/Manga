import { PlanQueue, servePlans } from '@manga/client-core/plan-protocol';

// Analyse des bulles (effacement du texte d'origine), hors de la page. Chaque message apporte le port d'une page.
const queue = new PlanQueue();
self.addEventListener('message', (event) => {
  const port = event.ports[0];
  if (port) servePlans(port, queue);
});
(self as unknown as { postMessage(message: string): void }).postMessage('up');
