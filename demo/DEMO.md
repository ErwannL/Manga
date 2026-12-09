# Démo de Lumiraw

Une démo scriptée (Playwright) qui parcourt le site et l'extension, et produit des **vidéos 1280×720** et des **captures nommées** par page et par état. Aucun appel IA ni Stripe réel : le pipeline de traduction est factice et l'API appelée par le site est simulée.

## Lancer en local

```bash
npm ci
npx playwright install chromium ffmpeg   # une fois (ffmpeg sert à l'enregistrement vidéo)
npm run demo                             # build du site et de l'extension, puis la démo
```

Si le build est déjà fait : `npx playwright test -c demo/playwright.config.ts`.
Chromium préinstallé d'une autre révision : `PW_CHROMIUM_PATH=/chemin/vers/chrome` (ou `PLAYWRIGHT_BROWSERS_PATH`).
Sans écran : `xvfb-run --auto-servernum npm run demo` (le Chromium des tests tourne déjà en `headless`).
Dans GitHub Actions : workflow **Démo** (`.github/workflows/demo.yml`), déclenchement manuel (`workflow_dispatch`) ; l'artefact `demo-lumiraw` contient vidéos et captures.

## Sorties (`demo/output/`, ignorées par git)

| Dossier | Contenu |
|---|---|
| `screenshots/` | captures PNG 1280×720 nommées `NN-page-état.png` (les pages du site ont aussi une version `-pleine-page`) |
| `videos-site/` | une vidéo `.webm` du parcours du site |
| `videos-extension/` | des vidéos `.webm` de l'extension, une par onglet (popup, page de test, éditeur) |
| `exports/` | le PNG exporté par le mode éditeur |

## Ce que montre chaque séquence

**Séquence 1 : site** (`site : accueil, fonctionnalités, …`). Le site statique construit (`apps/site/dist`) est servi localement ; les appels de la page compte sont simulés.
- `01-accueil`, `02-fonctionnalités`, `03-tarifs`, `04-telechargement` : les pages publiques (tarifs : quotas issus de `@manga/shared`, prix « à venir »).
- `05-compte-connecte` : page compte avec un utilisateur connecté et son quota de pages ; `05-compte-cles-api-vide` puis `05-compte-cles-api-secret-affiche` : création d'une clé d'API, secret affiché une seule fois.
- `06-legal-*` : mentions légales, confidentialité, CGU, CGV.

**Séquence 2 : extension** (`extension › connexion, page de test, …`). Chromium avec l'extension MV3 construite (`apps/extension/dist`), une API en mémoire lancée par le test et un pipeline factice à deux bulles. Mêmes briques que les e2e d'`apps/extension`.
- `10`, `11` : popup déconnectée, puis connexion et quota restant.
- `12-extension-page-de-test` : la page de test du projet (image SVG libre de droits, aucun scan).
- `13-extension-selection-image` : sélection d'une image au survol.
- `14-extension-traduction-superposee` : bulles de traduction superposées à l'image.
- `15-extension-deuxieme-passage-cache-local` : même page retraduite, servie « depuis le cache local » (sans nouvel appel au pipeline).
- `16`, `17`, `18` : mode éditeur, correction manuelle d'une bulle, export PNG de la page localisée (fichier dans `exports/`).

## Ce qui ne marche pas encore

Liste établie d'après le dépôt (`README.md`, `docs/recette-234.md`), sans rien inventer.

- **Rien n'est déployé.** Le site, l'API et la base ne sont pas en ligne ; la mise en service est la liste du `README.md` (« Mise en service »). La démo tourne entièrement en local.
- **IA mockée.** Le pipeline de la démo est factice (deux bulles fixes, traductions écrites en dur). La qualité réelle de la détection, de l'OCR et de la traduction n'est pas montrée ici ; aucun appel Anthropic réel n'a été fait (recette 234).
- **Paiement Stripe jamais testé en réel.** Les parcours abonnement et packs ne sont couverts que par des tests avec fournisseur factice et signatures de webhook générées localement. La démo n'affiche pas de paiement (boutons désactivés, API simulée en 503). Les montants des prix ne sont pas fixés (« Prix à venir »).
- **Extension non publiée.** Aucune fiche Chrome Web Store, Edge Add-ons ou Opera Add-ons ; installation uniquement en mode développeur (« non empaquetée ») ou par le zip. Pas de lien Opera dédié sur la page de téléchargement. Brave installe depuis le Chrome Web Store.
- **Textes légaux à compléter.** Mentions légales, CGU, CGV et confidentialité sont des modèles marqués « À valider juridiquement » avec des placeholders (éditeur, SIRET, hébergeurs…) ; à faire valider par un juriste avant l'ouverture publique.
- **Tests Brave, Edge et Opera manuels non faits.** Seul Chromium est testé automatiquement ; la compatibilité MV3 avec les autres navigateurs n'a pas été vérifiée à la main.
- **Menu contextuel non montré.** Le menu natif « Traduire cette image » n'est pas pilotable par Playwright ; la démo déclenche la même action par message au service worker pour le deuxième passage.
- **Panneau Workflow de l'extension sans e2e** (règles et client API testés en unitaire seulement) : il n'apparaît pas dans la démo.
- **Limites connues reportées** (recette 234, R1 à R11) : limiteurs de débit en mémoire (une seule instance), client Stripe conservé après suppression du compte, etc.
