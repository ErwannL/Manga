# Script vidéo de présentation (1 min 40 environ)

Vidéo de présentation de Lumiraw, montée à partir des captures déjà présentes dans le dépôt. Rien n'y est annoncé qui ne
fonctionne pas aujourd'hui ; les prix sont « à venir ». Voix off en français, ton posé, environ 150 mots à la minute
(total : environ 235 mots).

Sources visuelles : `docs/site-anime/` (site), `docs/overlay-rendering/` (rendu avant / après), `docs/workflow-redesign/`
(éditeur et relecture), `demo/` (la démo scriptée produit des captures nommées, voir `demo/DEMO.md`, sorties dans
`demo/output/screenshots/`, non versionnées). Les pages montrées sont des pages de test libres de droits créées par le projet,
jamais de vraies planches.

| # | Durée | Image | Voix off (FR) | Texte à l'écran |
|---|---|---|---|---|
| 1 | 0:00 – 0:10 | `docs/site-anime/home-1440.webp`, haut de page (Lumi et la bulle « BONJOUR ! ») | « Traduire un chapitre est facile. Rester fidèle sur des centaines, c'est un autre métier. Voici Lumiraw. » | « Lumiraw : chaque bulle garde sa voix » |
| 2 | 0:10 – 0:22 | `docs/overlay-rendering/original.png` puis `apres.png` (bulle de pensée coréenne nettoyée et lettrée) | « Lumiraw est une extension pour Chrome, Brave, Edge et Opera. Sur une page que vous avez le droit de traiter, il lit les bulles, les traduit et pose le texte par-dessus, dans la forme de la bulle. » | « Avant / après » · « Page de test libre de droits » |
| 3 | 0:22 – 0:34 | Capture de démo `13-extension-selection-image` puis `14-extension-traduction-superposee-ja-fr` | « Un clic droit sur l'image, ou la sélection depuis la popup, au clavier comme à la souris. Le texte d'origine reste sous la couche : vous pouvez la masquer à tout moment. » | « Clic droit › Traduire cette image » |
| 4 | 0:34 – 0:48 | `docs/site-anime/home-1440.webp`, section « Un sabre garde son nom, de chapitre en chapitre » (chapitres 1 à 3) | « Sa force : la mémoire de série. Personnages, façon de parler, glossaire. Sur notre essai de trois chapitres, le nom du sabre reste le même d'un bout à l'autre. » | « Essai : 3 chapitres, résultats enregistrés » · « Lame d'Ombre-Lune » |
| 5 | 0:48 – 1:02 | `docs/workflow-redesign/1-traducteur-local.png` puis `2-relecteur-diff.png` | « Le mode éditeur permet de corriger chaque bulle et d'exporter la page en PNG. Un traducteur soumet, un correcteur commente et approuve, et chaque modification reste dans l'historique. » | « Éditeur » · « Traducteur › Correcteur » · « Export PNG » |
| 6 | 1:02 – 1:10 | `docs/workflow-redesign/3-raccourcis.png` et `4-historique.png` | « Tout se fait au clavier, avec des raccourcis, et l'interface est disponible en français et en anglais. » | « Raccourcis clavier » · « FR / EN » |
| 7 | 1:10 – 1:22 | `docs/site-anime/home-1440.webp`, section langues ; puis `demo` : webtoon vertical | « Le japonais, le coréen, le chinois et l'anglais sont lus. Le français et l'anglais sont de qualité optimale ; plus de cinquante autres langues sont en bêta. Les longues bandes de webtoon sont découpées en tranches. » | « Plus de 50 langues en bêta » |
| 8 | 1:22 – 1:32 | `docs/site-anime/tarifs-1440.webp` | « Un abonnement mensuel ou annuel, et des packs de crédits. Les prix ne sont pas encore fixés : nous préférons le dire. Pas d'achat à vie avec traductions illimitées. » | « Prix à venir » · « Pas d'achat à vie illimité » |
| 9 | 1:32 – 1:40 | `docs/site-anime/home-1440.webp`, section « Un outil, pas une bibliothèque » ; puis `telechargement-1440.webp` | « Lumiraw ne publie, n'héberge ni ne diffuse aucune page. Il traite ce que vous lui envoyez, pour vous. L'extension s'installe pour l'instant depuis le zip : les boutiques arrivent. » | « Aucune page hébergée » · « Boutiques : bientôt disponibles » |

## Notes de montage

- Ne montrer ni vraie planche, ni logo ou nom d'un site de scans, ni chiffre de prix.
- Les captures de la démo sont des résultats Claude réels enregistrés et rejoués (voir `demo/DEMO.md`) : ajouter en bas d'écran
  « Résultats enregistrés, rejoués sans appel » sur les scènes 3 et 4.
- Le site est en français : les scènes 1, 4, 7, 8 et 9 gardent des captures françaises, ce qui est cohérent avec la voix off.
- Ne pas montrer la sélection de série ni la création de glossaire dans l'extension comme un écran : la création de séries passe
  aujourd'hui par l'API. L'application mobile (prototype) et les paiements ne sont pas présentés, car ils ne sont pas prêts pour une
  démonstration publique.
- Sous-titres : reprendre la voix off. Une version anglaise peut se faire à partir de la colonne « Texte à l'écran » ; elle n'est
  pas écrite ici.
