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

## Review pass — 2026-12-16 (spec vs. implementation, re-run of tests)
Re-ran in the build container (Node v22.23.5, Linux):
- `npm test` → **48 tests, 48 pass, 0 fail** (duration ≈1.4 s). No failures, so no code fixes were needed.
- `npm run test:browser` → **BROWSER SMOKE: PASSED** — cameras on ×3, recognizers ready ×3, LEFT recognized through
  camera + OpenCV.js, finale scheduled; per-page elapsed at the same instant 1010.8 / 1011.4 / 1013.0 ms
  (≈2 ms spread, sampled sequentially); reset produced a new session.
- `npm run check-media` → runs; reports 3 placeholder reference images OK and **21 media files missing**
  (individual/finale/animation MP4s — expected, no student media in repo; placeholders shown instead).
- Not executed this pass: `bash -n` on shell scripts (the command was not approved in this environment;
  the previous pass reported OK) and the FFmpeg scripts (FFmpeg not installed in the container).

Spec checklist (all items have an implementation): Node+WS coordinator · left/center/right browser clients ·
localhost station server with configurable coordinator URL · local OpenCV.js ORB + RANSAC homography + consecutive
frames, frames never leave the browser · test triggers (keyboard + admin) · per-station reference images, individual
MP4, idle/greeting/detecting/recognized/waiting as MP4 or GLB · labeled placeholders, no invented student assets ·
preload → ready acks → common future start via clock offset · gentle drift correction (±5 % rate, seek ≥0.5 s) ·
reset after finale · disconnect/duplicate/stale-session/autoplay/camera/missing-asset handling · admin reset/test/
force finale/status · offline vendor libs served from `node_modules` (no CDN URLs in `public/`) · `split-finale.sh`
+ bezel calibration doc · center-only finale audio · Korean UI · macOS install incl. older Intel iMacs ·
state-machine tests · no runtime API calls · `.gitignore` excludes real media and `config/local.json`.

Changes in this pass:
- Added `docs/SETUP_KO.md` — Korean step-by-step setup-day checklist (prep, permissions, media, network, roles,
  rehearsal checks, operator shortcuts/emergency actions); linked from `README.md` and `docs/INSTALL_macOS.md`.
- Documented a setup gap: `.command`/`.sh` files copied via zip/USB may lose the executable bit or be blocked by
  Gatekeeper quarantine (`chmod +x`, `xattr -dr com.apple.quarantine`, right-click → Open).

## Remaining / known gaps
- Node 16 / macOS 10.13–10.14 compatibility is claimed from code review only (no Node 16 runtime available to test;
  no Node 17+ APIs found in `src/`).
- `start-station.command` on the center iMac connects to the coordinator via its LAN IP (not localhost); if that IP
  changes, the center station also loses its connection — keep the fixed IP as documented.
- Hardware rehearsal on the real iMacs, webcams, speakers (see `docs/HARDWARE_UNTESTED.md`).
- Real MP4 decode/seek/playbackRate drift path only code-reviewed, not executed (placeholder finale path was tested).
- GLB animation path not exercised by tests.
- Recognition thresholds tuned only on synthetic patterns — retune with the real printed artwork.
- Admin page has no authentication (assumes a closed exhibition LAN).
- Coordinator restart creates a new session → all stations reset (by design; documented).
