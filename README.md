# Lumiraw — backend

Backend de Lumiraw, l'outil d'aide à la traduction de mangas : comptes, plans, quotas de pages, journal des coûts IA.
Monorepo npm workspaces : `packages/shared` (schémas zod et types partagés), `packages/client-core` (`@manga/client-core` : code client sans `chrome.*` partagé par l'extension et la PWA mobile), `packages/pipeline` (pipeline de traduction) et `apps/api` (Fastify).

Le nom commercial (**Lumiraw**) vient d'une seule source : `PRODUCT_NAME` dans `packages/shared/src/brand.ts` (site, manifest et pages de l'extension, spec OpenAPI). Les paquets `@manga/*`, le dépôt et les variables d'environnement gardent leur nom.

## Mise en service (liste unique pour Erwann)

À suivre **dans l'ordre**, une case après l'autre. Rien n'est à inventer : chaque valeur vient d'un tableau de bord ou d'une décision citée. Les sections « Déploiement », « Paiement » et « Extension » plus bas donnent le détail technique.

**Avant de commencer** : la mise en service se fait en **mode test Stripe** (`STRIPE_ALLOW_LIVE` reste absente : une clé `sk_live_…` est refusée au démarrage). Le site et l'API doivent partager le **même domaine enregistrable** (`<domaine>` et `api.<domaine>`) : le cookie de session est `SameSite=Strict` et le site appelle l'API avec `credentials: 'include'` ; avec `*.vercel.app` + `*.onrender.com`, la connexion depuis le site ne fonctionnerait pas.

1. **Comptes et domaine.** Ouvrir les comptes Neon, Render, Vercel, Stripe, Anthropic (Console), Chrome Web Store (compte développeur), Microsoft Edge Add-ons (Partner Center) et Opera Add-ons ; choisir le nom de domaine `<domaine>` chez un registrar. Dans la Console Anthropic, **fixer un plafond de dépense**.
2. **Neon (base).** Neon → New project → région **AWS Europe (Frankfurt)**, Postgres 16 ou plus. Écran du projet → bouton « Connect » : relever deux chaînes de connexion, toutes deux terminées par `?sslmode=require` (à ajouter si absent) :
   - avec « Connection pooling » **activé** (hôte contenant `-pooler`) : ce sera `DATABASE_URL` ;
   - avec « Connection pooling » **désactivé** (hôte sans `-pooler`) : ce sera `DATABASE_URL_DIRECT` (utilisée seulement par les migrations).
3. **Stripe (mode test).** Activer « Test mode » dans le tableau de bord, puis :
   1. Product catalog → créer 5 prix : abonnement **mensuel** (récurrent), abonnement **annuel** (récurrent) et un prix **unique** par pack de crédits : 50, 200 et 1000 pages (`CREDIT_PACKS`, `packages/shared/src/plans.ts`). Les montants sont une décision à prendre (toi / Fable) : le code n'en contient aucun. Noter l'identifiant `price_…` de chacun (page du prix).
   2. Settings → Billing → Customer portal : enregistrer la configuration par défaut (sans elle, `POST /billing/portal` échoue).
   3. Developers → API keys → « Secret key » `sk_test_…` (= `STRIPE_SECRET_KEY`).
   4. Le webhook se crée à l'étape 6 (il faut l'URL de l'API).
4. **Secret de session.** Sur ta machine : `openssl rand -base64 48` (= `SESSION_SECRET`, propre à cet environnement, jamais réutilisé ailleurs).
5. **Render (API).** Render → New → **Blueprint** → dépôt GitHub, branche `main` : Render lit `render.yaml` (service `manga-api`, Node 22, région Frankfurt, **plan `starter`** : `preDeployCommand` n'existe pas sur l'offre gratuite). Saisir les variables `sync: false`, **une par une** :

   | Variable | Où trouver la valeur |
   |---|---|
   | `DATABASE_URL` | étape 2, chaîne **poolée** |
   | `DATABASE_URL_DIRECT` | étape 2, chaîne **directe** |
   | `SESSION_SECRET` | étape 4 |
   | `ANTHROPIC_API_KEY` | Console Anthropic → API keys → Create key (vide = pipeline factice, utile pour un premier test sans coût) |
   | `STRIPE_SECRET_KEY` | étape 3.3 (`sk_test_…`) |
   | `STRIPE_WEBHOOK_SECRET` | étape 6 ; **obligatoire dès que `STRIPE_SECRET_KEY` est saisie** (avec `SITE_URL`) : sinon l'API refuse de démarrer. Laisser aussi `STRIPE_SECRET_KEY` vide tant que le webhook n'existe pas, ou faire l'étape 6 avant le premier déploiement |
   | `STRIPE_PRICE_MONTHLY` | étape 3.1, prix mensuel |
   | `STRIPE_PRICE_ANNUAL` | étape 3.1, prix annuel |
   | `STRIPE_PRICE_CREDITS_PACK_50` | étape 3.1, pack 50 pages |
   | `STRIPE_PRICE_CREDITS_PACK_200` | étape 3.1, pack 200 pages |
   | `STRIPE_PRICE_CREDITS_PACK_1000` | étape 3.1, pack 1000 pages |
   | `SITE_URL` | `https://<domaine>` (sans chemin ni `/` final) |
   | `SITE_ORIGINS` | `https://<domaine>` (plus `https://www.<domaine>` si utilisé), séparées par des virgules |
   | `EXTENSION_ORIGINS` | étape 10 : `chrome-extension://<ID>` ; laisser vide jusque-là |

   Déjà fixées par `render.yaml` (rien à saisir) : `NODE_VERSION=22`, `NODE_ENV=production`, `HOST=0.0.0.0`, `TRUST_PROXY=true`, `COOKIE_SECURE=true` ; `PORT` est injecté par Render. Facultatives (défauts sûrs, voir « Variables d'environnement ») : `LOG_LEVEL`, `SESSION_TTL_HOURS`, `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_SECONDS`, `SERIES_RATE_LIMIT_MAX`, `REVIEW_RATE_LIMIT_MAX`, `BILLING_RATE_LIMIT_MAX`, `API_KEY_RATE_LIMIT_MAX`, `API_KEY_RATE_LIMIT_WINDOW_SECONDS`, `V1_CORS_ORIGINS`, `PIPELINE_TIMEOUT_MS`, `TERMS_VERSION`, `USD_EUR_RATE`. **Ne pas** définir `STRIPE_ALLOW_LIVE`.
   Puis Settings → Custom Domains → `api.<domaine>` ; créer chez le registrar le CNAME indiqué par Render (TLS automatique). Le déploiement applique les migrations (`preDeployCommand`) ; dans Render → Logs, aucune erreur `Configuration invalide : …` ne doit apparaître.
6. **Webhook Stripe.** Stripe (mode test) → Developers → Webhooks → Add endpoint : URL `https://api.<domaine>/billing/webhook` ; événements : `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Ouvrir l'endpoint → « Signing secret » `whsec_…` : le saisir dans Render (`STRIPE_WEBHOOK_SECRET`) et redéployer.
7. **Vercel (site).** Add New → Project → dépôt GitHub ; **Root Directory `apps/site`** (laisser « Include source files outside of the Root Directory » activé). Variables d'environnement (Production) :
   - `PUBLIC_API_URL` = `https://api.<domaine>` (sans `/` final ; **sert aussi d'URL d'API à l'extension empaquetée par le build**) ;
   - `PUBLIC_SITE_URL` = `https://<domaine>` ;
   - `PUBLIC_CHROME_STORE_URL`, `PUBLIC_EDGE_STORE_URL` : à renseigner à l'étape 11 (vides, la page de téléchargement affiche « Bientôt disponible »).

   Settings → Domains → `<domaine>` (et `www` en redirection) ; créer chez le registrar les enregistrements demandés par Vercel.
8. **Resserrer la CSP du site.** Dans `apps/site/vercel.json`, remplacer `connect-src 'self' https:` par `connect-src 'self' https://api.<domaine>` (valeur connue seulement maintenant), commiter sur `main` et laisser Vercel redéployer.
9. **Construire l'extension de production.** Sur ta machine (Node 22) : `npm ci`, puis `MANGA_API_URL=https://api.<domaine> npm run package -w @manga/extension` → `apps/extension/release/manga-extension-<version>.zip` (`manifest.json` à la racine). La version vient de `apps/extension/manifest.json` : l'incrémenter pour chaque nouvelle soumission. Le même zip sert aux trois boutiques.
10. **Publier l'extension.** Dans chaque boutique : téléverser le zip, indiquer la politique de confidentialité `https://<domaine>/confidentialite`, le but unique (traduction de pages que l'utilisateur a le droit de traiter), la justification des permissions (`activeTab`, `contextMenus`, `storage`, `scripting` ; hôtes en option demandés à l'exécution) et la déclaration de données (e-mail ; l'image traitée est envoyée à l'API et **n'est pas conservée**). Les formulaires évoluent : suivre les écrans de chaque boutique.
    - **Chrome Web Store** (Developer Dashboard → New item) : l'identifiant de l'extension (32 lettres) s'affiche dès la création de la fiche, avant publication. **Brave n'a pas de boutique propre : il installe depuis ce même Chrome Web Store** (même fiche, même lien).
    - **Microsoft Edge Add-ons** (Partner Center → Edge extensions → New extension) : même zip ; Edge attribue son propre identifiant.
    - **Opera Add-ons** (addons.opera.com → espace développeur → téléverser une extension) : même zip ; Opera attribue son propre identifiant (les utilisateurs d'Opera peuvent aussi installer la fiche du Chrome Web Store avec l'extension « Install Chrome Extensions »).

    Reporter **chaque** identifiant dans Render → `EXTENSION_ORIGINS`, sous la forme `chrome-extension://<ID>` (plusieurs valeurs séparées par des virgules), puis laisser Render redéployer.
11. **Liens des boutiques.** Une fois les fiches publiées, saisir `PUBLIC_CHROME_STORE_URL` et `PUBLIC_EDGE_STORE_URL` dans Vercel et redéployer (le site n'a pas de lien Opera dédié : la page de téléchargement renvoie vers le Chrome Web Store ou le zip).
12. **Juridique.** Remplacer tous les `À compléter` / `[…]` des pages mentions légales, CGU, CGV et confidentialité (éditeur, adresse, SIRET, contact, hébergeurs Render / Vercel / Neon, durées de conservation, sous-traitants Anthropic et Stripe, transferts hors UE). Préciser dans la politique de confidentialité que la suppression du compte annule l'abonnement mais que **Stripe conserve le client et ses factures** pendant la durée légale comptable. Faire valider par un juriste avant l'ouverture publique.
13. **Vérifications après déploiement.**
    - `https://api.<domaine>/health` répond 200 `{"status":"ok"}` ; `https://api.<domaine>/v1/openapi.json` répond 200.
    - Render → Logs : lignes JSON sans e-mail, cookie ni jeton ; aucune erreur au démarrage.
    - Site : créer un compte (CGU cochées), se déconnecter, se reconnecter. Dans les outils du navigateur, le cookie `sid` est posé sur `api.<domaine>` avec `Secure`, `HttpOnly`, `SameSite=Strict`.
    - Extension (zip ou boutique) : connexion, traduction d'une image de la page de test (`apps/extension/test-page`) ; le quota affiché baisse ; au 11e essai du plan gratuit, l'API répond 402 « Quota de pages épuisé ».
    - Paiement (carte de test `4242 4242 4242 4242`) : abonnement mensuel puis pack de crédits ; Stripe → Webhooks : l'endpoint affiche des livraisons « 200 » ; la page compte montre le plan et les crédits ; le portail client s'ouvre.
    - RGPD : sur un compte jetable, « Exporter mes données » (JSON complet) puis « Supprimer mon compte » ; l'abonnement de test apparaît annulé dans Stripe.
    - Neon → sauvegardes / restauration : vérifier la rétention du plan choisi.
    - Passage en production Stripe (clés `sk_live_…`, `STRIPE_ALLOW_LIVE=true`, nouveaux prix et nouveau webhook) : **hors de cette liste, décision à prendre avec Fable** une fois tout ce qui précède vert.

## Documentation

| Document | Contenu |
|---|---|
| [docs/guide-demarrage.md](docs/guide-demarrage.md) ([EN](docs/guide-demarrage.en.md)) | Guide utilisateur : installer l'extension, compte, traduire une page, mémoire de série, éditeur et relecture, sens de lecture, webtoons, PWA mobile |
| [docs/faq.md](docs/faq.md) ([EN](docs/faq.en.md)) | FAQ : quotas, vie privée et RGPD, formats et langues, pourquoi aucune page n'est hébergée, coûts |
| [docs/script-video.md](docs/script-video.md) | Script de la vidéo de présentation (1 min 40) |
| [docs/formats.md](docs/formats.md) | Formats pris en charge, sens de lecture, bandes verticales |
| [docs/costs.md](docs/costs.md) | Coûts IA mesurés |
| [demo/DEMO.md](demo/DEMO.md) | Démo scriptée, captures, vidéo |

**Langue de l'interface** : l'extension et la PWA mobile existent en français (défaut) et en anglais. Réglage « Langue de
l'interface » (Automatique selon `navigator.language`, Français, English) dans les paramètres de la popup, et sur l'écran de
connexion / principal de la PWA. Les textes sont des clés typées (`packages/client-core/src/i18n/{fr,en}.ts`, le type impose les
mêmes clés dans les deux langues ; module `packages/shared/src/i18n.ts`), le nom et la description du manifest passent par
`apps/extension/_locales/{fr,en}`. Pour ajouter un texte : l'ajouter dans `fr.ts` et `en.ts`. Les tests vérifient la parité des
clés, l'absence de valeur vide et signalent les textes français écrits en dur. Le site et les pages légales restent en français.

## Installation

Node 22+ (requis par Astro) (voir `.nvmrc`).

```bash
npm ci            # ou npm install
cp .env.example .env   # puis renseigner SESSION_SECRET
npm run build
SESSION_SECRET=$(openssl rand -base64 48) npm start -w @manga/api
```

Sans `DATABASE_URL`, l'API utilise un stockage en mémoire (développement uniquement ; refusé en production).
Avec Postgres : `DATABASE_URL=postgres://... npm run migrate -w @manga/api` applique `apps/api/migrations/*.sql`.

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `SESSION_SECRET` | requis (32+ car.) | signature des cookies de session |
| `DATABASE_URL` | absent | Postgres ; obligatoire si `NODE_ENV=production`, avec `sslmode=require` (sauf hôte local) |
| `DATABASE_URL_DIRECT` | absent | optionnelle : URL Postgres **directe** (sans pooler) utilisée par `npm run migrate` si présente ; l'API utilise toujours `DATABASE_URL` (voir « Déploiement »). En production, même exigence `sslmode` que `DATABASE_URL` (sauf hôte local) |
| `LOG_LEVEL` | `info` | niveau des journaux JSON en production : `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` |
| `NODE_ENV` | `development` | `development`, `test`, `production` |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | écoute |
| `SESSION_TTL_HOURS` | `336` | durée de session |
| `TRUST_PROXY` | `false` | `true` derrière un reverse proxy de confiance |
| `COOKIE_SECURE` | `true` en production | attribut `Secure` du cookie |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_SECONDS` | `10` / `60` | rate limiting des routes auth |
| `TERMS_VERSION` | `2026-12` | version des CGU enregistrée au consentement |
| `ANTHROPIC_API_KEY` | absent | clé serveur de repli du pipeline ; la clé de l'utilisateur (en-tête `X-Anthropic-Key`) passe avant. Absente : pipeline factice hors production, 400 `ANTHROPIC_KEY_REQUIRED` en production si l'utilisateur n'envoie pas sa clé |
| `ANTHROPIC_MODEL_RECOMMENDED` | `claude-sonnet-5-5` | modèle (vision + traduction) pour les langues cibles recommandées (fr, en) ; doit figurer dans la table de tarifs, sinon erreur au démarrage |
| `ANTHROPIC_MODEL_BETA` | `claude-haiku-5-5` | modèle (vision + traduction) pour les langues bêta (toutes les autres), au coût minimal ; même validation |
| `ANTHROPIC_EFFORT_READING` | `low` | langues recommandées : `output_config.effort` de la lecture de la page (`low`, `medium`, `high`, `xhigh`, `max`) ; plus il est haut, plus l'attente est longue |
| `ANTHROPIC_EFFORT_TRANSLATION` | `medium` | langues recommandées : `output_config.effort` de la traduction |
| `ANTHROPIC_EFFORT_BETA` | `low` | `output_config.effort` des deux étapes pour le palier bêta |
| `MAX_IMAGE_LONG_SIDE_PX` | `4096` | côté long maximal (px) d'une image à traduire, lu dans l'en-tête PNG/JPEG/WebP ; au-delà : 413 `IMAGE_TOO_LARGE` (aucune page consommée). L'extension réduit l'image à 1568 px avant l'envoi |
| `PIPELINE_TIMEOUT_MS` | `90000` | délai maximal d'une traduction de page (au-delà : l'appel IA en cours est annulé, 504 `PIPELINE_TIMEOUT` et page remboursée) |
| `PAGES_RATE_LIMIT_MAX` | `240` | traductions de page par minute et par IP (un chapitre part par paquets de tranches en parallèle) |
| `SERIES_RATE_LIMIT_MAX` | `60` | requêtes par minute et par IP sur les routes `/series` |
| `REVIEW_RATE_LIMIT_MAX` | `60` | écritures de revue par bulle (`PUT`/`DELETE /work-pages/:id/bubbles/:index/review`) par minute et par utilisateur (session ; IP à défaut) |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | absents | paiement Stripe (mode TEST) ; absents = routes `/billing/*` en 503 `PAYMENTS_DISABLED`. Une clé `sk_live_` est refusée au démarrage sans `STRIPE_ALLOW_LIVE=true` |
| `STRIPE_ALLOW_LIVE` | `false` | autorise une clé de production (à ne pas activer avant décision) |
| `STRIPE_PRICE_MONTHLY` / `STRIPE_PRICE_ANNUAL` / `STRIPE_PRICE_CREDITS_<PACK>` | absents | identifiants de prix (`price_…`) ; un par pack de `CREDIT_PACKS` (`STRIPE_PRICE_CREDITS_PACK_50`, `_PACK_200`, `_PACK_1000`) |
| `SITE_URL` | absente | URL publique du site (retours Checkout et portail) ; obligatoire avec `STRIPE_SECRET_KEY` |
| `BILLING_RATE_LIMIT_MAX` | `20` | requêtes par minute sur `/billing/checkout`, `/portal`, `/status` (pas sur le webhook) |
| `API_KEY_RATE_LIMIT_MAX` / `API_KEY_RATE_LIMIT_WINDOW_SECONDS` | `60` / `60` | limite de débit **par clé d'API** sur `/v1` (en-têtes `X-RateLimit-*`, 429 + `Retry-After`) |
| `V1_CORS_ORIGINS` | vide | origines navigateur autorisées sur `/v1` (sans cookies) ; aucune par défaut (API serveur à serveur) |
| `SITE_ORIGINS` | vide | origines du site vitrine autorisées en CORS **avec credentials** : `https://<hôte>` (ou `http://localhost:<port>` en dev), sans chemin |
| `EXTENSION_ORIGINS` | vide | origines CORS autorisées, séparées par des virgules : `chrome-extension://<id de 32 lettres>` (aucune par défaut) |

## Scripts (racine)

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` couvrent tous les workspaces.

### Tests d'intégration Postgres

`npm run test:integration` (config `apps/api/vitest.integration.config.ts`) exécute les stores Postgres sur une vraie base. Il n'agit que si `DATABASE_URL_TEST` est défini (ex. `postgres://postgres:postgres@localhost:5432/manga_test`) ; sinon un test « skip » l'indique explicitement et la commande réussit.

- Pour chaque fichier de test : création d'un schéma isolé (`it_<hex>`, `search_path` forcé sur les connexions), application de **toutes** les migrations (`apps/api/migrations` + `migrateSeriesMemory`) **deux fois** (la seconde ne doit rien rejouer : idempotence), tables vidées entre les tests, schéma supprimé à la fin. La base pointée par `DATABASE_URL_TEST` n'est donc jamais modifiée hors de ces schémas temporaires ; utilisez tout de même une base dédiée aux tests.
- Les suites de `apps/api/test/` (auth, sessions, jetons Bearer, quota bloquant y compris N+15 requêtes concurrentes, crédits, remboursement, journal des coûts, export/suppression RGPD, séries et mémoire de série, pages de chapitre) sont rejouées telles quelles sur Postgres : `makeStore()` (`test/helpers.ts`) renvoie le store Postgres quand le setup d'intégration l'a installé, sinon `MemoryStore`.
- `apps/api/test-integration/*.it.test.ts` : tests propres à Postgres (contraintes, cascade, concurrence réelle sur `SELECT … FOR UPDATE`, unicité insensible à la casse du glossaire, index de pages de chapitre).
- Local : `docker run --rm -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=manga_test -p 5432:5432 postgres:16`, puis `DATABASE_URL_TEST=postgres://postgres:postgres@localhost:5432/manga_test npm run test:integration`.
- CI : job `integration-postgres` (service `postgres:16` avec healthcheck, Node 22).

## Langues cibles

Liste fermée `TARGET_LANGUAGES` (`packages/shared/src/languages.ts`, codes BCP-47, libellé dans la langue + libellé FR). Français et anglais : qualité optimale (`tier: 'recommended'`) ; toutes les autres langues sont en bêta (qualité variable). Mémoire de série : glossaire, expressions et noms de personnages sont stockés **par langue cible** (`translations[lang]`, `renderings[lang]`, `names[lang]`) ; pour une langue donnée, seules les entrées de CETTE langue sont injectées dans le prompt. Les fiches personnages (registre, tics) sont rédigées en fr/en : pour une autre langue, un personnage n'est injecté que si son nom y est traduit explicitement.

## API

- `POST /auth/register` (email, password, `acceptTerms: true`), `POST /auth/login`, `POST /auth/logout`
- `POST /auth/token` (email, password) : jeton Bearer opaque pour l'extension, stocké haché comme les sessions ; toutes les routes protégées acceptent le cookie OU `Authorization: Bearer <jeton>`
- `GET /me/preferences`, `PATCH /me/preferences` (`{ targetLanguage }`, liste fermée `TARGET_LANGUAGES` de `@manga/shared` : 76 langues, `fr` et `en` « recommandées », les autres « bêta » ; défaut `fr`, incluse dans l'export RGPD)
- `GET /me`, `GET /me/usage` (quota + journal des coûts IA), `GET /me/export` (RGPD), `DELETE /me` (RGPD, confirmation par mot de passe)
- `POST /pages/translate` : reçoit `{ image: { mimeType: png|jpeg|webp, data: <base64, 8 Mo max> }, sourceLang?, targetLang?, seriesId?, chapterId? }` (`targetLang` : langue de la liste fermée ; absente, la préférence du compte est utilisée ; quota et tarif identiques pour toutes les langues) et renvoie `TranslatePageResponse` (`bubbles[{ bbox{x,y,w,h} relatifs 0..1, sourceText, translatedText }]`, `quota`, `warnings?`).
  Le vrai pipeline (`createPipeline`) est appelé : factice sans `ANTHROPIC_API_KEY`, réel (Anthropic) sinon. La page est réservée dans le quota avant l'appel et **remboursée** si le pipeline échoue ou dépasse `PIPELINE_TIMEOUT_MS` (échec : 502 `PIPELINE_FAILED` ; délai : 504 `PIPELINE_TIMEOUT`, messages génériques). Le délai dépassé ou la fermeture de la connexion par le client annule l'appel IA en cours (`AbortSignal` propagé à chaque étape puis à `client.messages.create`), le remboursement n'a lieu qu'une fois et aucune page de chapitre n'est enregistrée ; le coût d'un appel fournisseur déjà abouti reste journalisé (il est facturé). Les coûts rapportés par le pipeline sont journalisés (`AiCostService.record`, avec l'utilisateur). 402 `QUOTA_EXCEEDED` quand quota et crédits sont épuisés. **Clé de l'utilisateur** : l'en-tête `X-Anthropic-Key` (format `sk-ant-…`, sinon 400 `INVALID_ANTHROPIC_KEY`) remplace la clé serveur pour cet appel ; la page ne consomme alors ni quota ni crédit (`source: "own-key"`), son coût est journalisé avec le fournisseur `anthropic:user-key`, et la clé n'est ni enregistrée ni journalisée (en-tête masqué dans les journaux). Erreurs Anthropic avec cette clé : 400 `ANTHROPIC_KEY_REJECTED` (401/403), 400 `ANTHROPIC_BILLING` (crédit épuisé ou plafond de dépenses), 429 `ANTHROPIC_RATE_LIMITED`.
  - `chapterId` : les pages déjà traduites du chapitre (20 dernières, par utilisateur et par série) sont transmises comme contexte, puis la page courante est mémorisée.
  - `seriesId` (UUID d'une série dont l'utilisateur est propriétaire ou traducteur, sinon 404 ou 403 pour un correcteur) : la mémoire de série est utilisée (rappel, glossaire verrouillé appliqué) et `warnings[{ bubbleIndex, term, expected, locked, resolution }]` renvoie les écarts de cohérence.
- Séries et mémoire (authentifiées, rate limitées, accès selon le rôle sur la série, voir « Workflow » ci-dessous ; 404 pour un non-membre) :
  `GET/POST /series`, `GET/PUT/DELETE /series/:id`, puis pour `characters`, `glossary`, `expressions` : `GET/POST /series/:id/<type>` et `PUT/DELETE /series/:id/<type>/:itemId`.
  Corps validés par les schémas zod de `@manga/series-memory` (sans `id` ni `seriesId`, attribués côté serveur) ; un terme de glossaire est unique par série (POST du même terme = mise à jour, PUT en doublon = 409). Plafonds : 100 séries par utilisateur, 2000 entrées par type et par série.
- `GET /me/export` et `DELETE /me` couvrent aussi les séries (personnages, glossaire, expressions), les pages traduites des chapitres et le workflow (adhésions, historique dont l'utilisateur est l'auteur). L'export contient aussi `workPages` (traductions du workflow des séries possédées ou créées par l'utilisateur) et `billing` (identifiants Stripe et état de l'abonnement, jamais de donnée de carte). Toutes les réponses de l'API portent `Cache-Control: no-store` et `X-Content-Type-Options: nosniff`.

Base de données : `npm run migrate` applique d'abord `migrateSeriesMemory` (tables `sm_*` de `@manga/series-memory`) puis `apps/api/migrations/*.sql` (dont `002` : `series_owners`, `chapter_pages` ; `003` : `series_members`, `work_pages`, `work_page_history` ; `004` : `billing_accounts`, `billing_events` ; `005` : `api_keys`).

**CORS / site vitrine** : `EXTENSION_ORIGINS` et `SITE_ORIGINS` sont autorisées avec `credentials: true` ; le site appelle l'API en `fetch(..., { credentials: 'include' })`. Le cookie de session reste `sameSite=strict` : le site et l'API doivent donc partager le même domaine enregistrable (ex. `www.exemple.com` et `api.exemple.com`).

Plans : `free`, `monthly`, `annual` (+ packs de crédits), voir `packages/shared/src/plans.ts`.
Les volumes sont provisoires. Sessions : jeton opaque stocké haché (SHA-256), cookie httpOnly, sameSite strict, signé.
Mots de passe : argon2id (`@node-rs/argon2`).

## API éditeurs et studios (`/v1`)

API publique versionnée, serveur à serveur, authentifiée par **clé d'API par client** (`Authorization: Bearer mk_…` ou `X-Api-Key`) :

- Clés : `POST/GET /me/api-keys`, `DELETE /me/api-keys/:id` (session requise ; 10 clés actives max ; la clé n'est affichée qu'une fois, seule son empreinte SHA-256 est stockée ; incluses, sans secret, dans `GET /me/export` et supprimées avec le compte).
- Interface : la page Compte du site (`apps/site/src/pages/compte.astro`, section « Clés d’API ») crée (nom), liste (nom, préfixe, création, dernière utilisation) et révoque (avec confirmation) les clés ; le secret n’est affiché qu’une fois, avec bouton copier, et n’est jamais relu ni stocké côté navigateur. E2E : `apps/site/e2e/site.spec.ts`.
- `POST /v1/pages/translate`, `GET /v1/usage`, `/v1/series` (+ `characters`, `glossary`, `expressions`) : mêmes services que l'extension ; la clé agit comme son propriétaire (quota, crédits, journal des coûts, contrôle d'accès aux séries).
- Limite de débit par clé, aucune origine CORS par défaut, clés masquées dans les journaux.
- Spécification OpenAPI 3.1 : `apps/api/openapi/v1.yaml`, servie en `GET /v1/openapi.json` et `/v1/openapi.yaml`.

Guide complet (auth, quotas, erreurs, exemples curl et Node, sécurité, contenus légaux, pas d'hébergement de pages) : [docs/api-editeurs.md](docs/api-editeurs.md).

Formats pris en charge (manga, manhwa/webtoon en bandes découpées en tranches, manhua, comics), sens de lecture et décompte du quota par tranche : [docs/formats.md](docs/formats.md).

## Paiement (Stripe, mode test)

Abonnements mensuel et annuel (Stripe Checkout, mode `subscription`) et packs de crédits (mode `payment`). **Prix de test uniquement** ; montants et volumes ne sont jamais en dur : les prix vivent dans Stripe (identifiants en variables d'environnement), les pages par période dans `PLANS` et les crédits par pack dans `CREDIT_PACKS` (`packages/shared/src/plans.ts`). Le site n'affiche aucun prix (« tarifs à venir »).

Architecture : interface `PaymentProvider` (`apps/api/src/services/payments/`) avec l'implémentation Stripe (SDK officiel `stripe`) et un `FakePaymentProvider` pour les tests ; `BillingService` (`services/billing.ts`) crée les sessions et applique les événements ; migration `004_billing.sql` (`billing_accounts` : client, abonnement, statut, période ; `billing_events` : événements traités).

Routes :
- `POST /billing/checkout` (authentifiée) `{ kind: "monthly" | "annual" }` ou `{ kind: "credits", pack: "<id de CREDIT_PACKS>" }` : crée une Checkout Session (client Stripe créé puis lié à l'utilisateur, `metadata.userId`) et renvoie `{ url }`. Le client ne choisit ni prix ni quantité. 409 `ALREADY_SUBSCRIBED` si un abonnement est actif.
- `POST /billing/portal` : portail client Stripe (404 sans paiement préalable). `GET /billing/status` : plan, crédits, abonnement, ce qui est achetable.
- `POST /billing/webhook` : corps brut, signature vérifiée (`stripe.webhooks.constructEvent`, 400 sinon), sans rate limiting. Idempotent (table `billing_events`, y compris une session de paiement signalée par deux événements). Gère `checkout.session.completed` / `async_payment_succeeded` (crédits du pack ajoutés ; plan activé), `customer.subscription.created|updated|deleted` (plan selon le prix ; retour à `free` à la fin), `invoice.payment_failed` (statut `past_due`, plan conservé pendant la relance). Les événements en retard sont ignorés (horodatage `created`).
- Sans configuration : 503 `PAYMENTS_DISABLED` (webhook compris). Aucune donnée de carte ne transite par l'API ni n'est journalisée (identifiants Stripe uniquement).

Tester en mode test quand les clés arriveront :
1. Dans le tableau de bord Stripe (mode test), créer les produits/prix (récurrent mensuel, récurrent annuel, un prix ponctuel par pack) et reporter les `price_…` dans `.env` avec `STRIPE_SECRET_KEY=sk_test_…` et `SITE_URL=http://localhost:4321`.
2. `stripe listen --forward-to localhost:3000/billing/webhook` affiche le secret `whsec_…` à mettre dans `STRIPE_WEBHOOK_SECRET`, puis lancer l'API (`SITE_ORIGINS=http://localhost:4321`) et le site (`PUBLIC_API_URL=http://localhost:3000`).
3. Depuis la page compte, payer avec la carte de test `4242 4242 4242 4242` (date future, CVC quelconque) ; `stripe trigger invoice.payment_failed` ou le portail permettent de tester échecs et résiliation.

Tests : `apps/api/test/billing.test.ts` (provider factice, VRAIES signatures générées avec `stripe.webhooks.generateTestHeaderString`, parcours abonnement et pack complets, rejeu sans double crédit) et `apps/api/test-integration/billing.it.test.ts` (concurrence Postgres) ; aucun réseau n'est nécessaire. La suppression du compte (`DELETE /me`) annule d’abord l’abonnement actif chez Stripe (502 `PAYMENT_PROVIDER_ERROR` et rien de supprimé en cas d’échec) ; les webhooks reçus ensuite pour un client supprimé sont ignorés (200). Limites : pas de remboursement ni de facturation fiscale ; la reprise d'un événement après plantage brutal du serveur (entre réclamation et effet) repose sur le rejeu manuel depuis Stripe.

## Workflow traducteur → correcteur et historique

Une série est partagée par son **propriétaire** avec d'autres comptes, invités par email avec un rôle `translator` ou `proofreader`. Tout le contrôle d'accès est côté serveur (`apps/api/src/services/access.ts`), règles métier partagées dans `packages/shared/src/workflow.ts` (réutilisées par l'extension).

| Action | Propriétaire | Traducteur | Correcteur | Non-membre |
|---|---|---|---|---|
| Lire série, mémoire, pages, historique | oui | oui | oui | 404 |
| Modifier glossaire, personnages, expressions ; traduire avec `seriesId` | oui | oui | 403 | 404 |
| Renommer ou supprimer la série, inviter, retirer un membre | oui | 403 | 403 | 404 |
| Quitter la série (`DELETE .../members/:userId` sur soi-même) | n/a | oui | oui | 404 |
| Créer / modifier le texte d'une page | tant que non approuvée | brouillon ou changements demandés | pendant la relecture seulement | 404 |
| Soumettre en relecture | oui | oui | 403 | 404 |
| Demander des changements (commentaire obligatoire), approuver | oui | 403 | oui | 404 |
| Commenter | oui | oui | oui | 404 |

Statuts d'une page de travail : `draft` → `in_review` → `changes_requested` (→ `in_review` après correction) ou `approved` (verrouillée). Une transition invalide est refusée en **409**, un rôle sans droit en **403**. Les écritures sont atomiques (page + événements d'historique dans une transaction, contrôle du statut attendu).

**Concurrence** : chaque page porte un numéro de `version` (incrémenté à chaque écriture, transitions comprises). `PUT .../pages/:pageIndex` doit renvoyer la `version` lue (400 `VERSION_REQUIRED` sinon, absente seulement à la création) ; si la page a changé entre-temps, 409 `STALE_PAGE` et rien n'est écrit ni historisé. `DELETE /me` est atomique côté Postgres (séries possédées et compte dans une seule transaction).

Routes (toutes authentifiées et rate limitées, `:id` = série) :

- Membres : `GET /series/:id/members` (emails visibles du seul propriétaire), `POST /series/:id/members` `{ email, role }` (propriétaire ; 404 `USER_NOT_FOUND` si l'email n'a pas de compte, 20 requêtes/min ; ré-inviter change le rôle), `DELETE /series/:id/members/:userId`. `GET /series` et `GET /series/:id` renvoient aussi `role`.
- Pages : `GET /series/:id/chapters/:chapterId/pages[/:pageIndex]`, `PUT .../pages/:pageIndex` `{ bubbles: [{ sourceText, translatedText }], comment? }` (liste complète des bulles ; le texte d'origine d'une bulle existante est immuable), `POST .../pages/:pageIndex/submit | request-changes | approve` `{ comment? }`, `POST .../pages/:pageIndex/comments` `{ text, bubbleIndex? }`.
- Historique : `GET .../pages/:pageIndex/history` et `GET /series/:id/history?chapterId&pageIndex&limit` (du plus ancien au plus récent). Chaque modification de texte de bulle, transition et commentaire est enregistré (auteur, rôle, date, avant/après, statuts, commentaire). Il n'existe aucune route de modification ou de suppression, et un trigger Postgres refuse tout `UPDATE` autre que l'effacement de l'auteur.
- Ces pages de travail sont distinctes de `chapter_pages` (contexte du pipeline) : `/pages/translate` est inchangé.

RGPD : `GET /me/export` ajoute `memberships` et `history` (événements dont l'utilisateur est l'auteur). La suppression du compte retire ses adhésions ; dans les séries des autres, ses événements d'historique restent mais l'auteur est anonymisé (`authorId: null`, `authorLabel: "utilisateur supprimé"`, via `ON DELETE SET NULL`). La suppression d'un propriétaire supprime ses séries avec membres, pages et historique.

**Extension** : dans le mode éditeur, un panneau « Workflow » (visible si l'utilisateur est connecté et a accès à une série) permet de lier l'image à une série / un chapitre / un numéro de page, affiche le statut et le rôle, enregistre ou recharge le texte des bulles et propose Soumettre / Demander des changements / Approuver selon le rôle, avec l'historique. Le lien est mémorisé localement par image. Limites : liaison manuelle (le chapitre n'est pas détecté automatiquement), un seul statut par page, pas de test e2e du panneau (règles et client API couverts par des tests unitaires), pas de notification d'invitation par email.

## Pipeline de traduction (`packages/pipeline`, `@manga/pipeline`)

Détection des bulles → OCR (ja, ko, zh, en) → traduction vers la langue cible (liste fermée, fr/en recommandées) avec contexte du chapitre → nettoyage → lettrage.
Chaque étape est une interface (`BubbleDetector`, `OcrEngine`, `Translator`, `Cleaner`, `Letterer`) ;
`createPipeline(config)` assemble :

- **fake** (défaut sans clé) : adaptateurs déterministes, pour tests et développement ;
- **réel** (clé `ANTHROPIC_API_KEY` ou `mode: 'real'`) : `AnthropicVisionAdapter` (détection + OCR en un appel vision) et
  `AnthropicTranslator`, modèle `claude-sonnet-5-5`, sorties JSON validées par zod (une sortie malformée lève `PipelineOutputError`).
  La clé reste côté serveur. Le callback `onCost` reçoit `{ provider, model, inputUnits, outputUnits, costMicroEur }`,
  à brancher sur `AiCostService.record` (en ajoutant `userId`). Les coûts viennent d'une table par modèle en USD
  (`MODEL_PRICES_USD`, grille officielle Anthropic relevée le 2026-12-09 : `claude-sonnet-5-5` 2 $ / 10 $, `claude-haiku-5-5` 0,10 $ / 0,50 $,
  `claude-opus-5-5` 4 $ / 20 $ par million de tokens entrée / sortie), convertie en EUR avec `USD_EUR_RATE` (défaut 0.92, indicatif).
  Un modèle inconnu lève une erreur explicite, sauf surcharge `ANTHROPIC_PRICE_INPUT_USD_PER_MTOK` / `ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK`.
  Voir `docs/costs.md` (recalcul de l'essai réel et estimation Haiku).

  **Routage par palier de langue (carte 266)** : `createPipeline({ targetLang, modelRouting })` choisit le modèle selon le palier
  de la langue cible (`packages/shared/src/languages.ts`) : `recommended` (fr, en) → `ANTHROPIC_MODEL_RECOMMENDED`
  (défaut `claude-sonnet-5-5`), `beta` → `ANTHROPIC_MODEL_BETA` (défaut `claude-haiku-5-5`), pour la vision ET la traduction ;
  `parseModelRouting(env)` (zod) rejette un modèle absent de `MODEL_PRICES_USD` (sauf surcharge de tarif). Le journal des coûts
  enregistre le modèle réellement appelé.

  **Requêtes au modèle** : chaque étape envoie un effort explicite (`output_config.effort`) : `low` pour lire la page et `medium`
  pour traduire vers fr et en, `low` partout pour les langues bêta (`ANTHROPIC_EFFORT_*`). Sans ce réglage, `claude-sonnet-5-5`
  raisonne en `high` avant d'écrire. Ce raisonnement est décompté de `max_tokens` : le plafond est donc large (12 000 tokens, sans
  effet sur le prix), et une réponse coupée est redemandée une fois avec plus de place, jamais avec un périmètre réduit ; si elle est
  encore coupée, les régions déjà écrites en entier sont gardées. Une région illisible n'invalide pas les autres. Les boîtes sont
  demandées en pixels de l'image telle que le modèle la voit (`vision-size.ts`), puis ramenées à la page. Le prompt système porte un
  `cache_control: ephemeral` : les pages suivantes d'un chapitre le relisent à 5 ou 10 % du prix. Aucun `temperature` ni
  `budget_tokens` (refusés par les modèles 5.5).

`processChapter(pages, { targetLang })` traite les pages dans l'ordre et transmet les pages déjà traduites comme contexte ;
`SeriesMemory` est un hook optionnel (implémenté par `SeriesMemoryService` de `@manga/series-memory`, voir plus bas). Le sens de lecture suit la langue
(ja : droite→gauche ; ko, zh, en : gauche→droite ; surchargeable via `readingDirections`).
Le nettoyage et le lettrage sont des no-op par défaut ; `SurfaceCleaner` / `SurfaceLetterer` (adaptateurs opt-in, sur `@manga/lettering`) les remplacent dès qu'on fournit un `RasterBackend` (décodage / ré-encodage de la page).

Fixtures : `packages/pipeline/fixtures/` contient 4 pages créées par le projet, une par langue source
(`page-01-ja`, `page-02-ko`, `page-03-zh`, `page-04-en`, 600×900, ~40 Ko chacune) : vrais kana + kanji, hangul, hanzi
simplifiés et anglais, 3 bulles par page, dialogues banals inventés. Licence CC0 ; police Noto Sans CJK (OFL), voir
`fixtures/LICENSE.md`. `fixtures/pages.json` donne le texte attendu par bulle et par langue source.
Régénération (Chromium via Playwright, paquet `fonts-noto-cjk` installé) :

```bash
npm run fixtures:generate -w @manga/pipeline
# Chromium dans un autre emplacement : CHROMIUM_EXECUTABLE_PATH=/chemin/vers/chrome
```

```bash
npm run pipeline:snapshot -w @manga/pipeline            # fake -> fixtures/results/fake-fr.json (sans clé)
```
`TARGET_LANG=en` pour traduire vers l'anglais. Le mode réel s'active dès qu'une clé est présente dans
l'environnement (`ANTHROPIC_API_KEY`, repli `CLAUDE_API_KEY`) ; la clé n'est jamais écrite ni journalisée.
Options (après `--`) : `--pages page-01-ja,page-04-en` (sous-ensemble), `--target <langue>` (défaut `fr`, repli `TARGET_LANG` ; le palier de la langue choisit le modèle), `--dry-run` (affiche palier, modèle, effort et estimation, sans réseau ni clé), `--model <id>` (force le modèle),
`--max-cost-microeur <n>` (arrêt avant chaque page si le coût cumulé dépasse le plafond), `--base-url <url>`
(force l'API, par ex. si `ANTHROPIC_BASE_URL` est défini ailleurs), `--api-key-from-proxy` (clé factice : le proxy
de l'environnement injecte la vraie). Les relances du SDK sont désactivées (`maxRetries: 0`).

Essai réel avec plafond de coût (1 EUR = 1 000 000 micro-EUR) :

```bash
ANTHROPIC_API_KEY=... npm run pipeline:snapshot -w @manga/pipeline -- \
  --base-url https://api.anthropic.com --max-cost-microeur 200000
# -> fixtures/results/anthropic-fr.json

# langue bêta (Haiku, coût minimal), 1 page, plafond 0,05 EUR :
ANTHROPIC_API_KEY=... npm run pipeline:snapshot -w @manga/pipeline -- \
  --base-url https://api.anthropic.com --target es --pages page-01-ja --max-cost-microeur 50000
# -> fixtures/results/anthropic-es.json (champ `models`)
```
Le fichier de résultats contient, par page : bulles détectées, texte OCR vs attendu (similarité 0..1), traductions,
tokens entrée/sortie et coût en micro-EUR, puis les totaux. Le fichier `anthropic-fr.json` enregistré date de l'ancien tarif provisoire
(41 784 micro-EUR) ; son coût recalculé avec la grille officielle (25 629 micro-EUR) est dans `docs/costs.md`.

## Essai réel de la mémoire de série (`packages/memory-trial`)

Mesure si un terme verrouillé du glossaire reste constant sur 3 chapitres, avec le vrai pipeline (vision + traduction
avec contexte de chapitre) et `@manga/series-memory` (glossaire verrouillé `月影の刃` -> « Lame d'Ombre-Lune », fiches
de Kotetsu — tic verbal « でござる », vouvoiement — et de Mio). Fixtures : `packages/memory-trial/fixtures/` (3 chapitres
japonais de 2 pages, inventés, CC0, police Noto Sans CJK OFL ; voir `LICENSE.md`). Régénération :
`npm run fixtures:generate -w @manga/memory-trial` (Chromium + `fonts-noto-cjk`, comme les fixtures du pipeline).

```bash
# estimation sans réseau ni clé (~12 appels, ~14 000 tokens entrée / ~1 900 sortie, ~0,04 EUR)
npm run memory-trial -w @manga/memory-trial -- --dry-run
# essai réel : une seule passe, sans réessai (maxRetries 0), plafond 1 EUR par défaut
ANTHROPIC_API_KEY=... npm run memory-trial -w @manga/memory-trial -- --base-url https://api.anthropic.com
# -> packages/memory-trial/fixtures/results/memory-trial.json
```

La clé vient uniquement de l'environnement (`ANTHROPIC_API_KEY`, repli `CLAUDE_API_KEY`, ou `--api-key-from-proxy` comme
`pipeline:snapshot`) ; elle n'est jamais écrite ni journalisée, ni dans le JSON. Options : `--model <id>` (défaut :
modèle du palier de `--target`), `--target <langue>` (défaut `fr` ; en langue bêta le verdict de glossaire est « non » : le glossaire verrouillé n'est défini qu'en français), `--base-url <url>`, `--max-cost-microeur <n>` (<= 1 000 000), `--out <fichier>`, `--dry-run`.

Plafond de coût : le script abandonne avant tout appel si l'estimation de l'essai dépasse le plafond, abandonne avant
chaque appel dont le pire coût (entrée estimée + `max_tokens`) ferait dépasser le cumul, et s'arrête dès que le cumul réel
le dépasse. La mémoire est utilisée en rappel seul (pas de correction ni de re-traduction automatique) : le verdict mesure
donc ce que la mémoire apporte au modèle. Le JSON contient, par chapitre, les textes lus, les traductions, tokens et coût
(grille `pricing.ts`), puis un verdict calculé par `ConsistencyChecker` sur les textes réellement lus : terme présent et
rendu à l'identique (casse comprise) dans chaque chapitre, oui/non et liste des écarts ; un chapitre où le terme n'a pas
été lu rend le verdict négatif. Code de sortie : 0 verdict oui, 3 verdict non, 1 erreur ou plafond.
Les tests (`npm test -w @manga/memory-trial`) tournent hors réseau avec un client mocké ; une fois le vrai
`memory-trial.json` commité, ils le rejouent (totaux, tarif, absence de clé, verdict recalculé).

## Extension navigateur (`apps/extension`)

Extension Manifest V3 (Chrome, Brave, Edge, Opera) : traduit une image de la page et affiche le résultat en superposition (Shadow DOM, bulles nettoyées et lettrées dans leur forme, bouton masquer/afficher ; voir « Rendu superposé »). Aucun secret dans l'extension : la clé IA, les quotas et la facturation restent côté API.

```bash
npm install
npm run build -w @manga/extension   # produit apps/extension/dist
```

**Chargement « unpacked »** : `chrome://extensions` (ou `brave://`, `edge://`, `opera://extensions`) → activer le mode développeur → « Charger l'extension non empaquetée » → choisir `apps/extension/dist`.
Notez l'ID affiché, puis lancez l'API avec `EXTENSION_ORIGINS=chrome-extension://<id>` (pour un `fetch` depuis une page de l'extension ; le service worker et la popup passent aussi par leurs host permissions).

**Utilisation** : popup → Paramètres (URL de l'API, défaut : l'URL de production du build, `http://localhost:3000` en développement ; `https` obligatoire hors localhost, l'accès à l'hôte est demandé à l'enregistrement ; à chaque mise à jour, un build de production oublie une URL locale restée enregistrée) → connexion email / mot de passe → langue cible (sélecteur groupé « Recommandées » fr/en puis « Bêta », synchronisé avec le compte via `GET/PATCH /me/preferences`), quota affiché.
- Clic droit sur une image → « Traduire cette image ».
- Popup → « Sélectionner une image de la page » : survol puis clic, ou flèches / Tab puis Entrée au clavier ; Échap annule.
- Popup → « Traduire toute la page » : le **bandeau de lecture** (ci-dessous) prépare tout le chapitre puis rend la page au début, prête à lire. Ensuite, **suivi au défilement** (`MutationObserver`, événements `load` et `scroll`, passage toutes les 2 s) : les images que le site ajoute plus tard sont traduites au fur et à mesure, jamais deux fois ; « Arrêter le suivi » l'interrompt. Code : `translateAll` dans `apps/extension/src/content.ts`.

**Bandeau de lecture** (`reading.ts`, `veil.ts`, `reading-progress.ts` dans `apps/extension/src`) : la page est floutée et bloquée (ni défilement ni clic, les raccourcis du navigateur restent libres) pendant que l'extension parcourt le chapitre pour faire charger les images différées, puis attend leur traduction. Le bandeau affiche le pourcentage, le nombre d'images prêtes et une durée estimée ; à la fin, la page revient à la première image, le bandeau se retire en s'ouvrant et souhaite « Bonne lecture ! ». Le lecteur n'est jamais enfermé :
- bouton « Lire sans attendre » ou Échap : le bandeau se retire, la traduction continue pendant la lecture ;
- une image en échec est laissée en version originale et comptée dans le message final, elle ne bloque pas les autres ;
- sans aucun progrès, le bandeau prévient à 25 s puis se retire seul à 75 s (30 s quand il reste moins de 10 % des images) ;
- un quota épuisé, une clé refusée ou une session expirée arrête tout de suite, avec la raison ; le chapitre déjà traduit reste lisible.
`prefers-reduced-motion` : fond opaque sans flou et fondus simples. Le bandeau vit dans un Shadow DOM, la page n'est pas modifiée. Au plus 250 images par lancement.

**Logo et icônes** : le dessin est décrit une seule fois, dans `apps/extension/src/logo.ts`. Après un changement, `node apps/extension/scripts/render-icons.mjs` (après `npm run build -w @manga/extension`) régénère les icônes de l'extension (16, 32, 48, 128 px), la favicon du site et les icônes de l'application mobile. La version 16 px a son propre tracé, simplifié.

**Épisodes découpés en images empilées** (webtoons des sites officiels : tranches de ~690×1280 posées bord à bord, chargées au défilement) : `apps/extension/src/slices.ts` repère les images empilées (même largeur, écart ≤ 3 px), les regroupe par lots de 4 au plus parmi celles qui sont chargées et qui se suivent, ajoute 40 % de chaque voisine en contexte (une bulle à cheval est lue en entier), assemble le lot sur un canvas puis l'envoie comme une bande (tranches d'envoi jusqu'à 1568 px de haut). Seules les bulles centrées sur les tranches propres du lot sont affichées. Une seule superposition par lot, barre repliée en un bouton « 文 » dans le coin (il tourne pendant la traduction ; l'avancement est dans son info-bulle). Le dernier lot attend sa voisine du dessous 4 s au plus. Les tranches d'envoi d'une bande partent 4 à la fois (`translateStrip({ concurrency })`, 1 par défaut : une tranche ne voit en contexte que celles déjà terminées), 4 images ou lots en même temps, avec un `chapterId` commun à toutes les images d'une même adresse (noms, tutoiement et ton cohérents d'une image à l'autre). Un refus « trop de demandes » est réessayé après 5, 15 puis 40 s, une tranche en échec n'arrête pas les autres, et les lots à l'écran passent en premier, puis ceux juste en dessous. Une traduction est masquée tant que son image n'est pas affichée (image d'attente remise par le site, `src` changé, image cachée ou retirée) et revient avec elle.

**Lecture de l'image** (`apps/extension/src/image-capture.ts`) : attente du chargement (images différées, 8 s au plus), puis `fetch` par le content script, puis canvas, puis service worker ; si le site refuse (CDN sans CORS, protection contre le lien direct), **lecture à l'écran** (`apps/extension/src/screen-capture.ts`) : la page défile, `chrome.tabs.captureVisibleTab` (permission `activeTab`, 2 captures/s au plus) lit chaque morceau visible, les superpositions Lumiraw (et le bandeau de lecture, le temps de chaque prise) sont masquées pendant la lecture, puis la position de défilement est rétablie. Avant d'en arriver là, « Traduire toute la page » demande, au clic, l'accès au seul domaine des images que la page ne peut pas relire (`image-access.ts`) : accepté, les images se lisent directement ; refusé, la lecture à l'écran prend le relais. Jamais d'en-tête `Referer` modifié : on ne contourne pas la protection d'un site. Diagnostic : messages `[Lumiraw]` en `console.debug`.

**Permissions** : `activeTab`, `contextMenus`, `storage`, `scripting` ; `host_permissions` : `http://localhost/*` uniquement ; autres hôtes (https) en `optional_host_permissions`, demandés quand l'URL d'API change, ou au clic sur « Traduire toute la page » pour le domaine des images illisibles depuis la page. Pas de content script permanent : il est injecté à la demande. Le jeton Bearer est stocké dans `chrome.storage.session` (effacé à la fermeture du navigateur), les réglages dans `chrome.storage.local`.

**Calcul hors de la page** (`apps/extension/src/plan-engine.ts`, `src/engine/`) : retrouver et effacer le texte d'origine demande de quelques dixièmes de seconde à plusieurs secondes par page. Un script de contenu ne peut pas créer de worker (il a l'origine du site) ; l'extension pose donc dans la page un cadre invisible (`engine.html`, seule ressource déclarée dans `web_accessible_resources`, à une adresse qui change à chaque session), qui lance un à quatre workers. La page leur envoie ses pixels une fois, puis ses bulles, et reçoit les plans d'effacement (`packages/client-core/src/plan-protocol.ts`) ; peindre et écrire les traductions reste dans la page. Rien ne sort du navigateur. Si le cadre ne démarre pas (site qui le retire, navigation privée), le même calcul se fait dans la page, avec le même résultat au pixel près, mais elle peut se figer quelques secondes. Le cadre est retiré après une minute sans page à traduire.

**Page de test** : `apps/extension/test-page/index.html` (image SVG générée par le projet, libre de droits, aucun scan), à servir en HTTP local, par ex. `npx http-server apps/extension/test-page` ou `python3 -m http.server -d apps/extension/test-page 8080`, puis ouvrir `http://localhost:8080`. Sans `ANTHROPIC_API_KEY`, l'API renvoie les bulles du pipeline factice (le test e2e injecte un pipeline déterministe).

**Tests** : `npm test` (vitest : positionnement de l'overlay, client API avec `fetch` mocké, validation du manifest). E2E Playwright : `npm run e2e` (construit l'extension, lance l'API en mémoire, charge l'extension dans Chromium en mode headless « new », ouvre la page de test et vérifie l'overlay). Prérequis : `npx playwright install chromium` ; avec un Chromium déjà installé : `PW_CHROMIUM_PATH=/chemin/vers/chrome npm run e2e`. Le headless nouveau mode ne demande pas d'écran ; si besoin (autre configuration), préfixer avec `xvfb-run --auto-servernum`. La CI exécute ce job (`e2e-extension`) sous `xvfb-run`.

### Rendu superposé

L'overlay ne colle plus un rectangle blanc sur la bulle : il **efface le texte d'origine dans la forme de la bulle** et y **lettre la traduction**, comme le ferait un lettreur. Cas de référence : la bulle de pensée coréenne à bord hérissé « 이거 심상치 않은데… » (fixture CC0 créée par le projet, `packages/pipeline/fixtures/overlay-ko-thought.png`).

| Original | Avant (rendu brut en rectangle) | Après |
|---|---|---|
| ![Original](docs/overlay-rendering/original.png) | ![Avant : rectangle opaque débordant, capitales génériques, calque « CECI NE SENT PAS BON. »](docs/overlay-rendering/avant.png) | ![Après : bulle nettoyée, texte italique centré dans le contour, « Ça sent pas bon, ça… »](docs/overlay-rendering/apres.png) |

- **Effacement** : l'image d'origine (octets déjà capturés pour l'API) est décodée en `ImageBitmap` ; la couleur de fond est échantillonnée dans la couronne intérieure de la bulle (loin du texte) et seule la forme de la bulle, un peu réduite pour garder le trait, est remplie sur une couche canvas transparente posée sur l'image du site (la page n'est jamais modifiée, « Masquer » retire la couche). Sans image décodable, le fond est supposé blanc.
- **Forme** : contour (`polygon`) fourni par le modèle vision, sinon ellipse inscrite dans la `bbox` (rectangle pour une bulle `narration`).
- **Lettrage** (`@manga/lettering`, `fitInShape`) : recherche dichotomique de la plus grande taille entière pour laquelle chaque ligne tient dans la corde de la forme à sa hauteur, césure aux espaces et après les traits d'union (espaces insécables respectés), lignes équilibrées, bloc centré verticalement et chaque ligne centrée sur sa corde, marges intérieures. Un test vérifie qu'aucun glyphe ne sort de la forme (ellipse, rectangle, contour hérissé).
- **Typographie** : Comic Neue Bold (et Bold Italique pour la pensée) et Bangers (cris et onomatopées), polices libres **SIL OFL 1.1** embarquées dans le script de contenu (`apps/extension/assets/fonts`, licences `OFL-*.txt` copiées dans `dist/fonts`) : ni Google Fonts ni requête distante. Casse naturelle du français ; capitales seulement pour `shout` et `sfx`.
- **Style de bulle** : le champ optionnel `style` (`speech`, `thought`, `shout`, `sfx`, `narration`) est rempli par le modèle vision, transmis au traducteur et renvoyé par l'API avec `polygon` (champs optionnels : les anciennes réponses et les caches locaux restent valides ; la version de cache sans série passe à `no-series-memory:v2`). Elle est passée à `v3` avec les retours à la ligne des fenêtres de statut : une page déjà traduite est retraduite une fois. À incrémenter à chaque changement de consigne (`prompt-version.test.ts` le vérifie).
- **Traduction** : le prompt de l'adaptateur Anthropic impose un français naturel de BD, le registre oral, la ponctuation expressive (`…`, `!?`, `—`) et interdit le calque littéral (« 이거 심상치 않은데… » → « Ça sent pas bon, ça… » et non « Ceci ne sent pas bon. »).
- **Accessibilité** : le texte traduit reste dans le DOM (blocs transparents positionnés sur chaque bulle) pour les lecteurs d'écran ; en cas d'échec du canvas, repli sur un bloc de texte simple.
- **Tests** : `packages/lettering/test/shape.test.ts` (fit, non-débordement, césure, casse), `packages/pipeline/test/anthropic.test.ts` (prompts), et le test e2e « qualité du rendu » (`apps/extension/e2e`) qui vérifie sur un vrai Chromium qu'aucun pixel n'est dessiné hors du contour, que tout le coréen d'origine est recouvert, puis compare la capture à la référence `apps/extension/e2e/__screenshots__/overlay-ko-thought.png` (tolérance 2 % de pixels). Les captures ci-dessus sont régénérées par ce test : `OVERLAY_SHOTS=1 npm run e2e -w @manga/extension` (« avant » = l'ancien overlay rectangulaire rejoué avec le calque littéral). Mise à jour de la référence : `npx playwright test --update-snapshots` dans `apps/extension`.

### Mode éditeur (nettoyage, lettrage, correction manuelle, export PNG)

Après une traduction, le bouton **Mode éditeur** de l'overlay ouvre un onglet de l'extension (`editor.html`) : aperçu canvas de la page localisée, liste des bulles et bouton **Exporter en PNG**. Tout se fait côté client, sans IA ni serveur, à partir de l'image d'origine et des bulles (bbox relatives) déjà renvoyées par l'API ; l'API n'est pas modifiée.

- **Rendu** : aperçu et export PNG utilisent les mêmes fonctions de forme que l'overlay (`renderShapedPage`, `LayerSurface`, polices OFL embarquées) : nettoyage dans le contour de la bulle (polygone détecté, sinon ellipse inscrite) à la couleur de fond échantillonnée, lettrage ajusté à la forme (recherche dichotomique), style par bulle (pensée en italique, cris et onomatopées en capitales). Les pixels d'origine sont lus dans une copie intacte de l'image : un re-rendu ne ré-échantillonne pas un fond déjà nettoyé. Une correction manuelle du texte est relettrée immédiatement ; si elle ne tient pas dans la forme (même à la taille minimale, ou à la taille de police imposée), la bulle est signalée par un message « Texte trop long » lié au champ (`aria-describedby`, `aria-invalid`, région `role=status`) et une bordure rouge. Le cœur est dans `packages/lettering` (`@manga/lettering`, pur TypeScript, sans DOM ni dépendance, testable) ; l'extension fournit la `Surface` canvas 2D ; le pipeline expose `SurfaceCleaner` / `SurfaceLetterer` (implémentations de `Cleaner` / `Letterer`, opt-in, rectangulaires, via un `RasterBackend`) qui ne servent pas à l'éditeur.
- **Édition** : texte traduit modifiable, taille de police par bulle (0 = automatique), position et taille de la bbox par champs numériques (pixels de l'image d'origine), annuler / rétablir (boutons, Ctrl+Z, Ctrl+Y ou Ctrl+Maj+Z), « Rétablir la traduction d'origine ». Navigation clavier complète, contrastes AA, annonces `aria-live`.
- **Export** : `canvas.toBlob` puis téléchargement par lien `download` (aucune permission ajoutée) ; le PNG a les dimensions de l'image d'origine. L'image est récupérée par le service worker (`fetch` → blob → image), ce qui évite un canvas « tainted » sur une image cross-origin ; les hôtes https restent soumis aux permissions d'hôte optionnelles.
- **Persistance locale** : les corrections sont stockées dans `chrome.storage.local`, clé `edits:<SHA-256 de l'URL de l'image>`, et rechargées à la prochaine ouverture de l'éditeur sur la même image.
- **Limites** : le contour suit la bbox (déplacement et mise à l'échelle) mais n'est pas éditable point par point ; pas de texte vertical ; pas de glisser-déposer des bbox (champs numériques) ; les images `blob:` d'une autre origine ne sont pas éditables.

## Mémoire de série (`packages/series-memory`, `@manga/series-memory`)

Guide d'usage, version et politique de partage avec Kalyos Localize : `packages/series-memory/README.md`. Package autonome (zod + `pg`, aucune dépendance à Fastify ni au pipeline) : fiches personnages, glossaire et expressions récurrentes d'une série, réutilisés à chaque traduction pour garder des termes constants d'un chapitre à l'autre. Conçu pour être réutilisé tel quel hors Manga (Kalyos Localize).

- **Modèle** (zod) : `Series`, `Character` (nom source, nom traduit par langue, alias, genre/pronoms, registre tutoiement/vouvoiement, tics verbaux, notes), `GlossaryEntry` (terme source, traduction par langue, catégorie, `locked`, rendus à proscrire `avoid`, notes), `RecurringExpression`.
- **Stockage** : interface `SeriesMemoryStore` ; `InMemorySeriesMemoryStore` et `PostgresSeriesMemoryStore` (requêtes paramétrées). Migration idempotente : `packages/series-memory/migrations/001_series_memory.sql`, applicable via `migrateSeriesMemory(pool)`. Branché dans `apps/api` (routes `/series`, `seriesId` de `/pages/translate`).
- **Rappel** : `SeriesMemoryService.recall` renvoie les entrées présentes dans les textes de la page (exact, insensible à la casse, alias de personnages inclus), bornées par `maxEntries` / `maxChars`, termes verrouillés en premier. Il implémente l'interface `SeriesMemory` du pipeline.
- **Cohérence** : après traduction, `enforce` vérifie que chaque terme du glossaire présent dans la source apparaît sous sa traduction imposée. Terme non verrouillé : avertissement. Terme verrouillé : re-traduction ciblée (via le traducteur) puis, à défaut, remplacement des rendus listés dans `avoid` ; sinon avertissement `unresolved`.
- **Apprentissage** : `learn(texts)` propose des termes candidats (katakana, noms propres répétés) sans rien enregistrer.

```ts
import { createPipeline } from '@manga/pipeline';
import { InMemorySeriesMemoryStore, SeriesMemoryService } from '@manga/series-memory';

const store = new InMemorySeriesMemoryStore();
await store.upsertSeries({ id: 'my-series', name: 'Ma série', sourceLang: 'ja' });
await store.upsertGlossaryEntry({
  seriesId: 'my-series', sourceTerm: '霊力', translations: { fr: 'puissance spirituelle' },
  locked: true, avoid: { fr: ['énergie spirituelle'] },
});
const series = new SeriesMemoryService({ store, seriesId: 'my-series' });
const pipeline = createPipeline({ series }); // ou processChapter(pages, { series, targetLang })
// result.warnings : écarts de cohérence détectés/corrigés par page
```

Critère de fin vérifié par `packages/series-memory/test/criterion.test.ts` : un traducteur volontairement incohérent rend un terme de trois façons sur trois chapitres ; avec la mémoire, le rendu est identique.

## Site vitrine (`apps/site`, `@manga/site`)

Site statique [Astro](https://astro.build) (TypeScript strict, sans traceur, français) : accueil, fonctionnalités, tarifs, téléchargement de l'extension, compte, mentions légales, politique de confidentialité, CGU, CGV et 404. Aucun contenu sous droits n'est hébergé ; les visuels sont des SVG/CSS maison.

```bash
npm run dev -w @manga/site       # serveur de développement (http://localhost:4321)
npm run build -w @manga/site     # build statique dans apps/site/dist
npm run preview -w @manga/site   # prévisualisation du build
npm test -w @manga/site          # unitaires (tarifs depuis PLANS/CREDIT_PACKS, client compte avec fetch mocké)
npm run e2e -w @manga/site       # build + Playwright (+ axe-core) sur le build servi localement
```

Les e2e utilisent `PW_CHROMIUM_PATH` (chemin d'un Chromium préinstallé) à la place du Chromium de Playwright, comme l'extension ; sinon `npx playwright install chromium`.

Deux langues : le français est la langue par défaut (adresses à la racine) ; l'anglais vit sous `/en/` (`/en/`, `/en/features/`, `/en/pricing/`, `/en/download/`, `/en/account/`, `/en/404/`). Les pages sont partagées (`src/views/*.astro`, la langue est une prop) et tout le texte vient des dictionnaires `src/i18n/fr.ts` et `src/i18n/en.ts` (mêmes clés, vérifiées par le typage et par `test/i18n.test.ts`). Chaque page publique porte ses `hreflang` fr / en / x-default et un sélecteur de langue dans l'en-tête qui garde la même page. Les documents juridiques restent en français uniquement (les pages anglaises y renvoient avec la mention « Legal documents are available in French »). Les hébergeurs statiques ne servent en général qu'un `404.html` (français, avec un lien vers l'accueil anglais) ; `/en/404/` est la version anglaise, servie pour `/en/…` par `e2e/serve.mjs` et par tout hébergeur qui permet une 404 par langue.

Variables de build (lues au `astro build`, publiques car embarquées dans le JS client) :

| Variable | Défaut | Rôle |
|---|---|---|
| `PUBLIC_API_URL` | vide (même origine) | URL de base de l'API (sans slash final) appelée par la page compte avec `credentials: 'include'` |
| `PUBLIC_SITE_URL` | absente | URL publique du site, pour les URL canoniques |
| `PUBLIC_BASE_PATH` | absente | Sous-dossier où le site est servi, sans slash final (`/lumiraw`) ; absente = à la racine |
| `PUBLIC_EXTENSION_ZIP_URL` | `/downloads/manga-extension.zip` | lien du bouton « Télécharger le zip » |
| `PUBLIC_CHROME_STORE_URL` / `PUBLIC_EDGE_STORE_URL` | absentes | liens des boutiques ; sans valeur, un bouton « Bientôt disponible » est affiché |

Tarifs : les plans et packs sont lus dans `@manga/shared` ; tous les prix affichent « Prix à venir » (aucun prix n'est inventé). Les textes légaux sont des modèles marqués « À valider juridiquement », avec des placeholders `[Raison sociale]`, `[Adresse]`, `[SIRET]`, `[Hébergeur]`… à compléter avant publication.

Déploiement de production (Vercel) : voir la section « Déploiement » en fin de document. Déploiement générique : publier le contenu de `apps/site/dist` sur n'importe quel hébergement statique (chaque page est un `<dossier>/index.html`, `404.html` à la racine pour la page d'erreur). Aucune configuration propre à un hébergeur. Pour proposer le zip de l'extension, construire `apps/extension` (`npm run build -w @manga/extension`), zipper `apps/extension/dist` et le déposer en `dist/downloads/manga-extension.zip` (ou pointer `PUBLIC_EXTENSION_ZIP_URL`). L'API doit autoriser l'origine du site en CORS avec credentials et un cookie utilisable depuis cette origine (site et API sur le même domaine enregistrable, le cookie de session étant `sameSite: strict`).

## PWA mobile (prototype, `apps/mobile`, `@manga/mobile`)

Prototype d'application web installable (carte 263, option A de [l'étude mobile](docs/etude-application-mobile.md)) : [Vite](https://vite.dev) + TypeScript strict, sans framework. Connexion avec le compte existant (`POST /auth/token`, jeton Bearer), choix d'une image dans la galerie ou à l'appareil photo (`<input type="file" accept="image/*">`), envoi à `POST /pages/translate` (mêmes quotas, crédits et journal des coûts que l'extension), traduction superposée à l'image, langue cible lue sur `GET /me/preferences`. Mention affichée avant tout envoi : « uniquement des images que vous avez le droit de traiter ». Aucune publication sur un store.

```bash
cp apps/mobile/.env.example apps/mobile/.env   # VITE_API_URL
npm install
npm run dev -w @manga/mobile       # http://localhost:5173 (service worker inactif en développement)
npm run build -w @manga/mobile     # apps/mobile/dist (statique, hébergeable partout)
npm run preview -w @manga/mobile   # sert dist/ sur http://127.0.0.1:4322
npm test -w @manga/mobile          # unitaires (logique, session, service worker)
npm run e2e -w @manga/mobile       # build + Playwright (Pixel 7 et iPhone 14 émulés, API simulée, axe-core)
```

| Variable (build) | Défaut | Rôle |
|---|---|---|
| `VITE_API_URL` | `http://localhost:3000` | URL de l'API (https obligatoire hors localhost). Publique, embarquée dans le JS et dans la CSP (`connect-src`). Aucun secret : les clés IA restent côté serveur. |

Points à connaître :

- **CORS** : ajouter l'origine de la PWA (`https://<hôte>`, sans chemin) à `SITE_ORIGINS` de l'API. L'authentification par jeton Bearer ne dépend pas du cookie `sameSite=strict` : la PWA peut être sur un autre domaine que l'API.
- **Réutilisation** : le client d'API, la réduction avant envoi (côté long <= 1568 px, PNG ou WebP), le calcul de disposition et le rendu de l'overlay (`@manga/lettering` via `renderLayer`) sont importés tels quels de `packages/client-core` (`@manga/client-core`, sans dépendance à `chrome.*`, partagé avec l'extension). Seuls l'écran, le service worker et la rastérisation (`OffscreenCanvas`) sont propres à la PWA.
- **Service worker** (`sw.js`, généré au build) : ne met en cache que la coquille de l'application (HTML, JS, CSS, polices, icônes, manifeste). Les images choisies restent en mémoire (URL `blob:`), les réponses de l'API ne sont jamais stockées, aucune page n'est hébergée.
- **Session** : jeton et e-mail dans `sessionStorage` (effacés à la fermeture) ; « Se déconnecter » appelle `POST /auth/logout`.
- **HEIC** (photos d'iPhone) : converties en JPEG via le décodeur du navigateur avant envoi.
- **Limites du prototype** : pas de Web Share Target, pas d'export PNG, pas de mémoire de série ni de choix de chapitre (le lecteur de fichiers n'envoie pas de série), pas de changement de langue cible (à faire sur le compte). Le projet iPhone des e2e est une émulation Chromium, pas du WebKit réel : à valider sur un vrai iPhone avant toute décision.
- **Fichiers que vous possédez** (carte 301) : « Ouvrir un fichier (CBZ, PDF, images) » ou glisser-déposer. CBZ/ZIP (images triées dans l'ordre naturel des noms, [fflate](https://github.com/101arrowz/fflate)), PDF (pages rendues sur canvas par [pdf.js](https://github.com/mozilla/pdf.js), worker servi par le build, compatible CSP) ou plusieurs images. Tout est lu localement ; seule la page que l'on choisit de traduire part à `POST /pages/translate` (mêmes quotas que l'envoi d'une image), rien n'est stocké côté serveur. fflate et pdf.js sont chargés à la demande (`import()`), hors du paquet initial. Limites : 300 pages et 500 Mo par fichier, 1 Go décompressé au plus par archive (comptage des octets réellement produits, donc protection contre les bombes ZIP), 64 Mo par image d'archive ; dossiers, `__MACOSX`, fichiers cachés, chemins `..` ou absolus et entrées non image sont ignorés (on ne lit que des octets, on n'écrit jamais). CBR/RAR : message « Format non pris en charge, convertissez en CBZ ». Lecteur : liste des pages, précédent/suivant, « Traduire cette page », « Traduire tout » (séquentiel, arrêtable, interrompu à l'épuisement du quota), sens de lecture manga / occidental / webtoon (mémorisé, transmis au pipeline). Code : `apps/mobile/src/files/` ; tests : `apps/mobile/test/files*.test.ts` (fixtures CBZ et PDF générées, aucun contenu protégé) et e2e CBZ/PDF/CBR.
- Icônes : `npm run icons -w @manga/mobile` régénère `public/icon-192.png` et `icon-512.png`.

## Déploiement

**Site vitrine en ligne sur le serveur « games »** : https://kalyos.unicorn-geological.ts.net/lumiraw/ (Lumiraw est le projet 2 du portail Kalyos,
https://kalyos.unicorn-geological.ts.net). Site statique seulement, construit par GitHub Actions à chaque push sur `main` (branche `site-games`) : [`deploy/games/README.md`](deploy/games/README.md).

Architecture de production (régions UE) : **Neon** (Postgres managé, Francfort) ← **Render** (API Fastify, Francfort) ← **Vercel** (site statique) et extension navigateur. Chaque service se connecte lui-même au dépôt GitHub depuis son tableau de bord : **aucun workflow GitHub Actions ne déploie** (la CI reste lint, tests, build). Les secrets ne sont jamais committés : ils se saisissent dans les tableaux de bord.

Fichiers de configuration : `render.yaml` (Blueprint Render), `apps/site/vercel.json` (Vercel), `apps/extension/scripts/package.mjs` (zip).

### 1. Neon (base de données)

1. Créer un projet Neon, région **AWS Europe (Frankfurt)** ; Postgres 16 ou plus.
2. Dans « Connection details », relever **deux** URL (toutes deux avec `?sslmode=require`) :
   - **poolée** (hôte `…-pooler…`, PgBouncer en mode transaction) : c'est `DATABASE_URL`, utilisée par l'API (beaucoup de connexions courtes). L'API n'emploie ni instruction préparée nommée ni état de session (son seul verrou, `pg_advisory_xact_lock`, est limité à la transaction) : elle est compatible avec ce mode ;
   - **directe** (hôte sans `-pooler`) : c'est `DATABASE_URL_DIRECT`, utilisée uniquement par `npm run migrate` (DDL et transactions). Si elle est absente, `migrate` retombe sur `DATABASE_URL`.
3. SSL obligatoire : en `NODE_ENV=production`, l'API refuse de démarrer si `DATABASE_URL` (ou `DATABASE_URL_DIRECT`, quand elle est définie) n'a pas `sslmode=require` (ou `verify-ca` / `verify-full`), sauf hôte local. Le pool `pg` lit `sslmode` dans l'URL ; il ne plante pas si Neon coupe une connexion inactive.
4. Les migrations sont appliquées automatiquement à chaque déploiement Render (`preDeployCommand`). Pour une base de test : `DATABASE_URL_DIRECT=… npm run migrate -w @manga/api` (après `npm run build`).

### 2. Render (API)

**Journaux** : en production, l'API écrit des journaux JSON (pino) sur stdout, que Render collecte (onglet Logs). Niveau réglé par `LOG_LEVEL` (défaut `info`). Chaque requête produit un enregistrement minimal : méthode, chemin sans query string, statut, durée et identifiant de requête. Les en-têtes `Authorization`, `X-Api-Key`, `Cookie` et `Set-Cookie` sont masqués (`[Redacted]`), les corps de requête ne sont jamais journalisés et aucune donnée personnelle (e-mail…) n'est écrite. Les erreurs 500 sont journalisées côté serveur avec leur pile ; la réponse client reste générique.

1. Render → New → **Blueprint** → choisir le dépôt GitHub et la branche `main` : Render lit `render.yaml` (service `manga-api`, Node 22, région **Frankfurt**, plan `starter` : `preDeployCommand` n'existe pas sur le plan gratuit).
2. Saisir les variables `sync: false` demandées (tableau ci-dessous).
3. Build : `npm ci --include=dev && npm run build -w @manga/shared -w @manga/lettering -w @manga/pipeline -w @manga/series-memory -w @manga/api` (`--include=dev` car `NODE_ENV=production` omettrait TypeScript). Pré-déploiement : `npm run migrate -w @manga/api`. Démarrage : `node apps/api/dist/server.js`. Santé : `GET /health` (200 `{"status":"ok"}` ; 503 `{"status":"unavailable"}` si la base ne répond pas à `SELECT 1` ; aucun détail dans la réponse).
4. Le serveur écoute sur `PORT` (injecté par Render) et `HOST=0.0.0.0`. Sur `SIGTERM` (chaque déploiement) il arrête d'accepter les requêtes, termine celles en cours, ferme le pool `pg`, puis quitte (garde-fou : 25 s).
5. Domaine : Render → Settings → Custom Domains → `api.<domaine>` (TLS automatique) ; créer le CNAME indiqué chez le registrar.

| Variable (Render) | Valeur | Secret |
|---|---|---|
| `NODE_VERSION` | `22` | non (dans le Blueprint) |
| `NODE_ENV` | `production` | non (dans le Blueprint) |
| `HOST` | `0.0.0.0` | non (dans le Blueprint) |
| `TRUST_PROXY` | `true` : Render est un reverse proxy de confiance (IP réelle pour le rate limiting) | non (dans le Blueprint) |
| `COOKIE_SECURE` | `true` | non (dans le Blueprint) |
| `DATABASE_URL` | URL Neon **poolée**, `?sslmode=require` | oui |
| `DATABASE_URL_DIRECT` | URL Neon **directe**, `?sslmode=require` (migrations) | oui |
| `SESSION_SECRET` | `openssl rand -base64 48` | oui |
| `ANTHROPIC_API_KEY` | clé du pipeline ; absente = pipeline factice | oui |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`, `SITE_URL` | paiement (voir la section « Paiement ») | oui |
| `SITE_ORIGINS` | `https://<domaine>` (origine du site, sans chemin ni `/` final ; plusieurs séparées par des virgules) | non |
| `EXTENSION_ORIGINS` | `chrome-extension://<id de 32 lettres>` (voir étape 4) | non |

Les autres variables (`SESSION_TTL_HOURS`, rate limits, `TERMS_VERSION`, `PIPELINE_TIMEOUT_MS`…) ont des valeurs par défaut, voir « Variables d'environnement ».

### 3. Vercel (site vitrine)

1. Vercel → Add New → Project → importer le dépôt. **Root Directory : `apps/site`** ; laisser activée l'option « Include source files outside of the Root Directory » (monorepo npm workspaces). `apps/site/vercel.json` fournit framework `astro`, `installCommand`, `buildCommand` (construit `@manga/shared`, **l'archive de l'extension**, puis le site) et les en-têtes.
2. Variables d'environnement du projet (Production), lues au build :

| Variable | Valeur |
|---|---|
| `PUBLIC_API_URL` | `https://api.<domaine>` (sans slash final) ; **aussi utilisée comme URL d'API de l'extension** empaquetée (à défaut de `MANGA_API_URL`) |
| `PUBLIC_SITE_URL` | `https://<domaine>` (URL canoniques) |
| `PUBLIC_CHROME_STORE_URL`, `PUBLIC_EDGE_STORE_URL` | liens des boutiques, une fois les fiches publiées |

3. Domaine : Project → Settings → Domains → `<domaine>` (et `www` en redirection).
4. En-têtes (`vercel.json`) : CSP stricte (`default-src 'self'`, `script-src 'self'`, pas de script ni de feuille de style inline (seuls les attributs `style` restent autorisés via `style-src-attr 'unsafe-inline'`) : Astro est configuré en `inlineStylesheets: 'never'` et `assetsInlineLimit: 0`), HSTS 2 ans, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, COOP. Les assets `/_astro/*` sont mis en cache un an (`immutable`, noms hachés). Le site est purement statique : la région des fonctions (`fra1`) ne s'applique pas (CDN mondial) ; aucune fonction serverless n'est utilisée.
5. `connect-src` vaut `'self' https:` pour fonctionner quelle que soit l'URL d'API ; **une fois le domaine connu, restreindre à `'self' https://api.<domaine>`** dans `apps/site/vercel.json` (DÉCISION PROVISOIRE : `vercel.json` est statique et ne peut pas lire `PUBLIC_API_URL`). Les e2e du site rejouent ces en-têtes (`apps/site/e2e/serve.mjs`) et vérifient l'absence de violation CSP.

### 4. Extension

- **Zip** : `npm run package -w @manga/extension` produit `apps/extension/release/manga-extension-<version>.zip` (le contenu de `dist/`, `manifest.json` à la racine). `-- --site` copie aussi l'archive vers `apps/site/public/downloads/manga-extension.zip` (c'est ce que fait le build Vercel). Ces fichiers sont ignorés par git, jamais committés.
- **URL d'API de production** (variable de build `MANGA_API_URL`, sinon `PUBLIC_API_URL`) : https obligatoire hors localhost, origine sans chemin. Elle devient l'URL par défaut de l'extension **et** l'unique `host_permissions` du manifest (aucune demande de permission à l'installation) ; `http://localhost/*` passe en `optional_host_permissions`, avec `https://*/*` et `http://127.0.0.1/*` (un utilisateur peut toujours changer l'URL dans la popup). Sans variable : build de développement (`http://localhost:3000`) et avertissement ; avec `-- --site` (zip publié sur le site), le script échoue au lieu de produire un zip qui viserait localhost. À la mise à jour, un build de production oublie une URL d'API locale enregistrée dans les Paramètres (sinon l'extension resterait sur « Impossible de joindre l'API »).
- **ID de l'extension** : charger le zip (ou `apps/extension/dist`) dans `chrome://extensions`, relever l'ID (32 lettres), le mettre dans `EXTENSION_ORIGINS` côté Render. L'ID n'est stable que si la clé de l'extension l'est : avec le chargement « unpacked », il dépend du chemin ; l'ID définitif est celui attribué par le Chrome Web Store (ou une clé `key` du manifest, à décider à la publication).

### 5. Checklist de mise en service

Voir la section « Mise en service (liste unique pour Erwann) » en tête de ce document : c'est la seule liste à suivre.

## Étude : application mobile

Voir [`docs/etude-application-mobile.md`](docs/etude-application-mobile.md) (carte 196 : faisabilité, options PWA / React Native / extensions mobiles, recommandation et décisions pour Fable).
