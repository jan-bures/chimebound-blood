#!/usr/bin/env bash
# Build the docker images used for the Windows packaging toolchain.
#
#   ./build.sh          # chimebound-wintools + chimebound-wine + chimebound-winehq
#   ./build.sh tools    # only chimebound-wintools
#   ./build.sh wine     # only chimebound-wine   (Ubuntu wine 9.0; launcher smoke test)
#   ./build.sh winehq   # only chimebound-winehq (WineHQ devel 11.23; makepri / make-pri.sh)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WHAT="${1:-all}"

if [[ "$WHAT" == all || "$WHAT" == tools ]]; then
  docker build -t chimebound-wintools -f "$HERE/Dockerfile" "$HERE"
fi
if [[ "$WHAT" == all || "$WHAT" == wine ]]; then
  docker build -t chimebound-wine -f "$HERE/Dockerfile.wine" "$HERE"
fi
if [[ "$WHAT" == all || "$WHAT" == winehq ]]; then
  docker build -t chimebound-winehq -f "$HERE/Dockerfile.winehq" "$HERE"
fi
