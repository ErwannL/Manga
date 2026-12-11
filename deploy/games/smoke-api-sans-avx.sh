#!/bin/bash
# Lance smoke-api.sh sous un processeur émulé sans AVX (qemu, modèle Nehalem, proche du Celeron N2840 de games).
# À lancer dans un système x86-64 de base (CI : conteneur node:22-bookworm). Sur le runner Ubuntu 26.04, les
# bibliothèques système sont compilées pour x86-64-v3 (AVX2) : Node y planterait sous l'émulation, à tort.
# Usage : smoke-api-sans-avx.sh <dossier assemblé> <DATABASE_URL d'une base jetable>
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
if ! command -v qemu-x86_64-static > /dev/null; then
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-user-static > /dev/null
fi
QEMU="qemu-x86_64-static -cpu Nehalem"

# L'émulation doit vraiment refuser l'AVX, sinon l'essai ne prouverait rien.
tmp=$(mktemp -d)
printf 'int main(void){__asm__ volatile("vxorps %%ymm0,%%ymm0,%%ymm0");return 0;}\n' > "$tmp/avx.c"
gcc -O0 "$tmp/avx.c" -o "$tmp/avx"
if $QEMU "$tmp/avx" 2> /dev/null; then
  echo "smoke-api-sans-avx : qemu accepte l'AVX en mode Nehalem, essai sans valeur"
  exit 1
fi
echo "smoke-api-sans-avx : instruction AVX bien refusée par l'émulation"
$QEMU "$(command -v node)" -e 'process.exit(0)' \
  || { echo "smoke-api-sans-avx : Node ou les bibliothèques de ce système exigent l'AVX (essai à lancer ailleurs)"; exit 1; }

NODE_CMD="$QEMU $(command -v node)" exec "$HERE/smoke-api.sh" "$@"
