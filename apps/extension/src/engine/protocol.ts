/**
 * Message de la page vers le cadre du moteur, avec un port. `hello` : le cadre y répond quand un worker est prêt ; `page` : le port est
 * remis à un worker, qui parle ensuite directement avec la page.
 */
export interface EngineMessage {
  /** Jeton tiré au hasard par le script de contenu, passé dans l'adresse du cadre : le site ne le connaît pas. */
  token: string;
  type: 'hello' | 'page';
}
