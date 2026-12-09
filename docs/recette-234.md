# Recette indépendante avant mise en service (carte Orqea 234)

Relecture par un relecteur qui n'a pas écrit le code, sur `origin/claude/gallant-babbage-h97rvy` (79f6cd3), branche `feat/234-recette`.
Périmètre : `apps/api`, `apps/extension`, `apps/site`, `packages/*`, contre les règles communes de `CLAUDE.md`.
Aucun appel réseau payant : Stripe et Anthropic n'ont **pas** été appelés (providers factices, vraies signatures de webhook générées localement).

Statuts : **OK** (conforme, preuve citée), **corrigé** (écart trouvé, corrigé avec test), **reporté** (écart assumé, raison donnée).
Les tests `test/recette.test.ts` tournent sur le store mémoire (`npm test`) et sur Postgres réel (`npm run test:integration`) ; `test-integration/recette.it.test.ts` est propre à Postgres.

## 1. Règles communes

| Point | Statut | Preuve |
|---|---|---|
| Contrôle d'accès serveur sur CHAQUE route (401 sans identifiants ; une clé `mk_` n'ouvre pas les routes de session ; une session n'ouvre pas `/v1`) | OK (test ajouté) | `apps/api/test/recette.test.ts` « exige une authentification… » énumère toutes les routes via `onRoute` (liste blanche : health, register, login, token, webhook, openapi) ; `apps/api/src/app.ts:192` (`requireAuth`), `:212` (`requireApiKey`) |
| Rôles propriétaire / traducteur / correcteur, non-membre = 404, rôle insuffisant = 403 | OK | `apps/api/src/services/access.ts:24-42` ; `test/workflow.test.ts:108-171` (matrice non-membre / correcteur / traducteur / propriétaire) ; `routes/pages.ts:88` (traduction avec `seriesId` : niveau `memory`, pas le correcteur) |
| Clés d'API `mk_` : empreinte SHA-256, comparaison à temps constant, révocation, une clé ne gère pas les clés, clé d'un compte supprimé refusée | OK | `services/api-keys.ts:49-65`, `routes/api-keys.ts:21` ; test ajouté « une clé révoquée ou d'un compte supprimé est refusée » |
| Admin | OK (sans objet) | Aucune route ni rôle d'administration n'existe dans le code (le « pilotage » passe par la base et les tableaux de bord) ; la matrice de routes l'atteste |
| Validation zod de toutes les entrées | OK | `packages/shared/src/schemas.ts` (register, login, checkout `.strict()`, translate : mime, base64, taille 8 Mo, signature d'image `routes/pages.ts:19-23`) ; `routes/series.ts:12-20` (`.strict()`, ids jamais pris du client) ; `routes/workflow.ts:29-43` ; `routes/api-keys.ts:15` ; `config.ts` (env) |
| Requêtes SQL paramétrées | OK | Aucune interpolation de valeur dans les `.query(` de `repositories/postgres.ts` ni de `packages/series-memory/src/pg-store.ts` (grep `${` : uniquement des messages d'erreur) |
| Rate limiting des routes sensibles (auth, clés, export/suppression, paiement, traduction) | OK (test ajouté) | `routes/auth.ts:19-62`, `routes/api-keys.ts:24-28`, `routes/me.ts:60,106`, `routes/billing.ts:8`, `routes/pages.ts:75` (60/min/IP) ; `/v1` : limite par clé `app.ts:211-226` ; test « auth, clés d'API, export, suppression, paiement et traduction répondent 429… » (13 routes) |
| Quota bloquant | OK | Verrou de ligne `SELECT … FOR UPDATE` dans une transaction : `repositories/postgres.ts:411-444` |
| Quota bloquant en concurrence (HTTP, Postgres réel) | OK (test ajouté) | Existant : `test/quota.test.ts:41` (N+15 requêtes) et `test-integration/postgres.it.test.ts:83-101` (store). Ajouté : `recette.test.ts` « session ET clé d'API » : 2×(N+10) requêtes simultanées, exactement N + crédits acceptées, crédits à 0 |
| Webhooks Stripe signés | OK | `services/payments/stripe.ts:14` (`constructEvent` sur le corps brut) ; `routes/billing.ts:28-45` ; `test/billing.test.ts:181` (signature absente, fausse, corps modifié → 400, aucun effet) |
| Webhooks Stripe idempotents, y compris en concurrence | OK (test ajouté) | `services/billing.ts:140,194` (`claimEvent`, clé de session) ; `test-integration/billing.it.test.ts:15` ; ajouté : 20 livraisons simultanées du même événement → 1 « processed », 50 crédits une seule fois |
| Aucun secret dans l'extension, le repo, le site | OK | Grep de motifs (`sk-ant-`, `sk_test_`, `sk_live_`, `whsec_`, `price_`, URL Postgres avec mot de passe) : seulement des valeurs factices de tests ; `.env.example` sans valeur ; `.gitignore` exclut `.env*`. Extension : jeton Bearer en `chrome.storage.session` seulement (`apps/extension/src/settings.ts:29-44`), aucune clé IA ; site : aucun secret, CSP stricte (`apps/site/vercel.json`) |
| Aucun secret dans les journaux (redaction pino) | OK | `apps/api/src/app.ts:76-117` (redaction + sérialiseurs minimaux : pas d'en-têtes, de corps, d'IP ni de query string) ; `test/logging.test.ts` ; ajouté : niveau `trace`, une traduction complète, ni mot de passe ni contenu d'image dans les journaux |
| Pages traitées non conservées après la réponse (D6) | OK (test ajouté) | `routes/pages.ts` : l'image n'est que passée au pipeline ; seuls les textes (`chapter_pages.entries`) sont stockés ; `packages/pipeline/src` n'écrit aucun fichier hors CLI de fixtures. Ajouté : `recette.test.ts` (journaux, export, contexte de chapitre) et `test-integration/recette.it.test.ts` « D6 » (dump de TOUTES les tables Postgres : l'image n'y figure pas) |
| Export RGPD complet (toutes les tables) | **corrigé** | Écart : `GET /me/export` omettait les pages de travail du workflow (`work_pages`) et l'état de paiement (`billing_accounts`). Correctif : `routes/me.ts` (`workPages`, `billing`), `repositories/*` (`workflow.listPagesForUser`). Test : `recette.test.ts` « exporte pages de travail… et état de paiement ; jamais de secret » |
| Suppression RGPD complète (toutes les tables) | OK (test ajouté) | `repositories/postgres.ts:305-318` (une transaction). Ajouté : `test-integration/recette.it.test.ts` remplit toutes les tables puis vérifie, table par table (`information_schema`), qu'aucune ligne ne subsiste (hors compte du membre) et qu'aucune table ne contient l'identifiant supprimé ; cas du membre : historique anonymisé |
| Abonnement Stripe annulé à la suppression | OK (test ajouté) | `routes/me.ts:113` → `services/billing.ts:90-100` (502 et rien de supprimé si Stripe échoue) ; `test/billing-deletion.test.ts` ; ajouté : `recette.test.ts` « la suppression annule l'abonnement Stripe… » |
| Mots de passe argon2 | OK | `services/auth.ts:17` (`@node-rs/argon2`, argon2id, paramètres par défaut), temps constant si e-mail inconnu `:22-26` ; jamais exportés (`recette.test.ts`) |
| Sessions sécurisées | OK | Jeton aléatoire 256 bits stocké haché (`services/auth.ts:30-34`) ; cookie `httpOnly`, `secure` en production, `sameSite=strict`, signé (`routes/auth.ts:6-15`) ; expiration testée `test/auth.test.ts:87` ; suppression du compte purge les sessions (cascade) |
| En-têtes de réponse de l'API | **corrigé** | Écart mineur : aucune consigne de cache sur des réponses contenant des données personnelles. Correctif : `app.ts:184` (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`). Test : `recette.test.ts` « en-têtes des réponses de l'API » |

## 2. Interdits

| Point | Statut | Preuve |
|---|---|---|
| Aucun site de scans ciblé (code, textes, marketing) | OK | Grep insensible à la casse sur tout le dépôt (hors `node_modules`) : noms de sites/agrégateurs de scans connus, `scanlation`, `raw(s)`, `scan(s)`, `pirat…`, `webtoon`, concurrents : aucune occurrence ciblante. Seules occurrences de « scan » : mentions négatives (« n'héberge aucun scan », `apps/site/src/pages/index.astro:58`, `confidentialite.astro:41`, `fixtures/LICENSE.md`) ; `raw`/`pirate` = identifiants techniques et noms de tests. Aucune URL de site tiers dans `apps/extension` (hors schéma w3.org SVG et `localhost`) |
| Aucune page sous droits dans le repo ou le site | OK | Seuls binaires versionnés : `packages/pipeline/fixtures/page-*.png` et `packages/memory-trial/fixtures/ch*-p*.png`, générés par code, dialogues inventés, **CC0** (`fixtures/LICENSE.md` des deux dossiers) ; page de test de l'extension = SVG du projet (`apps/extension/test-page`) ; icônes de l'extension générées au build ; aucun fichier image dans `apps/site` |
| Aucune page ni traduction partagée entre utilisateurs | OK | Pas de cache serveur (le seul `WeakMap` du pipeline est par requête : `adapters/anthropic-vision.ts:48`) ; contexte de chapitre scopé `(user, série, chapitre)` : `test/translate.test.ts:225-257` ; le partage dans une série n'existe que par invitation du propriétaire (rôles). Cache #236 : IndexedDB de l'extension seulement, clé = SHA-256 (image, langue, compte, série), aucune image stockée, rien envoyé au serveur, bouton « Vider le cache » (`apps/extension/src/translation-cache.ts`, e2e « cache local ») |

## 3. README de mise en service

| Point | Statut | Preuve |
|---|---|---|
| UNE liste ordonnée pour Erwann (Render `render.yaml` starter, Neon `sslmode`, chaque variable avec l'endroit où trouver la valeur, Stripe test + webhook, Vercel, publication Chrome / Edge / Opera, Brave = boutique Chrome, vérifications) | **corrigé** | Écart : la checklist existante était dispersée (§ Déploiement, tableaux, checklist non ordonnée) et ne couvrait ni le webhook Stripe pas à pas, ni la publication par boutique. Correctif : `README.md` section « Mise en service (liste unique pour Erwann) » (13 étapes), l'ancienne checklist renvoie vers elle. Aucune valeur inventée : montants des prix, informations légales et décision de passage en live sont laissés à Erwann / Fable |
| Écart de déploiement détecté | **corrigé** (documenté) | Le cookie `SameSite=Strict` impose le même domaine enregistrable pour le site et l'API (déjà noté, mis en tête de la liste unique avec la conséquence : pas de `*.vercel.app` + `*.onrender.com`) |

## 4. Écarts reportés (aucun ne bloque la mise en service en mode test)

| # | Point | Statut | Raison |
|---|---|---|---|
| R1 | Client Stripe conservé après suppression du compte (seul l'abonnement est annulé) | reporté | Conservation comptable légale des factures chez Stripe ; à écrire dans la politique de confidentialité (README étape 12) ; supprimer le client exigerait un arbitrage juridique |
| R2 | Sessions expirées jamais purgées de la table `sessions` | reporté | Aucun effet de sécurité (filtre `expires_at > now` à la lecture, `routes`/`postgres.ts:396`) ; croissance lente de la table ; tâche de purge à planifier (P2) |
| R3 | Tentatives de clé d'API invalides non limitées par IP sur `/v1` | reporté | Secret de 256 bits (force brute impossible) ; seul coût : une lecture en base par tentative ; une limite par IP risquerait de bloquer des clients serveur légitimes derrière une même IP |
| R4 | Plafonds anti-abus (100 séries, 2000 entrées, 50 membres) vérifiés sans verrou | reporté | Dépassement borné par la concurrence et limité par le rate limiting ; aucune incidence sur les quotas payants (eux sont atomiques) |
| R5 | Énumération d'e-mails par l'inscription (409) | reporté | Choix d'ergonomie assumé, limité par le rate limiting `AUTH_RATE_LIMIT_*` ; l'invitation d'un membre (404 `USER_NOT_FOUND`) est réservée au propriétaire authentifié |
| R6 | Limiteurs de débit en mémoire du processus (`@fastify/rate-limit` par IP, `KeyRateLimiter` par clé) | reporté | Valable pour une seule instance Render (`render.yaml`) ; avec plusieurs instances il faudra un magasin partagé (Redis) |
| R7 | CSP du site : `connect-src 'self' https:` | reporté | `vercel.json` est statique et le domaine n'est pas connu ; étape 8 de la liste de mise en service |
| R8 | Corps de requête jusqu'à ~11 Mo lus avant le contrôle d'authentification sur `/pages/translate` | reporté | La limite de débit par IP s'applique avant l'analyse du corps ; 60 requêtes/min/IP au plus |
| R9 | Abonnement non encore connu localement (webhook en retard) au moment d'une suppression de compte | reporté | Fenêtre de quelques secondes après un paiement ; l'abonnement orphelin se voit dans Stripe (le webhook suivant est ignoré, compte inconnu) |
| R10 | Pas de lien Opera dédié sur la page de téléchargement | reporté | Fonction optionnelle ; la page renvoie vers le Chrome Web Store ou le zip (README étape 11) |
| R11 | Textes juridiques à compléter (`À compléter`) | reporté | Informations que seul Erwann connaît (éditeur, SIRET, hébergeurs, durées) ; README étape 12 ; marquage « À valider juridiquement » vérifié par l'e2e du site |

## 5. Vérifications exécutées

| Commande | Résultat |
|---|---|
| `npm run lint` | 0 erreur |
| `npm run typecheck` | OK (tous les workspaces) |
| `npm test` | OK ; `@manga/api` : 134 tests (125 + 9 ajoutés) |
| `npm run build` | OK |
| `npm run test:integration` avec Postgres 16 local (`DATABASE_URL_TEST`, comme le job CI `integration-postgres`) | 21 fichiers, 159 tests OK (dont 3 propres à la recette) |
| e2e extension (`playwright test --trace off`, Chromium de `PLAYWRIGHT_BROWSERS_PATH`) | 7/7 |
| e2e site (`playwright test --trace off`) | 14/14 |

Non vérifiable ici (à faire lors de la mise en service, README étape 13) : appels réels Stripe (Checkout, portail, annulation, livraison de webhook), appels réels Anthropic, DNS/TLS, soumission aux boutiques.
