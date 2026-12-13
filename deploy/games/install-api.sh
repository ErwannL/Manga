#!/bin/bash
# Installation unique de l'API Lumiraw sur le serveur games, après celle du site (voir README.md) :
#   cd "$(mktemp -d)" && git clone -q --depth 1 https://github.com/ErwannL/Manga && sudo bash Manga/deploy/games/install-api.sh
# PostgreSQL local, base et rôle `lumiraw`, /etc/lumiraw-api.env (mot de passe et secret de session tirés au hasard,
# jamais affichés), service lumiraw-api, mises à jour depuis la branche api-games, routes de l'API dans Caddy.
# Relançable : une base, un mot de passe ou un secret déjà en place sont gardés.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=/etc/lumiraw-api.env
SITE_ORIGIN=https://games.unicorn-geological.ts.net:8443
CADDY_SITE=/etc/caddy/sites/lumiraw.caddy

die() { echo "install-api : $1" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "à lancer avec sudo"
[ -x /usr/bin/node ] || die "/usr/bin/node introuvable"
major=$(/usr/bin/node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 22 ] || die "Node $major installé : il faut Node 22 ou plus"
id lumiraw > /dev/null 2>&1 || die "utilisateur lumiraw absent : installer d'abord le site (README.md, « Installation »)"
[ -f "$CADDY_SITE" ] || die "$CADDY_SITE absent : installer d'abord le site (README.md, « Installation »)"

echo "1/6 PostgreSQL"
if ! dpkg -s postgresql > /dev/null 2>&1; then
  command -v apt-get > /dev/null || die "apt-get introuvable : installer PostgreSQL (14 ou plus) à la main puis relancer"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql
fi
systemctl enable --now postgresql
for _ in $(seq 1 30); do runuser -u postgres -- pg_isready -q && break; sleep 1; done
psql_admin() { runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qAt "$@"; }
PG_PORT=$(psql_admin -c 'SHOW port')

echo "2/6 Base et rôle lumiraw"
if [ -f "$ENV_FILE" ]; then
  DB_PASSWORD=$(sed -n 's#^DATABASE_URL=postgres://lumiraw:\([^@]*\)@.*#\1#p' "$ENV_FILE")
  [ -n "$DB_PASSWORD" ] || die "$ENV_FILE existe mais sa DATABASE_URL n'est pas celle attendue : la corriger ou la retirer"
else
  DB_PASSWORD=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi
# Le mot de passe passe par l'entrée standard, jamais par la ligne de commande (visible dans ps).
if [ "$(psql_admin -c "SELECT 1 FROM pg_roles WHERE rolname = 'lumiraw'")" = 1 ]; then
  printf "ALTER ROLE lumiraw WITH LOGIN PASSWORD '%s';\n" "$DB_PASSWORD" | psql_admin
else
  printf "CREATE ROLE lumiraw WITH LOGIN PASSWORD '%s';\n" "$DB_PASSWORD" | psql_admin
fi
[ "$(psql_admin -c "SELECT 1 FROM pg_database WHERE datname = 'lumiraw'")" = 1 ] || runuser -u postgres -- createdb -O lumiraw lumiraw

echo "3/6 Variables ($ENV_FILE)"
if [ -f "$ENV_FILE" ]; then
  echo "  déjà présent : gardé tel quel"
else
  umask 027
  cat > "$ENV_FILE.new" << EOF
# Variables de l'API Lumiraw (lumiraw-api.service), écrites par install-api.sh. Ne jamais committer ce fichier.
NODE_ENV=production
HOST=127.0.0.1
PORT=8791
DATABASE_URL=postgres://lumiraw:$DB_PASSWORD@127.0.0.1:$PG_PORT/lumiraw
SESSION_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n')
TRUST_PROXY=true
COOKIE_SECURE=true
SITE_ORIGINS=$SITE_ORIGIN
SITE_URL=$SITE_ORIGIN
# Clé serveur de repli, à vos frais. Vide (recommandé) : chaque utilisateur traduit avec sa propre clé, saisie dans l'extension.
# Après l'avoir saisie : sudo systemctl restart lumiraw-api
ANTHROPIC_API_KEY=
EOF
  chown root:lumiraw "$ENV_FILE.new"
  chmod 640 "$ENV_FILE.new"
  mv "$ENV_FILE.new" "$ENV_FILE"
  umask 022
fi

echo "4/6 Service et mises à jour"
install -m 755 "$HERE/lumiraw-api-update" /usr/local/sbin/
install -m 644 "$HERE/lumiraw-api.service" "$HERE/lumiraw-api-update.service" "$HERE/lumiraw-api-update.timer" /etc/systemd/system/
install -d -o lumiraw -g lumiraw -m 750 /srv/lumiraw/api-releases /srv/lumiraw/backups
systemctl daemon-reload
systemctl enable lumiraw-api lumiraw-api-update.timer

echo "5/6 Première mise en ligne (branche api-games)"
/usr/local/sbin/lumiraw-api-update --force
systemctl start lumiraw-api-update.timer

echo "6/6 Routes de l'API dans Caddy"
cp "$CADDY_SITE" "$CADDY_SITE.avant-api"
install -m 644 "$HERE/lumiraw.caddy" "$CADDY_SITE"
# Caddy garde sa configuration en cours si la nouvelle est refusée : on remet alors l'ancienne sur le disque.
if ! systemctl reload caddy; then
  mv "$CADDY_SITE.avant-api" "$CADDY_SITE"
  die "configuration Caddy refusée, ancienne remise en place (journalctl -u caddy pour le détail)"
fi
sleep 2
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8790/health)
[ "$code" = 200 ] || die "l'API ne répond pas derrière Caddy (HTTP $code) : journalctl -u lumiraw-api -u caddy"
echo "install-api : API en ligne sur $SITE_ORIGIN (comptes ouverts, paiement fermé, chaque utilisateur traduit avec sa propre clé Anthropic)."
