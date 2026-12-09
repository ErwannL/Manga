# Cache local des traductions (extension)

Carte 298. Le cache vit **uniquement dans le navigateur** (IndexedDB de l'extension).

- **Clé** : SHA-256 de l'image d'origine + langue cible + compte + série (+ version de la mémoire de série, sens de lecture explicite).
- **Contenu** : le résultat (bulles traduites, avertissements). **Aucune image** n'est stockée.
- **Effet** : revoir une image déjà traduite affiche l'overlay immédiatement, **sans appel de traduction** et donc sans consommer de quota.
- **Plafonds** : 500 entrées et 50 Mo, éviction LRU (les moins récemment utilisées partent d'abord).
- **Confidentialité** : le cache n'est jamais envoyé au serveur ni à un tiers. Il est effaçable à tout moment depuis la popup
  (« Vider le cache », avec le compteur « Pages en cache : N ») et est vidé à la déconnexion.
- Aucun contenu de cache n'est utilisé pour entraîner un modèle.
