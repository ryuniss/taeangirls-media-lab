#!/bin/bash
# 왼쪽 iMac에서 더블클릭
cd "$(dirname "$0")" || exit 1
STATION_ROLE=left exec /bin/bash scripts/macos/start-station.command
