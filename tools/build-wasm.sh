#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -n "${BLOOD_ROOT:-}" ]]; then
  export PATH="$BLOOD_ROOT/bin:$PATH"
fi
if [[ -n "${LLVM_ROOT:-}" ]]; then
  export PATH="$LLVM_ROOT/usr/lib/llvm-23/bin:$LLVM_ROOT/bin:$PATH"
  export LD_LIBRARY_PATH="$LLVM_ROOT/usr/lib/x86_64-linux-gnu:$LLVM_ROOT/usr/lib/llvm-23/lib:$LLVM_ROOT/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export BLOOD_CC="${BLOOD_CC:-$LLVM_ROOT/usr/lib/llvm-23/bin/clang-23}"
  export BLOOD_WASM_LD="${BLOOD_WASM_LD:-$LLVM_ROOT/usr/lib/llvm-23/bin/wasm-ld}"
fi

export BLOOD_DB="${BLOOD_DB:-$ROOT_DIR/build/blood-db}"

if ! command -v blood >/dev/null 2>&1; then
  echo "Error: 'blood' compiler not found on PATH (set BLOOD_ROOT or install from https://github.com/anomalyco/blood)." >&2
  exit 1
fi

mkdir -p "$ROOT_DIR/build"

cd "$ROOT_DIR/core"

case "${1:-build}" in
  check)
    blood check
    ;;
  test)
    blood test
    ;;
  lint)
    blood lint
    ;;
  build)
    blood check
    blood build chimebound.root -o "$ROOT_DIR/build/chimebound_core.wasm" --emit cdylib --opt z --target wasm32-unknown-unknown
    if [[ "${2:-}" == "--update-prebuilt" ]]; then
      cp "$ROOT_DIR/build/chimebound_core.wasm" "$ROOT_DIR/prebuilt/chimebound_core.wasm"
    fi
    ls -lh "$ROOT_DIR/build/chimebound_core.wasm"
    ;;
  *)
    echo "Usage: $0 [check|test|lint|build [--update-prebuilt]]" >&2
    exit 1
    ;;
esac
