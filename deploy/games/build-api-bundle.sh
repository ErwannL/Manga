#!/bin/bash
# Assemble l'API Lumiraw prête à tourner sur le serveur games, qui ne construit rien (Celeron sans AVX) :
# dist/ des paquets utiles, migrations SQL, spec OpenAPI et node_modules de production de @manga/api seulement.
# Usage (après `npm ci` et le build des paquets, voir .github/workflows/api-games.yml) :
#   deploy/games/build-api-bundle.sh <dossier de sortie>
# Lancement dans le dossier produit : node apps/api/dist/db/migrate.js, puis node apps/api/dist/server.js.
set -euo pipefail
OUT=${1:?usage : build-api-bundle.sh <dossier de sortie>}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
RUNTIME="packages/shared packages/lettering packages/pipeline packages/series-memory apps/api"

rm -rf "$OUT"
mkdir -p "$OUT"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$OUT/"
# npm ci compare le verrou à tous les workspaces déclarés : leurs package.json suffisent pour ceux qui ne tournent pas.
for ws in $(node -p "require(process.argv[1]).workspaces.join(' ')" "$ROOT/package.json"); do
  mkdir -p "$OUT/$ws"
  cp "$ROOT/$ws/package.json" "$OUT/$ws/"
done
for ws in $RUNTIME; do
  [ -d "$ROOT/$ws/dist" ] || { echo "build-api-bundle : $ws/dist absent (lancer le build d'abord)" >&2; exit 1; }
  cp -r "$ROOT/$ws/dist" "$OUT/$ws/"
done
# Fichiers lus à l'exécution, à côté de dist/ (chemins relatifs à import.meta.url).
cp -r "$ROOT/packages/series-memory/migrations" "$OUT/packages/series-memory/"
cp -r "$ROOT/apps/api/migrations" "$ROOT/apps/api/openapi" "$OUT/apps/api/"

(cd "$OUT" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev --ignore-scripts --no-audit --no-fund -w @manga/api)
git -C "$ROOT" rev-parse HEAD > "$OUT/SOURCE_COMMIT" 2>/dev/null || true
echo "build-api-bundle : $(du -sh "$OUT" | cut -f1) dans $OUT"
