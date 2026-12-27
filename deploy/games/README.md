# Lumiraw sur le serveur « games »

Le site vitrine Lumiraw (`apps/site`, Astro statique) et son API (`apps/api`, Fastify + PostgreSQL) sont servis par le
serveur games, à côté du portail Kalyos :

| Adresse | Rôle |
|---|---|
| https://kalyos.unicorn-geological.ts.net | Kalyos, portail du studio (Lumiraw y est le projet 2) |
| https://kalyos.unicorn-geological.ts.net/lumiraw/ | Site Lumiraw et son API, dans un sous-dossier de Kalyos |
| https://games.unicorn-geological.ts.net:8443 | API des extensions déjà installées ; les pages renvoient à l'adresse du dessus |

Chemin d'une requête :

```
Internet -> Funnel « kalyos » (443)  -> Caddy de Kalyos 127.0.0.1:8796, /lumiraw/* (dépôt Kalyos, deploy/games/jeux/jeux.caddy) -+
Internet -> Funnel « games » (8443) -------------------------------------------------------------------------------------------+
  -> Caddy 127.0.0.1:8790 (lumiraw.caddy), avec ou sans /lumiraw devant :
       /health /auth/* /billing/* /me /me/* /pages/* /series* /v1* /work-pages/*
           -> API, lumiraw-api.service (127.0.0.1:8791) -> PostgreSQL local (base lumiraw)
       le reste -> site statique /srv/lumiraw/site
```

L'API est sur la **même origine** que le site : le site l'appelle sans `PUBLIC_API_URL`, sous `/lumiraw/`, et le cookie de session
(`SameSite=Strict`) fonctionne sans réglage. Aucune route de l'API ne partage de préfixe avec une page du site.

Kalyos, son admin et les jeux ont la même adresse, donc la même origine pour un navigateur. Son Caddy limite Lumiraw à
`/lumiraw/` (appels, scripts, formulaires), ne lui transmet que le cookie `sid` et ne laisse ce cookie valoir que là.

L'extension téléchargeable garde `MANGA_API_URL=https://games.unicorn-geological.ts.net:8443` (`site-games.yml`) : c'est l'adresse
de celles déjà installées, et une adresse d'API n'a pas de sous-dossier. Le port 8443 reste donc ouvert.

Ce que l'API fait ici : comptes (inscription, connexion du site et de l'extension), quotas, mémoire de série, export et
suppression RGPD. Paiement fermé (aucune variable Stripe : 503 `PAYMENTS_DISABLED`, « Prix à venir » sur le site).
Chaque utilisateur traduit avec **sa propre clé Anthropic**, saisie dans l'extension (en-tête `X-Anthropic-Key`, jamais
enregistrée). `ANTHROPIC_API_KEY` dans `/etc/lumiraw-api.env` reste vide : sans clé de l'utilisateur, la traduction est
refusée avec un message clair (400 `ANTHROPIC_KEY_REQUIRED`). Une clé serveur n'y servirait que de repli, à vos frais ;
après l'avoir saisie, `sudo systemctl restart lumiraw-api`.
La mise en service complète ailleurs (Neon, Render, Vercel, Stripe…) reste celle du README principal.

## Build : GitHub Actions, pas le serveur

Le CPU de games (Intel Celeron N2840, sans AVX) plante sur les binaires natifs du build Astro 7
(« Illegal instruction »). Le workflow `.github/workflows/site-games.yml` construit donc le site à chaque push sur
`main` (mêmes étapes que `apps/site/vercel.json`, avec `PUBLIC_SITE_URL=https://kalyos.unicorn-geological.ts.net`,
`PUBLIC_BASE_PATH=/lumiraw`, et `PUBLIC_STUDIO_URL` pour le lien « Un projet du studio Kalyos » du pied de page), contrôle
qu'aucune adresse ne sort de `/lumiraw/` (`apps/site/scripts/verifie-base.mjs`) et pousse le résultat, rangé dans un dossier
`lumiraw/`, sur la branche **`site-games`** (fichiers statiques seulement, réécrite à chaque build : ne pas y travailler).

L'API suit le même principe : `.github/workflows/api-games.yml` construit les paquets utiles à chaque push sur `main`,
les assemble avec leurs `node_modules` de production (`build-api-bundle.sh`, ~90 Mo), essaie le résultat sur une base
Postgres vide **avec un processeur émulé sans AVX** (qemu, modèle Nehalem, dans un conteneur Debian de base :
`smoke-api-sans-avx.sh` puis `smoke-api.sh` : migrations, inscription, connexion de l'extension, quota) puis le publie sur la branche **`api-games`** (réécrite à chaque build : ne pas y
travailler). Sur une pull request qui touche l'API, le même essai tourne sans publication.

## Fichiers sur le serveur

- `/srv/lumiraw/site` : lien vers `releases/<commit de site-games>` (les 3 derniers sont gardés).
- `/etc/caddy/sites/lumiraw.caddy` : ce dossier (en-têtes repris de `apps/site/vercel.json`), importé par
  `/etc/caddy/Caddyfile` (`import sites/*.caddy`).
- `/srv/lumiraw/api` : lien vers `api-releases/<commit de api-games>` (3 gardés) ; `/srv/lumiraw/api.git` : copie
  locale de la branche ; `/srv/lumiraw/backups` : `pg_dump` de la base avant chaque mise à jour (10 gardés) ;
  `/srv/lumiraw/api-failed` : commits refusés (pas réessayés, sauf `--force`).
- `/etc/lumiraw-api.env` (`640 root:lumiraw`, jamais committé) : `DATABASE_URL` (rôle `lumiraw`, mot de passe tiré au
  hasard), `SESSION_SECRET`, `SITE_ORIGINS`, `ANTHROPIC_API_KEY`… écrit par `install-api.sh`.

## Mise à jour

`lumiraw-update.timer` lance `/usr/local/sbin/lumiraw-update` toutes les 2 minutes : si `site-games` a changé, clone,
bascule du lien, vérification, retour arrière si échec. Aucun npm ni build sur le serveur.

`lumiraw-api-update.timer` lance `/usr/local/sbin/lumiraw-api-update` toutes les 2 minutes : si `api-games` a changé,
extraction, `pg_dump`, migrations, bascule du lien, redémarrage de `lumiraw-api`, vérification de `/health`, retour à
la version précédente si échec.

```sh
sudo systemctl start lumiraw-update        # forcer une vérification
sudo /usr/local/sbin/lumiraw-update --force
journalctl -u lumiraw-update
sudo /usr/local/sbin/lumiraw-api-update --force
journalctl -u lumiraw-api -u lumiraw-api-update
```

## Installation (une fois)

```sh
sudo useradd --system --home-dir /srv/lumiraw --create-home --shell /usr/sbin/nologin lumiraw
sudo chmod 755 /srv/lumiraw && sudo install -d -o lumiraw -g lumiraw -m 755 /srv/lumiraw/releases
sudo install -m 755 lumiraw-update /usr/local/sbin/
sudo install -m 644 lumiraw-update.service lumiraw-update.timer /etc/systemd/system/
sudo install -d /etc/caddy/sites && sudo install -m 644 lumiraw.caddy /etc/caddy/sites/
sudo systemctl reload caddy && sudo systemctl daemon-reload && sudo /usr/local/sbin/lumiraw-update --force
sudo systemctl enable --now lumiraw-update.timer
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8790
```

### API (une fois, après le site et après le premier build de `api-games`)

Une seule commande ; elle installe PostgreSQL s'il manque, crée la base et `/etc/lumiraw-api.env`, met l'API en ligne
puis ajoute ses routes à Caddy. Relançable sans risque (base, mot de passe et secret existants gardés) :

```sh
cd "$(mktemp -d)" && git clone -q --depth 1 https://github.com/ErwannL/Manga && sudo bash Manga/deploy/games/install-api.sh
```

### Après un changement de `lumiraw.caddy`

Les mises à jour automatiques ne touchent pas à Caddy. Le script remet la configuration précédente en cas d'échec :

```sh
cd "$(mktemp -d)" && git clone -q --depth 1 -b main https://github.com/ErwannL/Manga && sudo bash Manga/deploy/games/install-caddy.sh
```

Les testeurs qui ont installé une extension d'avant l'API (elle visait `http://localhost:3000`) retéléchargent le zip. Si la popup affiche encore « Impossible de joindre l'API » avec `http://localhost:3000` dans Paramètres › URL de l'API, y mettre `https://games.unicorn-geological.ts.net:8443` puis Enregistrer (ou supprimer l'extension et la réinstaller). Depuis la carte Orqea 386, une mise à jour de l'extension oublie d'elle-même une URL locale enregistrée.
