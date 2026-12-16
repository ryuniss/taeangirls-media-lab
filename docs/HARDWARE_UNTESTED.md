# Untested hardware behaviour / 하드웨어 미검증 항목

All automated testing ran in a Linux CI container (Node 22, headless Chrome with a
synthetic Y4M fake camera, no GPU, no FFmpeg, no speakers). The following has
**NOT** been verified and must be checked during on-site rehearsal:

| Area | What is unverified | How to check |
|---|---|---|
| Real iMacs (esp. older Intel) | CPU load of OpenCV.js ORB at 320 px / 5 fps while an animation MP4 plays; thermal throttling over a full day | Debug panel (`D`): recognizer `ms` per frame should stay < 150 ms; Activity Monitor |
| Real webcams | Auto-exposure/focus, glare on printed artwork, distance & angle tolerance; thresholds in `config/exhibition.json` were tuned only on synthetic images | Debug panel inlier counts with the real printed artwork under exhibition lighting |
| Real MP4 playback | Actual decoding, `canplaythrough` timing, seeking accuracy, `playbackRate` drift correction on H.264 files (CI only exercised the clock-driven placeholder finale) | Run `scripts/make-placeholder-media.sh`, rehearse; watch admin drift values (target < ±30 ms) |
| Sync precision across 3 machines | Clock-offset estimation over a real LAN, display latency differences between iMac models | Placeholder finale yellow bar crossing screens; film all three screens with a phone at 120/240 fps |
| Audio | Center-only audio, autoplay-with-sound under Chrome `--autoplay-policy` flag and in Safari | Rehearse with real speakers; if the click overlay appears, check launch flags |
| macOS 10.13–10.15 | Node 16/18 + older Chrome/Safari (Web Worker WASM, import maps for GLB) | Run on the actual machines; GLB requires Chrome 89+/Safari 16.4+ |
| GLB animations | `three.js` GLTF loading/animation of real Blender exports (code path not exercised by tests) | Set an animation to `{ "type": "glb", "src": "...", "clip": "Idle" }` and verify |
| Kiosk launch scripts | `scripts/macos/*.command`, login-item autostart, macOS camera/firewall permission prompts | Rehearse a cold boot of all three iMacs |
| Long-running stability | Memory over many cycles (OpenCV Mats are freed explicitly; not soak-tested) | Leave running a full day with periodic admin test triggers |
| Network failures | Reconnect logic was tested with simulated socket closes, not with pulled cables / switch reboots | Unplug a station mid-cycle and mid-finale during rehearsal |
| Bezel compensation | `split-finale.sh` crop offsets untested (no FFmpeg in CI); calibration page not tested on hardware | Follow `docs/BEZEL_CALIBRATION.md` |
