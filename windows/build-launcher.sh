#!/usr/bin/env bash
# Cross-compiles Chimebound.exe with mingw-w64 inside the chimebound-wintools image.
#
#   windows/build-launcher.sh                      # version 1.0.0.0
#   CB_VERSION=1.2.3.0 windows/build-launcher.sh
#
# Output: windows/build/launcher/{Chimebound.exe,WebView2Loader.dll}
set -euo pipefail
WIN="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$WIN/build/launcher"
IMAGE="${CB_WINTOOLS_IMAGE:-chimebound-wintools}"
VERSION="${CB_VERSION:-1.0.0.0}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "CB_VERSION must be a.b.c.d (got '$VERSION')" >&2; exit 1; }
IFS=. read -r V1 V2 V3 V4 <<<"$VERSION"

# Microsoft's WebView2 SDK: one C header and the redistributable loader (BSD license).
SDK_VERSION=1.0.4443.33
SDK_SHA256=a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b
SDK="$WIN/build/webview2-$SDK_VERSION"
if [[ ! -f "$SDK/build/native/include/WebView2.h" ]]; then
  mkdir -p "$SDK"
  curl -fsSL -o "$SDK/sdk.zip" "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$SDK_VERSION/microsoft.web.webview2.$SDK_VERSION.nupkg"
  echo "$SDK_SHA256  $SDK/sdk.zip" | sha256sum -c - >/dev/null || { rm -f "$SDK/sdk.zip"; echo "The WebView2 SDK checksum does not match" >&2; exit 1; }
  (cd "$SDK" && unzip -qo sdk.zip LICENSE.txt build/native/include/WebView2.h build/native/x64/WebView2Loader.dll)
fi
docker image inspect "$IMAGE" >/dev/null 2>&1 || "$WIN/toolchain/build.sh" tools

mkdir -p "$OUT"
cp "$SDK/build/native/x64/WebView2Loader.dll" "$OUT/"
cp "$SDK/LICENSE.txt" "$OUT/WebView2Loader.LICENSE.txt"
docker run --rm -u "$(id -u):$(id -g)" -v "$WIN/launcher:/src:ro" -v "$WIN/assets:/assets:ro" \
  -v "$SDK/build/native/include:/sdk:ro" -v "$OUT:/out" "$IMAGE" bash -euo pipefail -c "
    cd /src
    x86_64-w64-mingw32-windres -O coff -I/src -DCB_ICON='\\\"/assets/Chimebound.ico\\\"' \
      -DCB_VER_MAJOR=$V1 -DCB_VER_MINOR=$V2 -DCB_VER_PATCH=$V3 -DCB_VER_BUILD=$V4 -DCB_VER_STR='\\\"$VERSION\\\"' \
      launcher.rc -o /tmp/launcher.res.o
    x86_64-w64-mingw32-gcc -municode -mwindows -O2 -Wall -Wextra -Wno-missing-field-initializers -std=gnu11 -D_WIN32_WINNT=0x0A00 -DWINVER=0x0A00 \
      -I/src -isystem /sdk main.c /tmp/launcher.res.o -o /out/Chimebound.exe -static -static-libgcc \
      -Wl,--nxcompat -Wl,--dynamicbase -Wl,--high-entropy-va -lole32 -lshell32 -ldwmapi -luuid
    x86_64-w64-mingw32-strip /out/Chimebound.exe"
echo "Built $OUT/Chimebound.exe ($(stat -c %s "$OUT/Chimebound.exe") bytes, version $VERSION)"
