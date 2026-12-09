# Licence des fixtures de l'essai mémoire de série

Les pages de ce dossier (`ch*-p*.png`, `chapters.json`) et `results/memory-trial.json` (sortie du pipeline,
sans contenu tiers) sont **créées par le projet** : 3 chapitres de 2 pages, en japonais, avec des cases grises
et des bulles dessinées par code (`src/chapters.ts`, rendu par le même gabarit que `packages/pipeline`).
Les dialogues, le sabre « 月影の刃 » (rendu imposé « Lame d'Ombre-Lune »), le guerrier Kotetsu et sa compagne
Mio sont **inventés pour le projet** : ils ne reproduisent aucune œuvre existante et ne proviennent d'aucun scan.
Régénération : `npm run fixtures:generate -w @manga/memory-trial`.

Ces fichiers sont placés dans le domaine public sous **CC0 1.0** :
<https://creativecommons.org/publicdomain/zero/1.0/>.

## Police

Le texte est rendu avec **Noto Sans CJK JP**, copyright Google / Adobe, sous **SIL Open Font License 1.1** :
<https://openfontlicense.org/>. Les glyphes rendus dans une image ne sont pas soumis à l'OFL : les PNG restent
sous CC0. La police n'est pas redistribuée dans ce dépôt (paquet Debian `fonts-noto-cjk`, nécessaire
uniquement pour régénérer les images).
