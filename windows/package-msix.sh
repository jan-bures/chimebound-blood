#!/usr/bin/env bash
# Builds the Chimebound MSIX on Linux from dist/chimebound.html. Windows-only tools
# run in Docker (see toolchain/). Outputs go to windows/build/msix/.
#
#   windows/package-msix.sh             # sideload: signed with a self-made test certificate
#   windows/package-msix.sh --store     # Microsoft Store upload: unsigned, identity from store.properties
#   windows/package-msix.sh --all       # both
#
# Env:      CHIMEBOUND_MSIX_VERSION=a.b.c.d  override the package version (default 0.0.<versionCode>.0;
#                                            sideload rebuilds may bump d, the Store needs d=0)
#           CB_IDENTITY=Name                 sideload package name, to install next to the real one for testing
#           CB_PUBLISHER="CN=..."            sideload publisher / certificate subject (default CN=Chimebound Dev)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BUILD="$HERE/build"
OUT="$BUILD/msix"
IMAGE="${CB_WINTOOLS_IMAGE:-chimebound-wintools}"
SIDELOAD_PUBLISHER="${CB_PUBLISHER:-CN=Chimebound Dev}"

modes=()
for arg in "$@"; do
  case "$arg" in
    --store) modes+=(store) ;;
    --sideload) modes+=(sideload) ;;
    --all) modes+=(sideload store) ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option $arg" >&2; exit 2 ;;
  esac
done
[[ ${#modes[@]} -gt 0 ]] || modes=(sideload)

prop() { sed -n "s/^$1=//p" "$HERE/store.properties" | tr -d '\r' | head -n1; }
version_code="$(sed -n 's/.*versionCode[[:space:]]\+\([0-9]\+\).*/\1/p' "$ROOT/android/app/build.gradle" | head -n1)"
VERSION="${CHIMEBOUND_MSIX_VERSION:-0.0.$version_code.0}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "MSIX version must be a.b.c.d (got $VERSION)" >&2; exit 1; }

for mode in "${modes[@]}"; do
  if [[ "$mode" == store && "$VERSION" != *.0 ]]; then
    echo "The Store reserves the last version field; use a.b.c.0 (got $VERSION)." >&2
    exit 1
  fi
  if [[ "$mode" == store && ( -z "$(prop identityName)" || -z "$(prop publisher)" || -z "$(prop publisherDisplayName)" ) ]]; then
    echo "Fill in windows/store.properties from Partner Center before building the Store package." >&2
    exit 1
  fi
done

docker image inspect "$IMAGE" >/dev/null 2>&1 || "$HERE/toolchain/build.sh" tools

GAME="$ROOT/dist/chimebound.html"
[[ -f "$GAME" ]] || { echo "Build the game first: ./tools/build-wasm.sh && node tools/bundle.mjs" >&2; exit 1; }

echo "== Launcher"
CB_VERSION="$VERSION" "$HERE/build-launcher.sh"

mkdir -p "$OUT"
for mode in "${modes[@]}"; do
  if [[ "$mode" == store ]]; then
    name="$(prop identityName)" publisher="$(prop publisher)" display="$(prop publisherDisplayName)"
  else
    name="${CB_IDENTITY:-Chimebound.Sideload}" publisher="$SIDELOAD_PUBLISHER" display="${SIDELOAD_PUBLISHER#CN=}"
  fi
  echo "== Layout ($mode: $name, $publisher)"
  L="$BUILD/layout-$mode"
  rm -rf "$L"
  mkdir -p "$L/game" "$L/Assets"
  cp "$BUILD/launcher/Chimebound.exe" "$BUILD/launcher/WebView2Loader.dll" "$BUILD/launcher/WebView2Loader.LICENSE.txt" "$L/"
  cp "$GAME" "$L/game/index.html"
  cp "$ROOT/shells/native-shell.js" "$L/game/"
  cp "$HERE"/assets/msix/*.png "$L/Assets/"
  xml_escape() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' <<<"$1"; }
  sed -e "s|@IDENTITY_NAME@|$(xml_escape "$name")|" -e "s|@PUBLISHER@|$(xml_escape "$publisher")|" \
      -e "s|@PUBLISHER_DISPLAY_NAME@|$(xml_escape "$display")|" -e "s|@VERSION@|$VERSION|" \
      -e "s|@DISPLAY_NAME@|Chimebound|g" "$HERE/AppxManifest.xml.in" >"$L/AppxManifest.xml"
  if [[ -x "$HERE/make-pri.sh" ]] && "$HERE/make-pri.sh" "$L"; then
    echo "   resources.pri indexes the scaled and taskbar logo variants"
  else
    # Without a resource index Windows loads the plain file names.
    for logo in Square44x44Logo StoreLogo Square71x71Logo Square150x150Logo Square310x310Logo Wide310x150Logo; do
      cp "$L/Assets/$logo.scale-200.png" "$L/Assets/$logo.png"
    done
    echo "   no resources.pri: using the 200% logos as the default images"
  fi

  file="Chimebound_${VERSION}_x64"
  [[ "$mode" == sideload ]] && file="${file}_sideload"
  rm -f "$OUT/$file.msix"
  docker run --rm -u "$(id -u):$(id -g)" -v "$L:/layout:ro" -v "$OUT:/out" "$IMAGE" \
    bash -euo pipefail -c "makemsix pack -d /layout -p /out/$file.unsigned.msix >/dev/null
      rm -rf /tmp/check && makemsix unpack -p /out/$file.unsigned.msix -d /tmp/check -ss >/dev/null"

  if [[ "$mode" == sideload ]]; then
    certs="$BUILD/certs"
    base="$certs/sideload"
    if [[ ! -f "$base.pfx" ]] || ! openssl x509 -in "$base.crt" -noout -subject -nameopt RFC2253 2>/dev/null | grep -qF "${publisher#CN=}"; then
      "$HERE/make-test-cert.sh" "$publisher" "$base" test >/dev/null
    fi
    docker run --rm -u "$(id -u):$(id -g)" -v "$OUT:/out" -v "$certs:/certs:ro" "$IMAGE" \
      bash -euo pipefail -c "osslsigncode sign -pkcs12 /certs/sideload.pfx -pass test -h sha256 \
          -n Chimebound -in /out/$file.unsigned.msix -out /out/$file.msix >/dev/null
        osslsigncode verify -CAfile /certs/sideload.crt -in /out/$file.msix | grep -q 'Signature verification: ok'"
    rm -f "$OUT/$file.unsigned.msix"
    cp "$base.cer" "$OUT/Chimebound-sideload.cer"
    sed -e "s|@MSIX@|$file.msix|" "$HERE/Install-Sideload.ps1.in" >"$OUT/Install-Chimebound.ps1"
    echo "   signed $OUT/$file.msix with the test certificate $OUT/Chimebound-sideload.cer"
  else
    mv "$OUT/$file.unsigned.msix" "$OUT/$file.msix"
    echo "   $OUT/$file.msix is ready to upload in Partner Center (Microsoft signs Store packages)"
  fi
done

(cd "$OUT" && sha256sum ./*.msix >SHA256SUMS)
ls -lh "$OUT"
