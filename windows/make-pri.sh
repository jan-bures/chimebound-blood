#!/usr/bin/env bash
# Generate <layout>/resources.pri for an MSIX layout on Linux, using the
# Windows SDK's makepri.exe (NuGet: Microsoft.Windows.SDK.BuildTools) under
# WineHQ (image chimebound-winehq, see toolchain/Dockerfile.winehq).
#
#   ./make-pri.sh <layout-dir> [--lang en-US] [--keep-config]
#
# - Only <layout>/Assets/** is indexed (plus the manifest for the resource map
#   name), so the PRI doesn't list every runtime/ file. Resource names are
#   Files/Assets/<name>, i.e. the manifest's unqualified "Assets\X.png" references
#   resolve to the scale-/targetsize-/altform-qualified candidates.
# - Writes <layout>/resources.pri and build/pri/<layout-name>/resources.pri.xml
#   (makepri dump, detailed) for inspection.
# - The SDK package is downloaded once (pinned version + SHA-256) to build/cache.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD="$HERE/build"
IMAGE="${CB_WINEHQ_IMAGE:-chimebound-winehq}"

# --- pinned SDK build tools ------------------------------------------------------
# 10.0.22621.x is deliberate: makepri from 10.0.26100+ imports SHCORE ordinal 170
# (PathIsNetworkPathW), which is an unimplemented stub in wine (<= 12.0-rc2) and
# aborts "makepri new". 22621 has no SHCORE imports and supports the scale,
# targetsize and altform-(light)unplated qualifiers.
BT_VERSION="10.0.22621.3233"           # nuget package version
BT_SDKDIR="10.0.22621.0"               # bin/<sdk>/x64 inside the package
# sha256 of the .nupkg; matches nuget.org catalog packageHash (SHA512
# AlozSUw/OZxzPX2PDv2tQD0ez9uh1i+AnCUM8jLpYV+YdICXLLVl723+Cz7huVPpRPx28kFC2G5JW3dsmcYh8Q==)
BT_SHA256="333109862e342aa04c217c91ebb2d550d8a5decdcb0a7e8b83f115623c830e0b"
BT_URL="https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.buildtools/${BT_VERSION}/microsoft.windows.sdk.buildtools.${BT_VERSION}.nupkg"
# ---------------------------------------------------------------------------------

usage() { sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
LAYOUT=""; LANG_Q="en-US"; KEEP=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --lang) LANG_Q="$2"; shift 2 ;;
    --keep-config) KEEP=1; shift ;;
    -h|--help) usage ;;
    *) [[ -z "$LAYOUT" ]] || usage; LAYOUT="$1"; shift ;;
  esac
done
[[ -n "$LAYOUT" ]] || usage
LAYOUT="$(cd "$LAYOUT" && pwd)"
[[ -f "$LAYOUT/AppxManifest.xml" ]] || { echo "ERROR: $LAYOUT/AppxManifest.xml missing" >&2; exit 1; }
[[ -d "$LAYOUT/Assets" ]] || { echo "ERROR: $LAYOUT/Assets missing" >&2; exit 1; }

# --- fetch makepri (cached) ---------------------------------------------------------
TOOLS="$BUILD/tools/sdk-buildtools-$BT_VERSION"
NUPKG="$BUILD/cache/microsoft.windows.sdk.buildtools.$BT_VERSION.nupkg"
if [[ ! -f "$TOOLS/.complete" ]]; then
  mkdir -p "$BUILD/cache"
  if [[ ! -f "$NUPKG" ]] || ! echo "$BT_SHA256  $NUPKG" | sha256sum -c --status; then
    echo "Downloading $BT_URL"
    curl -fL --retry 3 -o "$NUPKG.part" "$BT_URL"
    mv "$NUPKG.part" "$NUPKG"
  fi
  echo "$BT_SHA256  $NUPKG" | sha256sum -c -
  rm -rf "$TOOLS"; mkdir -p "$TOOLS"
  python3 - "$NUPKG" "$TOOLS" "bin/$BT_SDKDIR/x64/" <<'PY'
import os, sys, zipfile
z = zipfile.ZipFile(sys.argv[1]); out = sys.argv[2]; pre = sys.argv[3]
for n in z.namelist():
    # makepri.exe is self-contained (system DLL imports only); keep the x64 dir root
    if n.startswith(pre) and "/" not in n[len(pre):] and n.lower().endswith((".exe", ".dll")):
        with open(os.path.join(out, n[len(pre):]), "wb") as f:
            f.write(z.read(n))
PY
  [[ -f "$TOOLS/makepri.exe" ]] || { echo "ERROR: makepri.exe not found in package" >&2; exit 1; }
  touch "$TOOLS/.complete"
fi

# --- stage: only Assets + manifest ---------------------------------------------------
NAME="$(basename "$LAYOUT")"
WORK="$BUILD/pri/$NAME"
rm -rf "$WORK"; mkdir -p "$WORK/stage"
cp "$LAYOUT/AppxManifest.xml" "$WORK/"     # outside the indexed root
cp -r "$LAYOUT/Assets" "$WORK/stage/"
rm -f "$LAYOUT/resources.pri"

run_makepri() {  # args: shell snippet executed in the container (cwd /work, mp = makepri)
  docker run --rm -u 0 \
    -v "$TOOLS:/sdk:ro" -v "$WORK:/work" \
    -e LANG_Q="$LANG_Q" -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
    "$IMAGE" bash -euo pipefail -c '
      mp() { wine "Z:\\sdk\\makepri.exe" "$@" 2>&1 | tr -d "\r\000"; return "${PIPESTATUS[0]}"; }
      cd /work
      trap "chown -R \"$HOST_UID:$HOST_GID\" /work" EXIT
      '"$1"
}

run_makepri 'mp createconfig /cf "Z:\\work\\priconfig.xml" /dq "$LANG_Q" /pv 10.0.0 /o'
# Single (non-bundle) package: drop <packaging> so all scale/language candidates
# stay in the main resources.pri instead of split resource-pack PRIs.
python3 - "$WORK/priconfig.xml" <<'PY'
import re, sys
p = sys.argv[1]; raw = open(p, "rb").read()
enc = "utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig"
s = raw.decode(enc)
s = re.sub(r"\s*<packaging>.*?</packaging>", "", s, flags=re.S)
open(p, "w", encoding="utf-8").write(s.replace('encoding="utf-16"', 'encoding="utf-8"'))
PY
run_makepri '
  mp new /pr "Z:\\work\\stage" /cf "Z:\\work\\priconfig.xml" \
         /mn "Z:\\work\\AppxManifest.xml" /of "Z:\\work\\resources.pri" /o
  mp dump /if "Z:\\work\\resources.pri" /of "Z:\\work\\resources.pri.xml" /dt detailed /o'

cp "$WORK/resources.pri" "$LAYOUT/resources.pri"
[[ "$KEEP" == 1 ]] || rm -rf "$WORK/stage"

# --- summary -------------------------------------------------------------------------
python3 - "$WORK/resources.pri.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
raw = open(sys.argv[1], "rb").read()
for enc in ("utf-8-sig", "utf-16"):
    try:
        root = ET.fromstring(raw.decode(enc)); break
    except Exception:
        root = None
if root is None:
    print("WARNING: could not parse dump"); sys.exit(0)
res = [e for e in root.iter() if e.tag == "NamedResource"]
ncand = sum(1 for e in root.iter() if e.tag == "Candidate")
quals = {}
for q in root.iter("Qualifier"):
    quals.setdefault(q.get("name"), set()).add(q.get("value"))
print(f"resources.pri: {len(res)} named resources, {ncand} candidates")
for k in sorted(quals):
    print(f"  qualifier {k}: {', '.join(sorted(quals[k], key=lambda v: (len(v), v)))}")
for e in res:
    n = e.get("name")
    c = sum(1 for _ in e.iter("Candidate"))
    print(f"  {n}: {c} candidates")
PY
echo "Wrote $LAYOUT/resources.pri ($(stat -c %s "$LAYOUT/resources.pri") bytes); dump: $WORK/resources.pri.xml"
