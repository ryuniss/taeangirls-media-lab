#!/bin/bash
# 가운데 iMac에서 더블클릭
cd "$(dirname "$0")" || exit 1
STATION_ROLE=center exec /bin/bash scripts/macos/start-station.command
