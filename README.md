# Manga — backend

Backend de l'outil d'aide à la traduction de mangas : comptes, plans, quotas de pages, journal des coûts IA.
Monorepo npm workspaces : `packages/shared` (schémas zod et types partagés), `packages/pipeline` (pipeline de traduction) et `apps/api` (Fastify).

## Installation

Node 20+ (voir `.nvmrc`).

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
| `DATABASE_URL` | absent | Postgres ; obligatoire si `NODE_ENV=production` |
| `NODE_ENV` | `development` | `development`, `test`, `production` |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | écoute |
| `SESSION_TTL_HOURS` | `336` | durée de session |
| `TRUST_PROXY` | `false` | `true` derrière un reverse proxy de confiance |
| `COOKIE_SECURE` | `true` en production | attribut `Secure` du cookie |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_SECONDS` | `10` / `60` | rate limiting des routes auth |
| `TERMS_VERSION` | `2026-12` | version des CGU enregistrée au consentement |
| `ANTHROPIC_API_KEY` | absent | clé du pipeline de traduction (serveur uniquement) ; absente = pipeline factice |

## Scripts (racine)

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` couvrent tous les workspaces.

## API

- `POST /auth/register` (email, password, `acceptTerms: true`), `POST /auth/login`, `POST /auth/logout`
- `GET /me`, `GET /me/usage` (quota + journal des coûts IA), `GET /me/export` (RGPD), `DELETE /me` (RGPD, confirmation par mot de passe)
- `POST /pages/translate` : stub, renvoie 202, ou 402 `QUOTA_EXCEEDED` quand quota du plan et crédits sont épuisés

Plans : `free`, `monthly`, `annual` (+ packs de crédits), voir `packages/shared/src/plans.ts`.
Les volumes sont provisoires. Sessions : jeton opaque stocké haché (SHA-256), cookie httpOnly, sameSite strict, signé.
Mots de passe : argon2id (`@node-rs/argon2`).

## Pipeline de traduction (`packages/pipeline`, `@manga/pipeline`)

Détection des bulles → OCR (ja, ko, zh, en) → traduction FR/EN avec contexte du chapitre → nettoyage → lettrage.
Chaque étape est une interface (`BubbleDetector`, `OcrEngine`, `Translator`, `Cleaner`, `Letterer`) ;
`createPipeline(config)` assemble :

- **fake** (défaut sans clé) : adaptateurs déterministes, pour tests et développement ;
- **réel** (clé `ANTHROPIC_API_KEY` ou `mode: 'real'`) : `AnthropicVisionAdapter` (détection + OCR en un appel vision) et
  `AnthropicTranslator`, modèle `claude-sonnet-5-5`, sorties JSON validées par zod (une sortie malformée lève `PipelineOutputError`).
  La clé reste côté serveur. Le callback `onCost` reçoit `{ provider, model, inputUnits, outputUnits, costMicroEur }`,
  à brancher sur `AiCostService.record` (en ajoutant `userId`). Les tarifs par défaut (`DEFAULT_PRICING`) sont provisoires.

`processChapter(pages, { targetLang })` traite les pages dans l'ordre et transmet les pages déjà traduites comme contexte ;
`SeriesMemory` est un hook optionnel (interface seule, implémentation ultérieure). Le sens de lecture suit la langue
(ja : droite→gauche ; ko, zh, en : gauche→droite ; surchargeable via `readingDirections`).
Le nettoyage et le lettrage sont des no-op en v1.

Fixtures : `packages/pipeline/fixtures/` contient 3 pages générées par le projet (CC0, voir `fixtures/LICENSE.md`,
régénérables via `npm run fixtures:generate -w @manga/pipeline`).

```bash
npm run pipeline:snapshot -w @manga/pipeline            # fake -> fixtures/results/fake-fr.json
ANTHROPIC_API_KEY=... npm run pipeline:snapshot -w @manga/pipeline   # réel -> fixtures/results/anthropic-fr.json
```
`TARGET_LANG=en` pour traduire vers l'anglais.
