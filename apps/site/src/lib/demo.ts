/* Démo de traduction de la page d'accueil : une réplique inventée pour le projet (aucune œuvre existante). */
export interface DemoBubble {
  lang: 'ja' | 'fr' | 'en';
  text: string;
}

export const DEMO_BUBBLES: readonly DemoBubble[] = [
  { lang: 'ja', text: '「仲間となら、どんな壁も越えられる。」' },
  { lang: 'fr', text: '« Avec mes amis, aucun mur ne m’arrête. »' },
  { lang: 'en', text: '“With my friends, no wall can stop me.”' },
];
