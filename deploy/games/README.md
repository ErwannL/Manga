# Site Lumiraw sur le serveur « games »

Le site vitrine Lumiraw (`apps/site`, Astro statique) est servi par le serveur games, à côté du portail Kalyos :

| Adresse | Rôle |
|---|---|
| https://games.unicorn-geological.ts.net | Kalyos, portail du studio (Lumiraw y est le projet 2) |
| https://games.unicorn-geological.ts.net:8443 | Site Lumiraw (Funnel Tailscale, port 8443 -> Caddy 127.0.0.1:8790) |

Seul le site statique est hébergé ici. L'API (`apps/api`, Postgres, Stripe, Anthropic) n'est pas déployée sur games :
sans `PUBLIC_API_URL`, les pages compte, essai et paiement affichent leur état « service non configuré ».
La mise en service complète (Neon, Render, Vercel, Stripe…) reste celle du README principal.

## Build : GitHub Actions, pas le serveur

Le CPU de games (Intel Celeron N2840, sans AVX) plante sur les binaires natifs du build Astro 7
(« Illegal instruction »). Le workflow `.github/workflows/site-games.yml` construit donc le site à chaque push sur
`main` (mêmes étapes que `apps/site/vercel.json`, avec `PUBLIC_SITE_URL=https://games.unicorn-geological.ts.net:8443`
et `PUBLIC_STUDIO_URL=https://games.unicorn-geological.ts.net` pour le lien « Un projet du studio Kalyos » du pied
de page) et pousse le résultat sur la branche **`site-games`** (fichiers statiques seulement, réécrite à chaque build :
ne pas y travailler).

## Fichiers sur le serveur

- `/srv/lumiraw/site` : lien vers `releases/<commit de site-games>` (les 3 derniers sont gardés).
- `/etc/caddy/sites/lumiraw.caddy` : ce dossier (en-têtes repris de `apps/site/vercel.json`), importé par
  `/etc/caddy/Caddyfile` (`import sites/*.caddy`).

## Mise à jour

`lumiraw-update.timer` lance `/usr/local/sbin/lumiraw-update` toutes les 2 minutes : si `site-games` a changé, clone,
bascule du lien, vérification, retour arrière si échec. Aucun npm ni build sur le serveur.

```sh
sudo systemctl start lumiraw-update        # forcer une vérification
sudo /usr/local/sbin/lumiraw-update --force
journalctl -u lumiraw-update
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

Limite connue : sans API déployée, le zip de l'extension proposé au téléchargement vise `http://localhost:3000`
(`MANGA_API_URL` absente au build).
