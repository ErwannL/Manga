#!/bin/bash
# Essai de l'API assemblée par build-api-bundle.sh, comme sur le serveur games : migrations sur une base vide,
# démarrage en production, puis le parcours d'un testeur (inscription, connexion de l'extension, quota).
# Usage : deploy/games/smoke-api.sh <dossier assemblé> <DATABASE_URL d'une base jetable>
# NODE_CMD remplace `node` (CI : `qemu-x86_64-static -cpu Nehalem node`, processeur sans AVX comme celui de games).
set -euo pipefail
BUNDLE=$(cd "${1:?usage : smoke-api.sh <dossier> <DATABASE_URL>}" && pwd)
DATABASE_URL=${2:?usage : smoke-api.sh <dossier> <DATABASE_URL>}
NODE_CMD=${NODE_CMD:-node}
PORT=${SMOKE_PORT:-8799}
BASE=http://127.0.0.1:$PORT
EMAIL="essai-$(date +%s)@example.com"
PASSWORD=motdepasse-essai-12

SESSION_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n')
export NODE_ENV=production HOST=127.0.0.1 PORT DATABASE_URL TRUST_PROXY=true COOKIE_SECURE=true SESSION_SECRET \
  SITE_ORIGINS=https://games.unicorn-geological.ts.net:8443 SITE_URL=https://games.unicorn-geological.ts.net:8443
cd "$BUNDLE"

echo "smoke-api : migrations"
$NODE_CMD apps/api/dist/db/migrate.js
echo "smoke-api : migrations rejouées (idempotentes)"
$NODE_CMD apps/api/dist/db/migrate.js

$NODE_CMD apps/api/dist/server.js > "$BUNDLE/smoke-server.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true; wait $server 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do
  curl -sf "$BASE/health" > /dev/null && break
  kill -0 $server 2>/dev/null || { cat "$BUNDLE/smoke-server.log"; echo "smoke-api : le serveur s'est arrêté"; exit 1; }
  sleep 1
done
fail() { echo "smoke-api : ÉCHEC : $1"; cat "$BUNDLE/smoke-server.log"; exit 1; }
expect() { # expect <description> <code attendu> <curl args…>
  local what=$1 want=$2; shift 2
  local got
  got=$(curl -s -o "$BUNDLE/smoke-body" -D "$BUNDLE/smoke-headers" -w '%{http_code}' "$@")
  [ "$got" = "$want" ] || fail "$what : HTTP $got au lieu de $want ($(head -c 300 "$BUNDLE/smoke-body"))"
  echo "smoke-api : $what -> $got"
}
json='content-type: application/json'

expect "santé" 200 "$BASE/health"
expect "sans session, /me répond 401 en JSON" 401 "$BASE/me"
grep -q '"UNAUTHENTICATED"' "$BUNDLE/smoke-body" || fail "/me sans session : corps JSON attendu"
expect "inscription depuis le site" 201 -H "$json" -H 'origin: https://games.unicorn-geological.ts.net:8443' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"acceptTerms\":true}" "$BASE/auth/register"
grep -qi '^set-cookie: .*secure.*' "$BUNDLE/smoke-headers" || fail "cookie de session sans Secure"
grep -qi '^set-cookie: .*samesite=strict' "$BUNDLE/smoke-headers" || fail "cookie de session sans SameSite=Strict"
expect "connexion de l'extension (jeton)" 200 -H "$json" -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/auth/token"
token=$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).token)" "$BUNDLE/smoke-body")
expect "profil avec le jeton" 200 -H "authorization: Bearer $token" "$BASE/me"
expect "quota du plan gratuit" 200 -H "authorization: Bearer $token" "$BASE/me/usage"
grep -q '"pagesPerPeriod"' "$BUNDLE/smoke-body" || fail "/me/usage : quota absent"
expect "paiement non configuré" 503 -H "authorization: Bearer $token" "$BASE/billing/status"
expect "mauvais mot de passe" 401 -H "$json" -d "{\"email\":\"$EMAIL\",\"password\":\"mauvais-mot-de-passe\"}" "$BASE/auth/login"
echo "smoke-api : OK"
