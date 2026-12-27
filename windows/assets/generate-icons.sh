#!/usr/bin/env bash
# Renders the Windows icons and MSIX visual assets from assets/icon.svg with headless Chrome.
# The PNGs are committed; rerun this only when the artwork changes.
#   windows/assets/generate-icons.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
svg="$root/assets/icon.svg"
chrome="${CHROME:-$(command -v google-chrome || command -v chromium || command -v chromium-browser)}"
out="$here/msix"
work="$(mktemp -d)"
icons="$work/icons"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out" "$icons"
cp "$svg" "$work/icon.svg"

# render <file> <width> <height> <icon size>
render() {
  local file="$1" w="$2" h="$3" s="$4"
  cat >"$work/page.html" <<EOF
<!doctype html><html><head><style>
html,body{margin:0;width:${w}px;height:${h}px;background:transparent;overflow:hidden}
img{position:absolute;width:${s}px;height:${s}px;left:$(( (w-s)/2 ))px;top:$(( (h-s)/2 ))px}
</style></head><body><img src="icon.svg"></body></html>
EOF
  "$chrome" --headless=new --disable-gpu --no-sandbox --hide-scrollbars --force-device-scale-factor=1 \
    --default-background-color=00000000 --window-size="$w,$h" --screenshot="$file" \
    "file://$work/page.html" >/dev/null 2>&1
}

pct() { python3 -c "import sys;print(max(1,round($1*$2)))"; }

# Sources for Chimebound.ico (full bleed; Windows adds no plate).
for s in 16 20 24 32 40 48 64 128 256; do render "$icons/icon-$s.png" "$s" "$s" "$s"; done

# Square44x44Logo: taskbar, Start list and title bar. Unplated variants keep a small margin.
for s in 16 20 24 30 32 36 40 48 60 64 72 80 96 256; do
  inner=$(pct "$s" 0.92)
  render "$out/Square44x44Logo.targetsize-$s.png" "$s" "$s" "$inner"
  cp "$out/Square44x44Logo.targetsize-$s.png" "$out/Square44x44Logo.targetsize-${s}_altform-unplated.png"
  cp "$out/Square44x44Logo.targetsize-$s.png" "$out/Square44x44Logo.targetsize-${s}_altform-lightunplated.png"
done
for scale in 100 125 150 200 400; do
  s=$(pct 44 "$scale/100"); render "$out/Square44x44Logo.scale-$scale.png" "$s" "$s" "$(pct "$s" 0.92)"
  s=$(pct 50 "$scale/100"); render "$out/StoreLogo.scale-$scale.png" "$s" "$s" "$s"
  s=$(pct 71 "$scale/100"); render "$out/Square71x71Logo.scale-$scale.png" "$s" "$s" "$(pct "$s" 0.62)"
  s=$(pct 150 "$scale/100"); render "$out/Square150x150Logo.scale-$scale.png" "$s" "$s" "$(pct "$s" 0.56)"
  s=$(pct 310 "$scale/100"); render "$out/Square310x310Logo.scale-$scale.png" "$s" "$s" "$(pct "$s" 0.5)"
  w=$(pct 310 "$scale/100"); h=$(pct 150 "$scale/100")
  render "$out/Wide310x150Logo.scale-$scale.png" "$w" "$h" "$(pct "$h" 0.6)"
done

# Multi-resolution ICO for Chimebound.exe (PNG-compressed entries).
python3 - "$icons" "$here/Chimebound.ico" <<'EOF'
import struct, sys, pathlib
src, dst = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
sizes = [16, 20, 24, 32, 40, 48, 64, 256]
images = [(s, (src / f"icon-{s}.png").read_bytes()) for s in sizes]
header = struct.pack("<HHH", 0, 1, len(images))
offset = 6 + 16 * len(images)
entries, blobs = b"", b""
for s, data in images:
    entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset + len(blobs))
    blobs += data
dst.write_bytes(header + entries + blobs)
EOF
echo "Icons written to $out and $here/Chimebound.ico"
