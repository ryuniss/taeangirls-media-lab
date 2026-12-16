# BUILD_PROGRESS

Status: **core application complete and passing automated tests** (2026-12-16). Hardware rehearsal still required.

## Milestone 1 — Core logic (done)
- `package.json` (deps: `ws`, `@techstark/opencv-js` 4.10 served locally from node_modules, `three` for optional GLB).
- `config/exhibition.json` — stations, media paths, recognition/sync/finale parameters (`config/local.json` overrides, git-ignored).
- `public/shared/protocol.js`, `clock.js` (NTP-style offset estimation + drift correction), `stationMachine.js` (UMD, browser + Node).
- `src/coordinator/core.js` — deterministic coordinator state machine: sessions, stale/duplicate event rejection,
  ready-ack collection with timeout/retry/give-up, common future start time, end deadline, reset, admin commands.
- `src/coordinator/server.js` — HTTP + WebSocket (/ws), duplicate role takeover, heartbeat, admin UI, `/api/state`.
- `src/station/server.js` — localhost-only station server, HTTP Range media serving, path-traversal protection, `/config.json`, `/api/media-check`.

## Milestone 2 — Recognition + station/admin UI (done)
- `public/shared/recognizerCore.js` — ORB + ratio test + RANSAC homography + geometry check + consecutive-frame tracker.
- `public/station/recognizer.worker.js` — OpenCV.js in a Web Worker (frames stay local).
- `public/station/*` — Korean minimal UI, camera with retry + Korean error messages, motion→greeting (with cooldown),
  detecting/recognized/waiting animations (MP4 or GLB), individual video with stall watchdog, finale preload,
  clock-scheduled start, late-join seek, gentle drift correction, center-only finale audio, autoplay fallback overlay,
  labeled placeholders for any missing media, keyboard test trigger (T), skip (S), debug panel (D), session restore on reload.
- `public/admin/` — reset, per-station/all test triggers, force finale, reload stations, connection/camera/recognizer/
  clock/playback/drift/missing-media status, event log.

## Milestone 3 — Tooling + docs (done)
- `scripts/split-finale.sh` (5760x1080 or bezel-compensated master → 3×1920x1080, audio only in center),
  `scripts/make-placeholder-media.sh` (labeled FFmpeg test media incl. sync-check finale),
  `scripts/make-placeholder-references.js`, `scripts/check-media.js`, `scripts/dev-all.js`,
  `scripts/browser-smoke.js`, `scripts/macos/start-station.command` / `stop-all.command` (kiosk Chrome, auto-restart).
- `public/station/calibrate.html` — bezel calibration pattern.
- Docs: `README.md`, `docs/INSTALL_macOS.md` (Korean, incl. older Intel iMac compatibility table),
  `docs/BEZEL_CALIBRATION.md`, `docs/HARDWARE_UNTESTED.md`, `media/README.md`.

## Test status (actual results in build container, Node 22, Linux)
- `npm test` → **48/48 passing**: coordinator core (21), station machine (12), clock/drift (8),
  recognizer incl. real OpenCV.js WASM matching in Node (3), WebSocket integration with real servers (4).
- `npm run test:browser` → **PASSED**: headless Chrome, fake camera = Y4M of the LEFT placeholder pattern, 3 station pages:
  LEFT recognized through camera → worker → OpenCV.js; center/right not falsely recognized; admin triggers;
  placeholder individual videos; finale scheduled on common start time (per-page elapsed clocks within ~2 ms); reset to new session.
- `bash -n` syntax check of all shell scripts: OK. FFmpeg scripts NOT executed (no FFmpeg in container).

## Remaining / known gaps
- Hardware rehearsal on the real iMacs, webcams, speakers (see `docs/HARDWARE_UNTESTED.md`).
- Real MP4 decode/seek/playbackRate drift path only code-reviewed, not executed (placeholder finale path was tested).
- GLB animation path not exercised by tests.
- Recognition thresholds tuned only on synthetic patterns — retune with the real printed artwork.
- Admin page has no authentication (assumes a closed exhibition LAN).
- Coordinator restart creates a new session → all stations reset (by design; documented).
