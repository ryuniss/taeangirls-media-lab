#!/bin/bash
# macOS launcher for one exhibition iMac (double-click in Finder, or add to
# System Settings > General > Login Items).
#
# Edit the two settings below on each iMac:
ROLE="${STATION_ROLE:-left}"                         # left | center | right
COORDINATOR="${COORDINATOR_URL:-ws://192.168.0.10:8080}"  # IP of the coordinator iMac
RUN_COORDINATOR="${RUN_COORDINATOR:-auto}"           # auto = yes when ROLE=center
PORT=8081

cd "$(dirname "$0")/../.." || exit 1
mkdir -p logs

# Node from Homebrew / nvm / official installer
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -1)/bin:$PATH"
command -v node >/dev/null || { osascript -e 'display alert "Node.js가 설치되어 있지 않습니다"'; exit 1; }

# Keep the display awake for the whole exhibition day.
caffeinate -dimsu -w $$ &

if [ "$RUN_COORDINATOR" = "yes" ] || { [ "$RUN_COORDINATOR" = "auto" ] && [ "$ROLE" = "center" ]; }; then
  ( while true; do node src/coordinator/server.js >> logs/coordinator.log 2>&1; echo "coordinator exited, restarting" >> logs/coordinator.log; sleep 2; done ) &
  sleep 1
fi

( while true; do node src/station/server.js --role "$ROLE" --coordinator "$COORDINATOR" --port "$PORT" >> "logs/station-$ROLE.log" 2>&1; echo "station exited, restarting" >> "logs/station-$ROLE.log"; sleep 2; done ) &

# Wait for the local station server.
for i in $(seq 1 30); do curl -s "http://localhost:$PORT/config.json" >/dev/null && break; sleep 1; done

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="$HOME/Library/Application Support/MediaLabKiosk-$ROLE"
if [ -x "$CHROME" ]; then
  "$CHROME" \
    --user-data-dir="$PROFILE" \
    --kiosk \
    --autoplay-policy=no-user-gesture-required \
    --noerrdialogs --disable-session-crashed-bubble --disable-infobars \
    --disable-features=Translate,MediaRouter \
    --check-for-update-interval=31536000 \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
    "http://localhost:$PORT/" &
else
  # Fallback: default browser (Safari). Autoplay with sound may need one click.
  open "http://localhost:$PORT/"
fi
wait
