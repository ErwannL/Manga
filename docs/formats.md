# Formats de bande dessinée pris en charge (carte 288)

L'outil traite toute image que l'utilisateur a le droit de traiter : il n'est lié à aucun site, n'héberge aucune page et ne
cible aucun site de scans (ni dans le code, ni dans les permissions de l'extension, ni dans le marketing).

## Formats

| Format | Couleur | Lecture | Texte source | Traitement |
|---|---|---|---|---|
| Manga japonais | noir et blanc (trames) | droite → gauche, puis haut → bas | horizontal ou **vertical** (tategaki) | page réduite d'un bloc (côté long ≤ 1568 px) |
| Manhwa / webtoon coréen | couleur, **bande verticale** longue | haut → bas | horizontal | **découpe en tranches** (voir plus bas) |
| Manhua chinois | couleur | gauche → droite, ou haut → bas en bande | vertical ou horizontal | page, ou tranches si bande |
| Comics occidentaux | couleur | gauche → droite, puis haut → bas | horizontal | page réduite d'un bloc |

Un manhwa en pages (non étiré en bande) est traité comme une page ordinaire. Une image est une **bande verticale** quand
hauteur / largeur **> 2,5**, quelle que soit la langue.

## Sens de lecture

L'ordre des bulles sert au contexte de traduction (les textes sont envoyés au modèle dans cet ordre) et à la numérotation des
pastilles de l'éditeur.

Réglage de la popup, « **Sens de lecture** » :

| Réglage | Ordre des bulles |
|---|---|
| Auto (défaut) | bande verticale (> 2,5) → haut → bas ; sinon langue lue : japonais → droite → gauche ; coréen, chinois, anglais, français → gauche → droite |
| Manga ← | rangées de haut en bas, droite → gauche dans une rangée |
| Webtoon ↓ | strictement de haut en bas (centre vertical des bulles) |
| Comics → | rangées de haut en bas, gauche → droite dans une rangée |

En `auto`, le serveur lit la langue réellement détectée par l'OCR (une page déclarée japonaise mais lue en coréen se lit
gauche → droite). Un réglage explicite (`manga`, `webtoon`, `comics`) n'est jamais modifié par la langue lue. L'API accepte le
champ optionnel `readingMode` (`auto` | `manga` | `webtoon` | `comics`) ; sans lui, une tranche de bande se lit en `webtoon`.
Le réglage fait partie de la clé du cache local (changer de sens ne ressert pas un ordre périmé) ; `auto` laisse les clés
historiques inchangées.

## Texte vertical (tategaki)

Les prompts le prévoient explicitement : le prompt vision (détection + OCR) décrit le texte japonais/chinois vertical (caractères de
haut en bas, colonnes de droite à gauche, la boîte englobe **toutes** les colonnes de la bulle, le texte est restitué en une ligne
dans l'ordre de lecture), et les bulles colorées (jaune, grise…) ; le prompt de traduction précise que le texte arrive remis dans
l'ordre de lecture. Le **lettrage de la traduction reste horizontal** (fr, en) : le lettrage vertical pour les cibles ja/zh est
une option **non faite** (hors périmètre de cette carte, voir « Limites »).

## Bandes verticales : découpe en tranches

Une bande (hauteur / largeur > 2,5) n'est **jamais réduite d'un bloc** : à 1568 px de haut une bande de 6000 px aurait un texte
illisible. Le client (extension et application mobile, même code `@manga/client-core`, `tiling.ts`) la découpe :

- **Tranche** : pleine largeur, hauteur ≈ largeur × 1,4 (800 px de large → 1120 px), recouvrement de **12 % au minimum** entre
  deux tranches consécutives, tranches réparties régulièrement, la dernière alignée sur le bas. Chaque tranche est ensuite
  ramenée à un côté long ≤ 1568 px (réglage « côté long maximal ») ; la limite de l'API (`MAX_IMAGE_LONG_SIDE_PX`, 4096) s'applique
  à chaque tranche.
- **Exemple** : 800×6000 → 6 tranches de 800×1120 aux y = 0, 976, 1952, 2928, 3904, 4880.
- **Envoi dans l'ordre** : 4 tranches à la fois dans l'extension, une seule dans l'application mobile. Elles partagent un
  `chapterId` (dans l'extension, commun à toutes les images d'une même adresse ; sinon `strip-<uuid>`), donc les tranches déjà
  traduites servent de contexte aux suivantes (même mécanisme que les pages d'un chapitre). Une tranche refusée pour « trop de
  demandes » est réessayée après 5, 15 puis 40 s ; une tranche en échec n'empêche pas de traduire les autres ; un quota épuisé
  ou une clé refusée arrête l'envoi.
  La mémoire de série choisie s'applique à chaque tranche.
- **Champs d'API** (optionnels, validés par zod) : `tileIndex` (0-based) et `tileCount` (2 à 12), toujours ensemble, avec
  `tileIndex < tileCount`. Les bulles reviennent en coordonnées relatives à la tranche.
- **Fusion** (client) : les bulles sont remises dans le repère de la bande entière, puis les doublons des zones de recouvrement
  sont supprimés. Deux bulles de tranches différentes sont la même bulle si l'**IoU ≥ 0,3** et la similarité du texte lu
  (Dice sur les bigrammes, après normalisation) **≥ 0,5**, ou si la plus petite est contenue à **≥ 70 %** dans l'autre avec un
  texte contenu à **≥ 80 %** (bulle coupée par le bord d'une tranche), ou si les boîtes sont quasi identiques (IoU ≥ 0,8).
  On garde la version entière plutôt que coupée, sinon le texte le plus long ; si les deux vues sont coupées, la boîte devient
  l'union des deux vues (le contour détecté, devenu faux, est abandonné). Le résultat est trié de haut en bas.
- **Rendu** : le calque de l'overlay d'une bande garde sa résolution (surface plafonnée à 2400×2400 pixels, côté long à 16 000 px)
  au lieu du plafond de 2400 px de côté long des pages ordinaires.
- **Cache local** : chaque tranche est mise en cache séparément (clé = octets de la tranche) ; relancer une bande déjà traduite
  n'appelle plus l'API et ne décompte aucune page.

### Décompte du quota (PROVISOIRE)

> Décision provisoire, à confirmer par Fable : **1 page de quota par tranche**, comme pour toute requête de traduction.

- Chaque tranche est une requête `POST /pages/translate` et consomme une page (plan, puis crédits), car chaque tranche coûte un
  appel IA vision + traduction ; le coût réel reste proportionnel à la surface traitée.
- Une bande 800×6000 coûte donc **6 pages** ; au plus **12 pages** par bande (`MAX_STRIP_TILES`).
- Une tranche en échec (pipeline, réseau) est **remboursée** ; les tranches déjà traduites restent décomptées. Quota épuisé en
  cours de bande (402) : l'envoi s'arrête, les bulles déjà traduites restent affichées, rien de plus n'est décompté.
- Une tranche servie par le cache local ne décompte rien. Le décompte se voit dans la popup (quota) et la PWA avant l'envoi
  (« 6 tranches, soit 6 pages du quota »).
- Au-delà de 12 tranches nominales, les tranches grandissent (jusqu'à ×2, côté long ramené à 1568 px, donc texte un peu plus
  petit) ; au-delà encore, la **fin de la bande n'est pas traduite** et l'interface l'indique.

## Pages couleur : nettoyage

Le nettoyage de la bulle remplit sa forme avec la **couleur médiane (par canal) des pixels de l'intérieur** de la bulle, pas du
blanc supposé : le texte d'origine ne couvre qu'une minorité de pixels, la médiane est donc la couleur du papier de la bulle
(blanche, jaune pâle, grise, sombre à texte clair). Garde-fou : si la médiane s'écarte fortement en luminance de la couleur
dominante du bord (bulle très chargée en texte), la couleur du bord est préférée. Sans image source lisible, le fond reste
supposé blanc.

## Fixtures de test

`packages/pipeline/fixtures/make-format-fixtures.mjs` (Chromium Playwright + Noto Sans CJK, `fonts-noto-cjk`) génère, dans
`packages/pipeline/fixtures/formats/`, quatre pages **créées par le projet** (aplats, dégradés, trames et dialogues banals
inventés, aucune œuvre existante, **CC0**) et `formats.json` (vérité terrain : bulles en pixels dans l'ordre de lecture) :

| Fichier | Format |
|---|---|
| `format-webtoon-ko.png` | bande couleur 800×6000, 6 bulles coréennes (deux dans des zones de recouvrement) |
| `format-manga-ja-vertical.png` | page noir et blanc 800×1200, 4 bulles japonaises verticales, lecture droite → gauche |
| `format-manhua-zh.png` | page couleur 800×1200, bulles chinoises (une verticale) sur bulles colorées |
| `format-comics-en.png` | page couleur 800×1200, bulles anglaises |

Régénération : `PLAYWRIGHT_BROWSERS_PATH=… node packages/pipeline/fixtures/make-format-fixtures.mjs`.

## Essai réel

Un essai réel, **une seule passe, sans relance**, avec `claude-haiku-5-5` (effort `low`), cible **fr**, sur les quatre pages
ci-dessus (script : `packages/pipeline/scripts/run-formats-trial.mjs`, plafond dur de 20 000 µ€ = 0,02 € codé dans le script,
vérifié avant chaque appel). Le webtoon est découpé comme le fait le client (`prepareStrip` de `@manga/client-core` : 6 tranches
de 800×1120) puis fusionné par `mergeTileBubbles`. Résultat enregistré : `packages/pipeline/fixtures/results/formats-haiku.json`,
rejoué hors ligne par `packages/pipeline/test/formats-trial.test.ts`.

| Format | Bulles détectées / attendues | OCR identique | Ordre de lecture | Appels | Tokens (entrée / sortie) | Coût |
|---|---|---|---|---|---|---|
| webtoon ko (6 tranches) | 6 / 6 | 6 / 6 | correct | 12 | 20 760 / 4 332 | 3 908 µ€ |
| manga ja vertical | 4 / 4 | 4 / 4 | correct | 2 | 3 372 / 1 016 | 779 µ€ |
| manhua zh | 4 / 4 | 4 / 4 | correct | 2 | 3 361 / 930 | 738 µ€ |
| comics en | 4 / 4 | 4 / 4 | correct | 2 | 3 357 / 837 | 695 µ€ |
| **Total** | 18 / 18 | 18 / 18 | 4 / 4 | 18 | 30 850 / 7 115 | **6 120 µ€** (≈ 0,006 €) |

Ce qui a fonctionné : toutes les bulles ont été trouvées, sans doublon dans les zones de recouvrement du webtoon, la lecture
droite → gauche du manga et les bulles verticales japonaise et chinoise ont été lues correctement, et chaque bulle a une
traduction française non vide.

Réserves, à lire avant d'en tirer une conclusion :

- « OCR identique » compare le texte lu au texte de la vérité terrain après NFKC et suppression des espaces ; la casse et la
  ponctuation comptent. La vérité terrain n'a parfois pas d'espaces là où le modèle en a mis (« goto », « alunch », « 도시락도챙겼어»),
  d'où cette normalisation : sans elle, le taux serait plus bas.
- Une seule exécution : aucune mesure de variabilité d'une exécution à l'autre.
- Pages synthétiques, nettes, avec des bulles blanches et un texte de police propre : ce n'est pas représentatif de vraies planches
  (trames denses, onomatopées, texte manuscrit). Les boîtes détectées sont très proches de la vérité terrain (souvent à quelques
  pixels près) ; l'essai ne permet pas d'en dire plus sur la précision de la détection en conditions réelles.
- La qualité des traductions n'a pas été évaluée de façon systématique : seul le fait qu'elles soient présentes et en français est
  contrôlé automatiquement.
- Rien n'a échoué dans cet essai (aucune erreur d'API, aucun arrêt par le plafond). Le lettrage et le nettoyage n'ont pas été
  exercés (adaptateurs « noop »).
- Le mode coût minimal (effort `low`) est activé via le routage bêta : la cible `fr` relève du palier recommandé (Sonnet), le script
  force donc le modèle bêta et passe une langue de routage bêta à `createPipeline` ; la langue cible du chapitre reste `fr`.

## Limites

- La détection des bulles et l'OCR dépendent du modèle vision ; une bulle plus haute que le recouvrement (≈ 12 % d'une tranche,
  ~134 px à 800 px de large) peut n'être vue entière par aucune tranche : on fusionne alors les deux vues partielles, avec un
  texte parfois incomplet.
- Le décompte du quota par tranche est provisoire (voir ci-dessus).
- Lettrage vertical de la traduction pour les cibles japonais et chinois : non fait ; le lettrage reste horizontal.
- Les avertissements de la mémoire de série (`warnings`) ne sont pas fusionnés entre tranches (indices de bulles propres à chaque
  tranche) ; la mémoire de série elle-même s'applique à chaque tranche.
- L'éditeur reçoit les bulles fusionnées d'une bande dans l'ordre de lecture ; une bande de plus de 200 bulles dépasse la
  limite de l'éditeur.
- Pas de reconnaissance du sens de lecture à partir de l'image : `auto` s'appuie sur la langue lue et les proportions.
