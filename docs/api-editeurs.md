# API éditeurs et studios (`/v1`)

API HTTP serveur à serveur pour traduire des pages de manga et gérer la mémoire de série (glossaire, personnages,
expressions récurrentes). Spécification complète : `apps/api/openapi/v1.yaml` (OpenAPI 3.1), servie par l'API en
`GET /v1/openapi.json` et `GET /v1/openapi.yaml` (sans clé).

> **Contenus légaux uniquement.** N'envoyez que des pages dont vous détenez les droits (ou une autorisation de
> traduction). **L'API n'héberge aucune page** : les images sont traitées puis écartées, seuls les textes d'un
> chapitre (contexte de traduction) et la mémoire de série sont conservés. Elle ne sert pas à diffuser ni à
> republier des œuvres.

## 1. Obtenir une clé

Une clé appartient à un compte (éditeur, studio) et agit **comme ce compte** : mêmes quota de pages, mêmes
crédits, même journal des coûts, mêmes séries et mêmes rôles.

Les clés se gèrent avec une session du compte (cookie ou jeton Bearer de `POST /auth/token`), jamais avec une clé d'API :

```bash
# Créer (la clé n'est affichée QU'UNE FOIS dans cette réponse)
curl -X POST https://api.exemple.com/me/api-keys \
  -H "Authorization: Bearer $SESSION_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Serveur de production"}'
# -> 201 { "apiKey": { "id": "…", "name": "…", "prefix": "mk_live_ab12…", "createdAt": "…", "lastUsedAt": null, "revokedAt": null },
#          "key": "mk_live_ab12cd34ef56ab78_<secret de 43 caractères>" }

curl https://api.exemple.com/me/api-keys -H "Authorization: Bearer $SESSION_TOKEN"            # liste (sans secret)
curl -X DELETE https://api.exemple.com/me/api-keys/<id> -H "Authorization: Bearer $SESSION_TOKEN"  # révoque (204)
```

- Format : `mk_live_` (production) ou `mk_test_` (autres environnements), puis un identifiant public de 16
  caractères hexadécimaux, `_`, et un secret aléatoire de 32 octets (base64url). Seule l'empreinte SHA-256 est
  stockée : un secret perdu ne peut pas être relu, il faut en créer un nouveau.
- 10 clés actives au maximum par compte (`403 API_KEY_LIMIT`) ; révoquer en libère une. La révocation est immédiate.
- `lastUsedAt` indique la dernière utilisation (précision d'environ une minute).

## 2. Authentification

```
Authorization: Bearer mk_live_…
```
ou `X-Api-Key: mk_live_…`. Ne mettez jamais la clé dans une URL. Une clé absente, invalide ou révoquée donne
`401 INVALID_API_KEY` (message générique).

## 3. Endpoints

| Méthode | Chemin | Rôle |
|---|---|---|
| POST | `/v1/pages/translate` | Traduit une page |
| GET | `/v1/usage` | Quota, coût total et derniers appels journalisés |
| GET, POST | `/v1/series` | Liste, crée (100 séries max) |
| GET, PUT, DELETE | `/v1/series/{id}` | Détail, mise à jour, suppression (propriétaire) |
| GET, POST | `/v1/series/{id}/characters`, `/glossary`, `/expressions` | Mémoire de série |
| PUT, DELETE | `/v1/series/{id}/{characters\|glossary\|expressions}/{itemId}` | Modifie, supprime une entrée |
| GET | `/v1/openapi.json`, `/v1/openapi.yaml` | Spécification |

Le contrôle d'accès est celui de l'application : 404 pour une série qui n'est pas la vôtre, 403 si votre rôle ne
suffit pas.

### Traduire une page

`POST /v1/pages/translate` — corps : `image{mimeType: png|jpeg|webp, data: base64 brut, 8 Mo décodés max}`,
`targetLang` (`fr`|`en`), `sourceLang` (`ja` par défaut), `seriesId?`, `chapterId?`.

- `seriesId` applique la mémoire de série (glossaire verrouillé, personnages) ; la réponse contient alors `warnings`.
- `chapterId` fournit comme contexte les 20 dernières pages déjà traduites du même chapitre : envoyez les pages
  **dans l'ordre de lecture** avec le même `chapterId`.
- La page est décomptée du quota du propriétaire (puis de ses crédits) et **remboursée** en cas d'échec (502).

```bash
curl -X POST https://api.exemple.com/v1/pages/translate \
  -H "Authorization: Bearer $MANGA_API_KEY" -H "Content-Type: application/json" \
  -d "{\"image\":{\"mimeType\":\"image/png\",\"data\":\"$(base64 -w0 page-001.png)\"},\"targetLang\":\"fr\",\"chapterId\":\"vol1-ch1\"}"
```

```js
// Node 22+
import { readFile } from 'node:fs/promises';

const res = await fetch('https://api.exemple.com/v1/pages/translate', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.MANGA_API_KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    image: { mimeType: 'image/png', data: (await readFile('page-001.png')).toString('base64') },
    targetLang: 'fr',
    chapterId: 'vol1-ch1',
  }),
});
if (res.status === 429) throw new Error(`Limite atteinte, réessayer dans ${res.headers.get('retry-after')} s`);
if (!res.ok) throw new Error(`${res.status} ${(await res.json()).error}`);
const { bubbles, quota } = await res.json(); // bbox relatives 0..1, sourceText, translatedText
```

## 4. Quotas et crédits

Une page traduite consomme d'abord le quota du plan du propriétaire de la clé (par mois calendaire UTC), puis ses
crédits. Quand tout est épuisé : `402 QUOTA_EXCEEDED`. `GET /v1/usage` renvoie `quota`, `totalCostMicroEur`
(1 EUR = 1 000 000) et les derniers appels journalisés. Les volumes des plans sont provisoires (voir le README).

## 5. Limites de débit

Le débit est limité **par clé** (pas par adresse IP) : 60 requêtes par fenêtre de 60 s par défaut
(`API_KEY_RATE_LIMIT_MAX`, `API_KEY_RATE_LIMIT_WINDOW_SECONDS`). Chaque réponse authentifiée porte :

- `X-RateLimit-Limit` : requêtes autorisées par fenêtre ;
- `X-RateLimit-Remaining` : requêtes restantes ;
- `X-RateLimit-Reset` : secondes avant la fin de la fenêtre.

Au-delà : `429 RATE_LIMITED` avec `Retry-After` (secondes). Le compteur est tenu en mémoire par instance d'API.

## 6. Erreurs

Corps JSON `{ "error": "<CODE>", "message": "…" }` (+ `issues` pour une validation).

| HTTP | `error` | Cause |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_IMAGE`, `BAD_REQUEST` | Entrée invalide |
| 401 | `INVALID_API_KEY` | Clé absente, invalide ou révoquée |
| 402 | `QUOTA_EXCEEDED` | Quota et crédits épuisés |
| 403 | `FORBIDDEN`, `SERIES_LIMIT`, `SERIES_ENTRY_LIMIT` | Rôle insuffisant, plafond atteint |
| 404 | `NOT_FOUND` | Ressource inexistante ou série non accessible |
| 413 | `IMAGE_TOO_LARGE` | Côté long de l'image supérieur à `MAX_IMAGE_LONG_SIDE_PX` (4096 px par défaut) : réduisez l'image (au-delà d'environ 1568 px, l'IA ne voit pas plus de détail) |
| 409 | `TERM_EXISTS` | Terme de glossaire en doublon |
| 429 | `RATE_LIMITED` | Limite de débit de la clé |
| 502 | `PIPELINE_FAILED` | Traduction indisponible (page remboursée) : réessayer avec un délai croissant |

Les messages d'erreur ne contiennent jamais votre clé ni de détail du fournisseur d'IA.

## 7. CORS

L'API `/v1` est faite pour être appelée **depuis votre serveur** : aucune origine navigateur n'est autorisée par
défaut. Ne placez jamais une clé dans une application web ou mobile. L'opérateur peut, si nécessaire, autoriser
explicitement des origines avec `V1_CORS_ORIGINS` (sans cookies).

## 8. Bonnes pratiques de sécurité

- Stockez la clé dans un gestionnaire de secrets ou une variable d'environnement ; jamais dans le code, un dépôt, un
  front-end ou un journal.
- Une clé par système (production, préproduction, outil interne) et un nom explicite ; révoquez à la moindre fuite
  suspectée puis créez-en une autre. Faites tourner les clés régulièrement.
- Côté Lumiraw, les clés n'apparaissent dans aucun journal (en-têtes `Authorization` et `X-Api-Key` masqués) ni
  message d'erreur. Faites de même dans vos journaux et proxys.
- Gérez le 429 (respectez `Retry-After`) et le 502 (réessai avec délai exponentiel borné) ; ne rejouez pas un 4xx.
- Utilisez HTTPS uniquement.

## 9. Données personnelles

L'export du compte (`GET /me/export`) inclut les métadonnées des clés (nom, préfixe, dates), jamais leur secret.
La suppression du compte supprime ses clés.
