#!/bin/bash
# macOS launcher for one exhibition iMac. Normally started by the three
# "... 켜기.command" files in the project folder, which choose the role.
ROLE="${STATION_ROLE:-left}"                  # left | center | right
# auto = find the center iMac on the same network. If that ever fails, put its
# address here instead, e.g. ws://192.168.0.10:8080
COORDINATOR="${COORDINATOR_URL:-auto}"
RUN_COORDINATOR="${RUN_COORDINATOR:-auto}"    # auto = yes when ROLE=center
PORT=8081

cd "$(dirname "$0")/../.." || exit 1
mkdir -p logs

# Starting again (or with another role) replaces whatever is already running.
for pid in $(pgrep -f "start-station.command"); do
  [ "$pid" = "$$" ] || [ "$pid" = "$PPID" ] || kill "$pid" 2>/dev/null
done
pkill -f "src/station/server.js" 2>/dev/null
pkill -f "src/coordinator/server.js" 2>/dev/null
pkill -f "MediaLabKiosk-" 2>/dev/null
sleep 1

# Node.js: the copy in this package, else Homebrew / nvm / official installer.
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -1)/bin:$PATH"
NODE="$PWD/runtime/node-$(uname -m)"
"$NODE" -v >/dev/null 2>&1 || NODE="$(command -v node)"
if [ -z "$NODE" ]; then
  osascript -e 'display alert "Node.js를 실행할 수 없습니다" message "nodejs.org에서 Node.js를 설치한 뒤 다시 열어 주세요."'
  exit 1
fi

# Keep the display awake for the whole exhibition day.
caffeinate -dimsu -w $$ &

if [ "$RUN_COORDINATOR" = "yes" ] || { [ "$RUN_COORDINATOR" = "auto" ] && [ "$ROLE" = "center" ]; }; then
  ( while true; do "$NODE" src/coordinator/server.js >> logs/coordinator.log 2>&1; echo "coordinator exited, restarting" >> logs/coordinator.log; sleep 2; done ) &
  sleep 1
fi

( while true; do "$NODE" src/station/server.js --role "$ROLE" --coordinator "$COORDINATOR" --port "$PORT" >> "logs/station-$ROLE.log" 2>&1; echo "station exited, restarting" >> "logs/station-$ROLE.log"; sleep 2; done ) &

# Wait for the local station server.
for i in $(seq 1 30); do curl -s "http://localhost:$PORT/config.json" >/dev/null && break; sleep 1; done

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="$HOME/Library/Application Support/MediaLabKiosk-$ROLE"
if [ -x "$CHROME" ]; then
  "$CHROME" \
    --user-data-dir="$PROFILE" \
    --kiosk --no-first-run --no-default-browser-check \
    --autoplay-policy=no-user-gesture-required \
    --noerrdialogs --disable-session-crashed-bubble --disable-infobars \
    --disable-features=Translate,MediaRouter \
    --check-for-update-interval=31536000 \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
    "http://localhost:$PORT/" >> "logs/chrome-$ROLE.log" 2>&1 &
else
  # Fallback: default browser (Safari). Autoplay with sound may need one click.
  open "http://localhost:$PORT/"
fi
echo
echo "전시가 켜졌습니다. 이 창은 닫지 말고 그대로 두세요."
echo "끝낼 때는 '전시 끄기' 파일을 더블클릭하세요."
wait
