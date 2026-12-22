#!/bin/bash
# 이 iMac의 개별 영상과 전체 영상 조각을 바꾸는 화면을 엽니다.
if curl -s -m 3 "http://localhost:8081/config.json" >/dev/null; then
  pkill -f "MediaLabKiosk-" 2>/dev/null   # leave full screen so the page is visible
  open "http://localhost:8081/station/manage.html"
else
  osascript -e 'display alert "전시를 먼저 켜 주세요" message "이 iMac의 켜기 파일을 더블클릭한 뒤 다시 열어 주세요."'
fi
