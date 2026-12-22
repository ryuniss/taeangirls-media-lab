#!/usr/bin/env bash
# Build the offline package for the three iMacs from the committed files.
#
#   scripts/build-package.sh <media-dir> <out.zip>
#
#   media-dir  folder holding left/ center/ right/ finale/ (the videos are not in git)
#
# Needs internet once, to fetch Node.js for both Mac chip types.
set -euo pipefail
MEDIA="$(cd "${1:?usage: build-package.sh <media-dir> <out.zip>}" && pwd)"
OUT="$(cd "$(dirname "${2:?usage: build-package.sh <media-dir> <out.zip>}")" && pwd)/$(basename "$2")"
cd "$(dirname "$0")/.."
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
PKG="$WORK/exhibition"; mkdir -p "$PKG/runtime" "$WORK/node"

git archive HEAD | tar -x -C "$PKG"
rm -rf "$PKG/.github" "$PKG/.gitignore"
(cd "$MEDIA" && find . -name '*.mp4' ! -name '._*' -print0 | tar -c --null -T -) | tar -x -C "$PKG/media"
(cd "$PKG" && npm ci --omit=dev --silent)

DIST=https://nodejs.org/dist/latest-v22.x
curl -fsS "$DIST/SHASUMS256.txt" -o "$WORK/node/SHASUMS256.txt"
for pair in arm64:arm64 x64:x86_64; do       # Node's name : the name `uname -m` gives
  tarball="$(grep -o "node-v[0-9.]*-darwin-${pair%%:*}\.tar\.gz" "$WORK/node/SHASUMS256.txt" | head -1)"
  curl -fsS "$DIST/$tarball" -o "$WORK/node/$tarball"
  (cd "$WORK/node" && grep " $tarball\$" SHASUMS256.txt | shasum -a 256 -c -)
  tar -xzf "$WORK/node/$tarball" -C "$WORK/node"
  cp "$WORK/node/${tarball%.tar.gz}/bin/node" "$PKG/runtime/node-${pair##*:}"
  cp "$WORK/node/${tarball%.tar.gz}/LICENSE" "$PKG/runtime/NODE_LICENSE"
done
chmod +x "$PKG"/runtime/node-* "$PKG"/*.command "$PKG"/scripts/macos/*.command

# Python's zipfile marks Korean names as UTF-8 and keeps the executable bits.
rm -f "$OUT"
python3 - "$PKG" "$OUT" <<'PY'
import os, sys, zipfile
root, out = sys.argv[1:]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for d, dirs, files in os.walk(root):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(d, f)
            if not os.path.islink(p):
                z.write(p, os.path.relpath(p, os.path.dirname(root)))
PY
ls -lh "$OUT"
