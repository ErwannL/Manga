# Licence des fixtures

Les pages de test de ce dossier (`page-*.png`, `pages.json`) sont **créées par le projet** :
quatre pages, une par langue source (japonais, coréen, chinois simplifié, anglais), avec des cases grises
et des bulles dessinées par code (`src/fixtures/pages.ts`). Les dialogues sont des phrases banales inventées
pour le projet : elles ne reproduisent aucune œuvre existante et ne proviennent d'aucun scan.
Régénération : `npm run fixtures:generate -w @manga/pipeline`.

La page `overlay-ko-thought.png` (et `overlay-ko-thought.json`, son contour et sa traduction attendue) est une cinquième
fixture créée par le projet : une bulle de pensée coréenne à bord hérissé, dessinée par code, avec le texte inventé
« 이거 심상치 않은데… ». Elle sert aux tests de qualité de l'affichage superposé de l'extension.

Ces pages, `pages.json` (texte attendu par bulle) et les fichiers de `results/` (sorties du pipeline, sans
contenu tiers) sont placés dans le domaine public sous **CC0 1.0** :
<https://creativecommons.org/publicdomain/zero/1.0/>.

## Police

Le texte est rendu avec **Noto Sans CJK** (variantes JP, KR et SC), copyright Google / Adobe, sous
**SIL Open Font License 1.1** : <https://openfontlicense.org/>. L'OFL autorise l'usage et la redistribution
de la police, et les glyphes rendus dans une image (texte composé avec la police) ne sont pas soumis à
l'OFL : les PNG restent sous CC0. La police elle-même n'est pas redistribuée dans ce dépôt (paquet Debian
`fonts-noto-cjk`, nécessaire uniquement pour régénérer les images).

## Fixtures « formats » (carte 288)

Le dossier `formats/` (`format-webtoon-ko.png`, `format-manga-ja-vertical.png`, `format-manhua-zh.png`, `format-comics-en.png`
et `formats.json`) est **créé par le projet** avec `make-format-fixtures.mjs` : bande verticale couleur 800×6000, page de manga
noir et blanc à texte vertical, page de manhua couleur, page de comics. Cases, aplats, dégradés, trames et dialogues banals
inventés, aucune œuvre existante, aucun scan ni art tiers. Mêmes conditions que ci-dessus : **CC0 1.0**, texte rendu avec
Noto Sans CJK (SIL OFL 1.1, non redistribuée).

## Fixtures « dessin chargé »

Le dossier `art/` (`a01-vortex.webp`, `a01-vortex-art.webp` et `art.json`) est **créé par le projet** avec `make-art-fixtures.mjs` : une
planche de webtoon en couleur dessinée par code (tourbillon peint, personnage de dos inventé, gouttière noire), avec des onomatopées à
liseré posées sur le dessin et des répliques sans bulle. Chaque page existe avec et sans ses textes : le dessin nu est la vérité terrain de
l'effacement (`node packages/pipeline/scripts/measure-erase.mjs`). Aucune œuvre existante, aucun scan ni art tiers. Mêmes conditions que
ci-dessus : **CC0 1.0**, texte rendu avec Noto Sans CJK et Bangers (SIL OFL 1.1).
