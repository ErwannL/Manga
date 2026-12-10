# Site Lumiraw sur le serveur « games »

Le site vitrine Lumiraw (`apps/site`, Astro statique) est servi par le serveur games, à côté du portail Kalyos :

| Adresse | Rôle |
|---|---|
| https://games.unicorn-geological.ts.net | Kalyos, portail du studio (Lumiraw y est le projet 2) |
| https://games.unicorn-geological.ts.net:8443 | Site Lumiraw (Funnel Tailscale, port 8443 -> Caddy 127.0.0.1:8790) |

Seul le site statique est hébergé ici. L'API (`apps/api`, Postgres, Stripe, Anthropic) n'est pas déployée sur games :
sans `PUBLIC_API_URL`, les pages compte, essai et paiement affichent leur état « service non configuré ».
La mise en service complète (Neon, Render, Vercel, Stripe…) reste celle du README principal.

## Fichiers sur le serveur

- `/srv/lumiraw/site` : lien vers `releases/<commit>/dist` (les 3 derniers builds sont gardés).
- `/etc/lumiraw-site.env` (`640 root:lumiraw`) : variables du build,
  `PUBLIC_SITE_URL=https://games.unicorn-geological.ts.net:8443` et `PUBLIC_STUDIO_URL=https://games.unicorn-geological.ts.net`
  (lien « Un projet du studio Kalyos » du pied de page).
- `/etc/caddy/sites/lumiraw.caddy` : ce dossier (en-têtes repris de `apps/site/vercel.json`).

## Mise à jour

`lumiraw-update.timer` lance `/usr/local/sbin/lumiraw-update` toutes les 15 minutes : si `main` a changé, clone,
`npm ci`, build (mêmes étapes que `vercel.json`), bascule du lien, vérification, retour arrière si échec (commit noté
dans `/srv/lumiraw/failed`). Verrou partagé avec Kalyos (`/run/lock/games-build.lock`) : un seul build à la fois.

```sh
sudo systemctl start lumiraw-update        # forcer une vérification
sudo /usr/local/sbin/lumiraw-update --force
journalctl -u lumiraw-update
```

## Installation (une fois)

```sh
sudo useradd --system --home-dir /srv/lumiraw --create-home --shell /usr/sbin/nologin lumiraw
sudo install -d -o lumiraw -g lumiraw /srv/lumiraw/releases
sudo install -m 755 lumiraw-update /usr/local/sbin/
sudo install -m 644 lumiraw-update.service lumiraw-update.timer /etc/systemd/system/
sudo install -d /etc/caddy/sites && sudo install -m 644 lumiraw.caddy /etc/caddy/sites/
# /etc/lumiraw-site.env (640 root:lumiraw), puis :
sudo systemctl reload caddy && sudo systemctl daemon-reload && sudo /usr/local/sbin/lumiraw-update --force
sudo systemctl enable --now lumiraw-update.timer
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8790
```
