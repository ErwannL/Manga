# Manga — backend

Backend de l'outil d'aide à la traduction de mangas : comptes, plans, quotas de pages, journal des coûts IA.
Monorepo npm workspaces : `packages/shared` (schémas zod et types partagés) et `apps/api` (Fastify).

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

## Scripts (racine)

`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` couvrent tous les workspaces.

## API

- `POST /auth/register` (email, password, `acceptTerms: true`), `POST /auth/login`, `POST /auth/logout`
- `GET /me`, `GET /me/usage` (quota + journal des coûts IA), `GET /me/export` (RGPD), `DELETE /me` (RGPD, confirmation par mot de passe)
- `POST /pages/translate` : stub, renvoie 202, ou 402 `QUOTA_EXCEEDED` quand quota du plan et crédits sont épuisés

Plans : `free`, `monthly`, `annual` (+ packs de crédits), voir `packages/shared/src/plans.ts`.
Les volumes sont provisoires. Sessions : jeton opaque stocké haché (SHA-256), cookie httpOnly, sameSite strict, signé.
Mots de passe : argon2id (`@node-rs/argon2`).
