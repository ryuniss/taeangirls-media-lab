#!/usr/bin/env bash
# Split the finale master into three 1920x1080 segments (left / center / right).
#
#   scripts/split-finale.sh <master.mp4> [bezel_px] [out_dir]
#
#   master.mp4  5760x1080 (no bezel compensation)   -> bezel_px = 0 (default)
#               (5760 + 2*B)x1080 rendered WITH bezel gaps -> bezel_px = B
#               (the B-pixel columns that would fall behind the bezels are dropped,
#                so lines continue naturally across the physical gap)
#   out_dir     default: media/finale
#
# Output: finale_left.mp4, finale_center.mp4 (WITH audio), finale_right.mp4 (no audio)
# Encoding: H.264 High, yuv420p, constant frame rate, 1s GOP, +faststart
# -> fast, accurate seeking for late-join and drift correction on older Intel iMacs.
set -euo pipefail

MASTER="${1:?usage: split-finale.sh <master.mp4> [bezel_px] [out_dir]}"
BEZEL="${2:-0}"
OUT="${3:-media/finale}"
mkdir -p "$OUT"

command -v ffmpeg >/dev/null || { echo "ffmpeg not found (brew install ffmpeg)"; exit 1; }
command -v ffprobe >/dev/null || { echo "ffprobe not found"; exit 1; }

W=$(ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0 "$MASTER")
H=$(ffprobe -v error -select_streams v:0 -show_entries stream=height -of csv=p=0 "$MASTER")
FPS=$(ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "$MASTER")
EXPECTED=$((5760 + 2 * BEZEL))
echo "master: ${W}x${H} @ ${FPS}  bezel: ${BEZEL}px"
if [ "$W" != "$EXPECTED" ] || [ "$H" != "1080" ]; then
  echo "WARNING: expected ${EXPECTED}x1080 for bezel=${BEZEL}. Continuing, but check your render settings."
fi

GOP=$(python3 -c "f='$FPS'.split('/'); print(max(1, round(float(f[0])/float(f[1] if len(f)>1 else 1))))" 2>/dev/null || echo 30)
COMMON=(-c:v libx264 -profile:v high -pix_fmt yuv420p -preset slow -crf 18 -g "$GOP" -keyint_min "$GOP" -sc_threshold 0 -vsync cfr -movflags +faststart)

X_LEFT=0
X_CENTER=$((1920 + BEZEL))
X_RIGHT=$((2 * (1920 + BEZEL)))

ffmpeg -y -hide_banner -i "$MASTER" -filter:v "crop=1920:1080:${X_LEFT}:0" "${COMMON[@]}" -an "$OUT/finale_left.mp4"
ffmpeg -y -hide_banner -i "$MASTER" -filter:v "crop=1920:1080:${X_CENTER}:0" "${COMMON[@]}" -c:a aac -b:a 192k "$OUT/finale_center.mp4"
ffmpeg -y -hide_banner -i "$MASTER" -filter:v "crop=1920:1080:${X_RIGHT}:0" "${COMMON[@]}" -an "$OUT/finale_right.mp4"

for f in left center right; do
  D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/finale_$f.mp4")
  echo "finale_$f.mp4  duration ${D}s"
done
echo "Done. Copy $OUT/ to media/finale/ on every iMac (all three files on all machines is fine)."
