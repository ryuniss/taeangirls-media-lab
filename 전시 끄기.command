#!/bin/bash
# 이 iMac의 전시를 끕니다.
cd "$(dirname "$0")" || exit 1
exec /bin/bash scripts/macos/stop-all.command
