# Taean Girls' Media Lab — 3-iMac exhibition (태안여고 미디어랩)

Local-first, offline exhibition app for three networked iMacs (left / center / right).
Each station recognizes a printed artwork with its own camera (OpenCV.js, in-browser, frames never leave the
machine), plays its state animations and an individual video, and when all three have finished, the three
1920×1080 finale segments of a 5760×1080 master start together on a shared clock.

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
node src/station/server.js --role left   --coordinator ws://<center-ip>:8080   # each iMac, localhost:8081
```
or double-click `scripts/macos/start-station.command` (edit ROLE / COORDINATOR first) — it starts the
servers with auto-restart and opens Chrome in kiosk mode with autoplay enabled.

## Architecture
```
public/shared/      protocol.js · clock.js (offset estimation, drift correction) · stationMachine.js · recognizerCore.js
src/coordinator/    core.js (authoritative state machine, deterministic) · server.js (HTTP + WebSocket /ws, admin UI)
src/station/        server.js (localhost static/media server with HTTP Range, /config.json, /api/media-check)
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
- No student assets are included. `media/*/reference/PLACEHOLDER_reference.png` are synthetic, labeled test patterns.
