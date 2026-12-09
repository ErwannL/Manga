# Démo de Lumiraw

Une démo scriptée (Playwright) qui parcourt le site et l'extension, et produit une **vidéo MP4 1280×720 unique** et des **captures nommées** par page et par état. Aucun appel IA ni Stripe réel : l'extension affiche les **vrais résultats Claude enregistrés** dans le dépôt, **rejoués sans appel** (`demo/replay-pipeline.ts`), et l'API appelée par le site est simulée.

## Lancer en local

```bash
npm ci
npx playwright install chromium ffmpeg   # une fois (ffmpeg sert à l'enregistrement vidéo)
npm run demo                             # build du site et de l'extension, puis la démo
npm run demo:video                       # assemble la vidéo MP4 unique (ffmpeg système avec libx264 requis)
```

Si le build est déjà fait : `npx playwright test -c demo/playwright.config.ts`.
Chromium préinstallé d'une autre révision : `PW_CHROMIUM_PATH=/chemin/vers/chrome` (ou `PLAYWRIGHT_BROWSERS_PATH`).
Sans écran : `xvfb-run --auto-servernum npm run demo` (le Chromium des tests tourne déjà en `headless`).
Dans GitHub Actions : workflow **Démo** (`.github/workflows/demo.yml`), déclenchement manuel (`workflow_dispatch`) ; l'artefact `demo-lumiraw` contient la vidéo MP4 (`video/demo-lumiraw.mp4`), les captures et l'export PNG.

## Sorties (`demo/output/`, ignorées par git)

| Dossier | Contenu |
|---|---|
| `video/demo-lumiraw.mp4` | la vidéo unique 1280×720 (H.264, 25 i/s) produite par `npm run demo:video` : parcours du site, puis chaque onglet de l'extension dans l'ordre chronologique d'ouverture (concaténation ffmpeg, `-nostdin`) |
| `screenshots/` | captures PNG 1280×720 nommées `NN-page-état.png` (les pages du site et la page du workflow ont aussi une version `-pleine-page`) |
| `videos-site/`, `videos-extension/` | les `.webm` bruts de Playwright (un par onglet) et `manifest.json` (ordre chronologique des onglets, lu par `demo:video`) |
| `exports/` | le PNG exporté par le mode éditeur |

## D'où viennent les résultats affichés

Le pipeline « rejeu » reconnaît l'image envoyée par l'extension (empreinte SHA-256) parmi les fixtures CC0 du dépôt et renvoie, sans réseau, le résultat que Claude a produit :

- `packages/pipeline/fixtures/results/anthropic-fr.json` : pages `page-01-ja`, `page-02-ko`, `page-03-zh`, `page-04-en` vers le français (Sonnet) ;
- `packages/pipeline/fixtures/results/anthropic-es.json` : `page-01-ja` vers l'espagnol (Haiku) ;
- `packages/memory-trial/fixtures/results/memory-trial.json` : les 3 chapitres (6 pages) de l'essai « mémoire de série », terme « 月影の刃 → Lame d'Ombre-Lune » ; ce fichier ne garde que le texte, les boîtes des bulles sont reprises du gabarit `chapters.json`.

Si l'image ou la langue n'a pas de résultat enregistré, le rejeu échoue explicitement : rien n'est inventé. La démo vérifie que le texte superposé est **identique** au texte enregistré. Les pages de test sont servies par `demo/test-page/index.html` (page de démo, images CC0, aucun scan) ; sa mention discrète « Résultats réels Claude enregistrés le 9 déc. 2026, rejoués sans appel » reste visible en pied de page.

## Ce que montre chaque séquence

**Séquence 1 : site** (`site : accueil, fonctionnalités, …`). Le site statique construit (`apps/site/dist`) est servi localement ; les appels de la page compte sont simulés.
- `01-accueil`, `02-fonctionnalités`, `03-tarifs`, `04-telechargement` : les pages publiques (tarifs : quotas issus de `@manga/shared`, prix « à venir »).
- `05-compte-connecte` : page compte avec un utilisateur connecté et son quota de pages ; `05-compte-cles-api-vide` puis `05-compte-cles-api-secret-affiche` : création d'une clé d'API, secret affiché une seule fois.
- `06-legal-*` : mentions légales, confidentialité, CGU, CGV.

Les séquences suivantes tournent dans Chromium avec l'extension MV3 construite (`apps/extension/dist`), une API en mémoire lancée par le test (comme les e2e d'`apps/extension`) et le pipeline « rejeu ».

**Séquence 2 : extension, connexion, sélection, JA→FR, cache, éditeur** (`extension › 1. …`).
- `10`, `11` : popup déconnectée, puis connexion et quota restant.
- `12-extension-page-de-test` : la page de test de démo (image CC0 du projet, aucun scan).
- `13-extension-selection-image` : sélection d'une image au survol (action de la popup).
- `14-extension-traduction-superposee-ja-fr` : traduction réelle enregistrée (japonais → français) superposée à l'image.
- `15-extension-deuxieme-passage-cache-local` : même page retraduite, servie « depuis le cache local » (le rejeu n'est pas rappelé).
- `16`, `17`, `18` : mode éditeur, correction manuelle d'une bulle, export PNG de la page localisée (fichier dans `exports/`).

**Séquence 3 : menu contextuel, KO→FR et ZH→FR** (`extension › 2. …`). `20-menu-contextuel-ko-fr-*`, `21-menu-contextuel-zh-fr-*` : avant, puis traduction superposée. Voir « Menu contextuel » ci-dessous pour ce qui est réellement joué.

**Séquence 4 : mémoire de série** (`extension › 3. …`). `22-memoire-serie-<chapitre>-page-<n>` : les 6 pages des 3 chapitres ; les bulles qui contiennent « Lame d'Ombre-Lune » sont entourées en rouge (annotation ajoutée par la démo). La démo compte les occurrences et vérifie qu'elles correspondent au verdict enregistré (3, 2 et 2, toutes conformes). `23-memoire-serie-recapitulatif` : tableau du verdict enregistré.

**Séquence 5 : langue bêta, espagnol** (`extension › 4. …`). `24-langue-beta-espagnol-avertissement` : choix de l'espagnol dans la popup, avertissement « Langue en bêta » affiché ; `25-langue-beta-espagnol-traduction-superposee` : résultat Haiku enregistré. La langue repasse ensuite en français.

**Séquence 6 : workflow traducteur → correcteur** (`extension › 5. …`). Série, propriétaire et correcteur créés dans l'API en mémoire ; l'extension se connecte tour à tour comme traducteur et comme correcteur (popup, `30-popup-connecte-*`) et utilise le panneau « Workflow » du mode éditeur : `31` page liée (traducteur), `32` soumise en relecture, `33` le correcteur charge le texte du serveur et rédige un commentaire, `34` changements demandés, `35` le traducteur corrige, puis resoumet, `36` le correcteur approuve, historique complet (`36-…-pleine-page`).

## Menu contextuel : ce qui est réellement joué

Playwright ne peut pas cliquer le menu contextuel natif du navigateur (il n'est pas dans le DOM). La démo fait donc un vrai clic droit sur l'image (l'événement `contextmenu` est émis, mais le menu natif n'apparaît pas dans la vidéo), puis **déclenche le même chemin que le gestionnaire `chrome.contextMenus.onClicked`** de `apps/extension/src/background.ts` : injection de `content.js` dans le frame 0 puis le même message `{ type: 'translate-image', srcUrl }`. Le gestionnaire lui-même n'est pas appelé et l'existence de l'entrée de menu n'est pas vérifiée visuellement. Une légende affichée dans la page l'indique à l'écran.

## Ce qui ne marche pas encore

Liste établie d'après le dépôt (`README.md`, `docs/recette-234.md`), sans rien inventer.

- **Rien n'est déployé.** Le site, l'API et la base ne sont pas en ligne ; la mise en service est la liste du `README.md` (« Mise en service »). La démo tourne entièrement en local.
- **Rejeu, pas de traduction en direct.** Les traductions affichées sont de vrais résultats Claude enregistrés le 9 déc. 2026 (fixtures du dépôt) et rejoués : aucun appel Anthropic n'est fait pendant la démo, et seules les pages et langues enregistrées sont rejouables (FR sur 4 pages de test et 3 chapitres, ES sur `page-01-ja`). La mémoire de série n'est pas exécutée en direct : la démo montre la sortie enregistrée de l'essai (glossaire constant sur 3 chapitres) et vérifie les occurrences du terme. Ce ne sont que des pages de test CC0 du projet, pas de vrais mangas.
- **Paiement Stripe jamais testé en réel.** Les parcours abonnement et packs ne sont couverts que par des tests avec fournisseur factice et signatures de webhook générées localement. La démo n'affiche pas de paiement (boutons désactivés, API simulée en 503). Les montants des prix ne sont pas fixés (« Prix à venir »).
- **Extension non publiée.** Aucune fiche Chrome Web Store, Edge Add-ons ou Opera Add-ons ; installation uniquement en mode développeur (« non empaquetée ») ou par le zip. Pas de lien Opera dédié sur la page de téléchargement. Brave installe depuis le Chrome Web Store.
- **Textes légaux à compléter.** Mentions légales, CGU, CGV et confidentialité sont des modèles marqués « À valider juridiquement » avec des placeholders (éditeur, SIRET, hébergeurs…) ; à faire valider par un juriste avant l'ouverture publique.
- **Tests Brave, Edge et Opera manuels non faits.** Seul Chromium est testé automatiquement ; la compatibilité MV3 avec les autres navigateurs n'a pas été vérifiée à la main.
- **Menu contextuel natif non cliqué.** Playwright ne le pilote pas ; la démo envoie le même message que son gestionnaire (voir « Menu contextuel » ci-dessus). Le menu lui-même n'apparaît donc jamais à l'écran.
- **Workflow joué sur une API en mémoire**, avec un seul navigateur qui se reconnecte tour à tour sous deux comptes (traducteur, correcteur) ; pas de vrais utilisateurs simultanés ni de base Postgres.
- **Vidéo assemblée à partir d'un `.webm` par onglet**, mis bout à bout : la durée d'un onglet laissé ouvert en arrière-plan est comptée, et les captures restent la référence pour la lisibilité.
- **Limites connues reportées** (recette 234, R1 à R11) : limiteurs de débit en mémoire (une seule instance), client Stripe conservé après suppression du compte, etc.
