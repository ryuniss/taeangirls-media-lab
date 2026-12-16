#!/usr/bin/env bash
# Generates clearly labeled PLACEHOLDER MP4s for rehearsal (no student assets).
# The app already shows on-screen placeholders when files are missing; use this
# script when you want to rehearse real MP4 decoding/sync on the iMacs.
#
#   scripts/make-placeholder-media.sh [media_dir]
#
# Creates for each station: anim/{idle,greeting,detecting,recognized,waiting}.mp4,
# individual.mp4 and a 5760x1080 finale master (with a running timecode + test
# tone) split into media/finale/finale_{left,center,right}.mp4.
# Requires ffmpeg built with drawtext (Homebrew ffmpeg includes it).
set -euo pipefail
MEDIA="${1:-media}"
command -v ffmpeg >/dev/null || { echo "ffmpeg not found (brew install ffmpeg)"; exit 1; }

FONT_OPT=""
for f in /System/Library/Fonts/Supplemental/Arial.ttf /Library/Fonts/Arial.ttf /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf; do
  if [ -f "$f" ]; then FONT_OPT="fontfile=$f:"; break; fi
done

label() { # text size y
  echo "drawtext=${FONT_OPT}text='$1':fontcolor=white:fontsize=$2:x=(w-text_w)/2:y=$3:box=1:boxcolor=black@0.5"
}

ENC=(-c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 23 -g 30 -movflags +faststart)

for role in left center right; do
  mkdir -p "$MEDIA/$role/anim"
  for anim in idle greeting detecting recognized waiting; do
    case $anim in idle|detecting|waiting) DUR=4;; *) DUR=3;; esac
    ffmpeg -y -hide_banner -loglevel error -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=$DUR" \
      -vf "$(label "PLACEHOLDER" 90 80),$(label "$role - $anim animation" 70 '(h/2)'),$(label "replace with Blender render" 40 h-140)" \
      "${ENC[@]}" "$MEDIA/$role/anim/$anim.mp4"
  done
  ffmpeg -y -hide_banner -loglevel error -f lavfi -i "testsrc=size=1920x1080:rate=30:duration=10" \
    -f lavfi -i "sine=frequency=440:duration=10" \
    -vf "$(label "PLACEHOLDER" 90 80),$(label "$role - individual video" 70 '(h/2)'),$(label "%{pts\\:hms}" 60 h-200)" \
    "${ENC[@]}" -c:a aac -shortest "$MEDIA/$role/individual.mp4"
  echo "station $role placeholders done"
done

mkdir -p "$MEDIA/finale"
MASTER="$MEDIA/finale/PLACEHOLDER_finale_master_5760x1080.mp4"
# Moving vertical bar + timecode across all three screens: easy to judge sync and bezel alignment.
ffmpeg -y -hide_banner -loglevel error -f lavfi -i "color=c=0x202040:size=5760x1080:rate=30:duration=30" \
  -f lavfi -i "sine=frequency=660:beep_factor=4:duration=30" \
  -vf "drawbox=x='mod(t*960,5760)':y=0:w=40:h=1080:color=yellow:t=fill,drawgrid=w=240:h=240:t=2:c=white@0.4,$(label "PLACEHOLDER FINALE  %{pts\\:hms}" 80 120),drawtext=${FONT_OPT}text='LEFT':fontcolor=white:fontsize=120:x=860:y=500,drawtext=${FONT_OPT}text='CENTER':fontcolor=white:fontsize=120:x=2640:y=500,drawtext=${FONT_OPT}text='RIGHT':fontcolor=white:fontsize=120:x=4600:y=500" \
  "${ENC[@]}" -c:a aac -shortest "$MASTER"
"$(dirname "$0")/split-finale.sh" "$MASTER" 0 "$MEDIA/finale"
echo "All placeholder media generated under $MEDIA/ (git-ignored)."
