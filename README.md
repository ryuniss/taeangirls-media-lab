# Taean Girls' Media Lab — 3-iMac exhibition (태안여고 미디어랩)

## 카메라로 바로 체험하기

[설치 없이 웹 시연 열기](https://ryuniss.github.io/taeangirls-media-lab/)

친구를 고르고 카메라를 허용하세요. 캐릭터가 가까이 오면 얼굴을 2초 동안 보여 주세요. 별빛이 차오르면 테스트 영상이 재생됩니다. 얼굴 영상은 브라우저 안에서 처리하며 저장하거나 전송하지 않습니다. 한 기기용 웹 시연은 gh-pages 브랜치에 있습니다.

## 전시 리허설 다운로드

[실행 패키지 0.3 다운로드](https://github.com/ryuniss/taeangirls-media-lab/releases/download/v0.3.0-rehearsal/exhibition_offline.zip) · 얼굴 2초 감지, 별빛과 효과음 포함 (PC별 실행 파일이 들어가기 전 버전)

[이전 버전과 Blender 원본 받기](https://github.com/ryuniss/taeangirls-media-lab/releases/tag/v0.2.0-rehearsal) · [설치 및 사용 안내](REHEARSAL.md)

| 파일 | 용도 |
| --- | --- |
| exhibition_offline.zip | 실행 프로그램, 재생용 영상, 테스트 카드, 얼굴 감지 모델, 실행 모듈 |
| delivery.zip | Blender 원본 12개, Full HD 영상 24개, 동작 미리보기 |

전시장 iMac 3대에는 `scripts/build-package.sh`로 만든 설치용 압축본을 쓰고 `설치 방법.html`을 따라 하세요. 0.3 패키지를 한 대에서 체험하려면 압축을 풀고 exhibition 폴더에서 `npm run dev`를 실행하세요. Node.js 22 이상과 Chrome이 필요합니다. GitHub의 Code 메뉴에서 받은 소스에는 영상이 빠져 있습니다. 소스로 개발하려면 실행 패키지의 media 폴더를 프로젝트에 복사하세요.

기본 설정은 얼굴 감지입니다. 카드로 테스트하려면 `http://localhost:8081/?mode=card`를 여세요. 카메라 화면은 기기 안에서 처리하며 저장하거나 전송하지 않습니다. 누가 봤는지와 상관없이 세 화면의 개별 영상이 한 번씩 끝까지 재생되면 전체 영상을 동시에 재생하고 초기화합니다. 기다리는 동안에도 다음 관람객이 각 화면의 영상을 다시 볼 수 있고, 재생 중인 영상은 끝난 뒤 전체 영상으로 넘어갑니다. 개별 영상이 끝나면 화면이 검게 바뀌고, 아직 영상이 나오지 않은 친구의 이름과 방향 화살표가 "순희도 → 만나고 와! 셋이 모이면 비밀 영상이 열려!"처럼 글자로만 나옵니다. 화살표는 관람객이 볼 때 왼쪽부터 담지, 순희, 하루미 순서로 놓았다고 보고 정하며, 두 칸 떨어진 화면은 화살촉이 두 개입니다. 세 화면 모두에서 60초 동안 얼굴이 보이지 않고 나오는 영상도 없으면 본 영상 기록이 저절로 지워져 다음 관람객이 처음부터 시작합니다. 시간은 가운데 컴퓨터의 `config/exhibition.json`에서 `emptyResetSec`(초, 0이면 끔)로 바꿉니다. 현재 개별 영상과 전체 영상은 리허설용입니다.

**설치 당일 단계별 체크리스트 (한국어): [`docs/SETUP_KO.md`](docs/SETUP_KO.md)** ·
상세 설치·실행 안내 (한국어): [`docs/INSTALL_macOS.md`](docs/INSTALL_macOS.md) ·
베젤 보정: [`docs/BEZEL_CALIBRATION.md`](docs/BEZEL_CALIBRATION.md) ·
미검증 하드웨어 항목: [`docs/HARDWARE_UNTESTED.md`](docs/HARDWARE_UNTESTED.md) ·
미디어 배치: [`media/README.md`](media/README.md)

## Quick start (one computer)
```bash
npm install
npm test               # unit + WebSocket integration + real OpenCV.js recognition tests
npm run dev            # coordinator :8080 + stations :8081/:8082/:8083
# open http://localhost:8081/?debug=1 (and 8082, 8083), admin: http://localhost:8080/admin/
# press T in a station window (or use the admin buttons) to simulate recognition
npm run test:browser   # optional: headless Chrome end-to-end (fake camera), needs Chrome installed
```

## Exhibition (three iMacs)
```bash
node src/coordinator/server.js                                            # center iMac, LAN :8080
node src/station/server.js --role left --coordinator auto                      # each iMac, localhost:8081
```
or double-click that iMac's `… 켜기.command`: it starts the servers with auto-restart and opens Chrome in kiosk
mode with autoplay enabled. `auto` finds the center iMac by UDP broadcast on port 8080 and relays the page's
WebSocket through the local station server; pass `ws://<center-ip>:8080` instead to use a fixed address.

`bash scripts/build-package.sh <media-dir> <out.zip>` builds the offline package (committed files, media, runtime
modules and Node.js for both Mac chip types).

## Architecture
```
public/shared/      protocol.js · clock.js (offset estimation, drift correction) · stationMachine.js · recognizerCore.js
src/coordinator/    core.js (authoritative state machine, deterministic) · server.js (HTTP + WebSocket /ws, admin UI)
src/shared/         config.js · static.js · discovery.js (finds the coordinator on the LAN)
src/station/        relay.js · server.js (localhost static/media server with HTTP Range, /config.json, /api/media-check)
public/station/     index.html · station.js (runtime) · media.js (players, placeholders, finale sync) ·
                    recognizer.worker.js (OpenCV.js) · glb.js (optional three.js GLB) · calibrate.html
public/admin/       admin dashboard
config/             exhibition.json (+ optional git-ignored local.json per machine)
scripts/            split-finale.sh · make-placeholder-media.sh · make-placeholder-references.js · check-media.js ·
                    dev-all.js · browser-smoke.js · macos/*.command
```

### Coordinator phases
`collecting` (each station: recognized → individual video done) → `preparing` (finale_prepare broadcast, wait for
`finale_ready` acks; timeout → proceed with ready stations or retry, then give up and reset) → `scheduled`
(`finale_start{startAt}` = now + lead time, in coordinator clock) → `playing` → all `finale_ended` or end deadline →
reset (new session id).

Robustness: per-session ids (stale events rejected + station told to reset), event-id de-duplication, idempotent
transitions, duplicate-role takeover (newest wins), heartbeat & stale-client detection, reconnect with progress
merge, late joiners seek into the running finale, preload timeout, playback stall watchdog, camera retry, missing
media → labeled placeholders, autoplay-blocked → muted playback + one-click overlay.

### Recognition
ORB (500 features) → kNN (k=2) Hamming matching with Lowe ratio test → RANSAC homography → geometric sanity check
(convex, non-mirrored, reasonable area) → inlier count/ratio thresholds → N consecutive verified frames of the same
reference image. All parameters in `config/exhibition.json → recognition`.

### Sync
NTP-style ping/pong every 2 s; offset = median of the lowest-RTT half of the last 8 samples. Finale starts at
`startAt` converted to local time (setTimeout + rAF spin). Every 500 ms: error < 30 ms → rate 1.0; < 500 ms →
proportional `playbackRate` nudge clamped to ±5 %; ≥ 500 ms → seek.

## Privacy / assets
- No camera frame is uploaded or stored; no API calls at runtime; no credentials in the repo.
- `media/*/reference/PLACEHOLDER_reference.png` are synthetic, labeled test patterns.
