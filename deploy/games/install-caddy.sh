#!/bin/bash
# Installe lumiraw.caddy sur le serveur games (lancé aussi par install-api.sh, étape 6) :
#   cd "$(mktemp -d)" && git clone -q --depth 1 -b main https://github.com/ErwannL/Manga && sudo bash Manga/deploy/games/install-caddy.sh
# Relançable. La configuration précédente est remise si Caddy refuse la nouvelle, ou si le site ou l'API ne répondent plus.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
CADDY_SITE=/etc/caddy/sites/lumiraw.caddy
LOCAL=http://127.0.0.1:8790

die() { echo "install-caddy : $1" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "à lancer avec sudo"
[ -f "$CADDY_SITE" ] || die "$CADDY_SITE absent : installer d'abord le site (README.md, « Installation »)"

avant=$(mktemp)
cp "$CADDY_SITE" "$avant"
retour() { install -m 644 "$avant" "$CADDY_SITE"; systemctl reload caddy || true; die "$1 : configuration précédente remise (journalctl -u caddy -u lumiraw-api -n 30)"; }
install -m 644 "$HERE/lumiraw.caddy" "$CADDY_SITE"
systemctl reload caddy || retour "Caddy refuse la nouvelle configuration"
for page in / /health; do
  code=
  for _ in 1 2 3 4 5; do code=$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$LOCAL$page" || true); [ "$code" != 200 ] || break; sleep 1; done
  [ "$code" = 200 ] || retour "$page répond « $code »"
done
rm "$avant"
echo "install-caddy : le site et l'API Lumiraw répondent."
