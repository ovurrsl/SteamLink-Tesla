# Project: SteamLink-Tesla 1:1 Frontend & Full DualSense Support

## Architecture
- **Workspace Root**: `c:\Users\ovurr\Desktop\SteamLink-Tesla\SteamLink-Tesla` (`origin/main` at `39dff04`).
- **Local Reference Packages** (`c:\Users\ovurr\Desktop\SteamLink-Tesla`):
  - `Steam+Link_1.4.9_APKPure.xapk` (`libshell_arm64-v8a.so` `1.4.9.332` with 120 QRC entries, `shell.qss`, 314 strings across 15 Qt contexts; `libmain.so` with `CControllerOverlay` SVGs; `libSDL3.so` DualSense symbols)
  - `com.valvesoftware.SteamLink-beta.zip` / `steamlink-1.4.5.326.tgz` (`package/bin/steamlink` `1.4.5.326`, 90 non-translation QRC entries, Qt 6.9.2 `QControllerEvent`)
  - `steamlink.deb` (Raspberry Pi icon/bootstrapper)
- **Three-Tier Input Pipeline (`web/` -> WebRTC DataChannel -> `pc-bridge/`)**:
  1. **Tier 1 — Standard W3C Gamepad API** (`web/gamepad-map.js`): Always-on baseline for Tesla Chromium and restricted browsers (`buttons[0..17]` + `buttons[18]` Mute slot, `axes[0..3]`, `vibrationActuator`, tolerating both 17-button Linux `MapperPs4Ps5` and 18-button `MapperDualSense`, VID `054c` + PID `0ce6`/`0df2` detection without DS4 collision).
  2. **Tier 2 — WebHID DualSense Driver** (`web/dualsense-hid.js`): Opt-in desktop Chromium enhancement (`navigator.hid`) supporting USB (`0x01`/`0x02`) and Bluetooth (`0x31` + Feature Report `0x05` calibration unlock + `0xA1`/`0xA2` IEEE CRC32 + exact payload offsets), exposing 2-point touchpad (`1920x1080`), 6-axis IMU + timestamp, Mute button, DualSense Edge Fn/paddles, battery/jack status, and output feedback (haptics/rumble, L2/R2 adaptive triggers, lightbar RGB, 5 player LEDs, mute LED). Automatically deduplicates against Gamepad API and falls back seamlessly to Tier 1 when `navigator.hid` is absent, denied, or disconnected.
  3. **Tier 3 — Tesla In-Stream Touch Overlay** (`CControllerOverlay` in `web/`): On-screen virtual gamepad + stream HUD actions (`srp_controlleroverlay_*` icons, power/mouse/audio/keyboard).
- **Relay & Serving (`server/index.mjs`, `server/steamlink-vendor.mjs`, `server/public/`)**:
  - Zero-dependency `node:http` server serving `server/public/` (kept byte-identical to `web/`), SSE signaling/relay, and startup QRC asset extraction into `vendor-steamlink/`.
- **PC Bridge (`pc-bridge/bridge.mjs`, `pc-bridge/steam/session.mjs`, `pc-bridge/input/hid-reports.mjs`)**:
  - Pure Node.js Steam Remote Play IHS + `k_EStreamControlRemoteHID` host bridge packing DualSense HID reports (`seq`, timestamps, Mute, Edge paddles, touchpad, IMU), responding to Feature Reports (`0x05`/`0x09`/`0x20`), and forwarding DualSense output effects (`0x02`/`0x31` rumble, adaptive triggers, lightbar, player/mute LEDs) back to the browser.

## Code Layout
- `SteamLink-Tesla/docs/` — Reference analysis & traceability documentation (`ANALYSIS_TRACEABILITY.md`, `STEAM_LINK_OZELLIK_ENVANTERI.md`)
- `SteamLink-Tesla/web/` — Authoritative frontend source (`index.html`, `style.css`, `home.css`, `steamlink-qss.css`, `app.js`, `theme.js`, `steamlink-screens.js`, `stream-prefs.js`, `gamepad-map.js`, `dualsense-hid.js`, `webcodecs-player.js`, `sw.js`, `manifest.webmanifest`, `probe.*`, `icons/`)
- `SteamLink-Tesla/server/public/` — Production static mirror synced 1:1 from `web/` (excluding `web/api/signal.php`)
- `SteamLink-Tesla/server/index.mjs`, `SteamLink-Tesla/server/steamlink-vendor.mjs` — Relay/HTTP server & Steam Link asset extractor
- `SteamLink-Tesla/tools/` — Asset extraction & `web/` <-> `server/public/` sync scripts
- `SteamLink-Tesla/pc-bridge/` — `bridge.mjs`, `steam/session.mjs`, `input/hid-reports.mjs`, `test/*.test.mjs`
- Teamwork State Root (outside git working tree): `C:\Users\ovurr\.gemini\antigravity\brain\697fb497-a977-4c3f-951b-643e6cdfaba9\scratch\.agents\teamwork\`

## Feature Inventory
Every Survey feature assigned a milestone (none unassigned):
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | R1 Reference Traceability Report | Document `flathub/com.valvesoftware.SteamLink`, `ValveSoftware` (`steamlink-sdk`, `steam-devices`), local Linux `1.4.5.326` + APK `1.4.9.332`, and `morluto/rea` skills with explicit UI/DualSense traceability matrix | M1 | Survey 1 & 2 |
| 2 | Vendor Asset Extraction & QSS/Overlay SVGs | Fix Node 22 zstd/APK fallback in `steamlink-vendor.mjs` / `tools/` and ensure `CControllerOverlay` SVGs (`libmain.so`) + QRC assets (`vendor-steamlink/`) + `web/` -> `server/public/` sync script work locally and on Hostinger | M1 | Survey 1 |
| 3 | DualSense Hardware Detection & Gamepad API Mapping | Detect `054C:0CE6` & `054C:0DF2` (no DS4 collision), map `buttons[0..18]` (incl. Mute & tolerant of 17-btn Linux `MapperPs4Ps5` vs 18-btn `MapperDualSense`), `axes[0..3]`, `vibrationActuator`, binary/JSON encoding | M2 | Survey 1 & 2 |
| 4 | DualSense WebHID Input & Output Protocol (`web/dualsense-hid.js`) | USB (`0x01`/`0x02`) & BT (`0x31` + Feature `0x05` unlock + `0xA1`/`0xA2` CRC32 + exact offsets): 2-point touchpad, 6-axis IMU + timestamp, Mute, Edge Fn/paddles, battery, haptics/rumble, adaptive triggers, lightbar RGB, player/mute LEDs | M2 | Survey 2 |
| 5 | Graceful WebHID -> Gamepad API -> Touch Fallback & Deduplication | Capability detection (`'hid' in navigator`), user-gesture `requestDevice`, clean error/denial/disconnect recovery, strict slot deduplication against Gamepad API | M2 | Survey 2 |
| 6 | PC-Bridge DualSense RemoteHID & Feedback Relay (`pc-bridge/`) | `packDualSenseReport` Mute/Edge/IMU timestamp, incrementing `seq` in `session.mjs`, Feature Report `0x05`/`0x09`/`0x20` responses, parse `0x02`/`0x31` output feedback -> DataChannel -> browser WebHID/rumble | M2 | Survey 1 & 2 |
| 7 | QSS Design Tokens & Responsive Viewport Scaling | Apply `apk_shell.qss` colors/typography/controls and replace fixed `1024x498` `.sl-stage` with responsive Tesla (`1254x784`, `773x601`, `1920x1200`) & desktop (`1280x720`) scaling | M3 | Survey 1 & 2 |
| 8 | Splash, Welcome, Computers & Connect/PIN Flows | Implement `CPanelLogo` splash, first-run `CPanelWelcome`, `CPanelComputers` parity, `CPanelConnect` flow on `#btnPlay` (`connecting.gif`, PIN instructions, error dialogs), `CPINEntry`/`CHostEntry` keypad (`other-computer`), `CPanelDialog` replacing `#pinModal` | M3 | Survey 1 |
| 9 | Settings, Streaming Topics, Visual Controller Wizard & Support | `CPanelSettings`, `CPanelStreaming` presets + 5 topics with `PanelDescription` column, visual SVG `controller-test`/mapping wizard, DualSense WebHID pairing & feature UI, `CPanelSupport`, remove legacy English/duplicate views | M3 | Survey 1 & 2 |
| 10 | In-Stream `CControllerOverlay` & `morluto/rea` Tesla UX Copy | Apply `controllerOverlay` pref, render `CControllerOverlay` assets (`srp_controlleroverlay_*`, power/mouse/audio/keyboard), non-developer copy & fail-closed status messages, sync `web/` -> `server/public/` | M3 | Survey 1 & 2 |
| 11 | Opaque-Box E2E Test Infrastructure & Tiers 1–4 Suite | Requirement-driven E2E suite (`TEST_INFRA.md`, `TEST_READY.md`) using `node --test` + headless Chrome/Edge CDP across Tesla & desktop viewports, DualSense Gamepad + WebHID + fallback, and relay preservation | M4 | Survey 1 & 2 |
| 12 | Final Verification, Visual Parity Judge, Live Deploy & Daemon Restart | Pass 100% E2E Tiers 1–4, Tier 5 adversarial hardening, agent-as-judge screenshot comparison vs Steam Link refs, push to `origin/main`, verify live Hostinger HTTP 200, restart `pc-bridge/bridge.mjs` from `c:\Users\ovurr\Desktop\SteamLink-Tesla\SteamLink-Tesla\pc-bridge` | M5 | Survey 1 & 2 |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|--------------|--------|
| M1 | Reference Traceability & Asset Pipeline | Features 1–2 (`docs/ANALYSIS_TRACEABILITY.md`, `server/steamlink-vendor.mjs`, `tools/` sync & asset scripts) | none | IN_PROGRESS (`0d001b68-0a49-42af-a288-89ec80bb134c`) |
| M2 | DualSense End-to-End & Fallback | Features 3–6 (`web/gamepad-map.js`, `web/dualsense-hid.js`, `pc-bridge/input/hid-reports.mjs`, `pc-bridge/steam/session.mjs`, `pc-bridge/bridge.mjs`, `pc-bridge/test/`) | none | IN_PROGRESS (`047a6f72-0e9a-493d-b295-4b2a4a64854a`) |
| M3 | 1:1 Steam Link Frontend & Tesla UX | Features 7–10 (`web/` full QSS/screen/overlay parity + DualSense UI integration + `server/public/` sync) | M1, M2 | PLANNED |
| M4 | E2E Testing Track | Feature 11 (independent opaque-box E2E infra + Tiers 1–4 tests + `TEST_INFRA.md` + `TEST_READY.md`) | none | IN_PROGRESS (`d0290c3b-6366-48ac-b087-1ab3262ea527`) |
| M5 | Final Milestone (E2E + Tier 5 + Parity + Deploy/Bridge) | Feature 12 (Phase 1 E2E Tiers 1–4, Phase 2 Tier 5 adversarial hardening, visual parity judge, `origin/main` push, live HTTP 200 & `SL-2RZAJ2` bridge restart) | M1, M2, M3, M4 | PLANNED |

## Interface Contracts

### 1. Browser Controller Input (`web/gamepad-map.js`, `web/dualsense-hid.js`) <-> `web/app.js`
- Unified normalized snapshot emitted at 60–125 Hz (or on change):
  ```js
  {
    source: 'webhid' | 'gamepad' | 'touch',
    controllerKind: 'dualsense' | 'dualsense-edge' | 'ds4' | 'xbox-360' | 'generic',
    deviceKey: string, // stable key used to deduplicate WebHID + Gamepad API for same pad
    buttons: number[], // length 19 (0..15 standard, 16 PS/Guide, 17 Touchpad click, 18 Mute; Edge Fn/paddles in extraButtons bitmask)
    extraButtons: number, // bitmask: bit0=Fn1, bit1=Fn2, bit2=LeftPaddle, bit3=RightPaddle
    axes: number[], // [lx, ly, rx, ry, l2, r2] in [-1..1] for sticks, [0..1] for triggers
    imu?: { gyro: [number, number, number], accel: [number, number, number], timestampUs: number },
    touchpad?: { fingers: [{ active: boolean, id: number, x: number, y: number }, { active: boolean, id: number, x: number, y: number }] },
    battery?: { level: number, charging: number, micMuted: boolean, headphone: boolean, mic: boolean }
  }
  ```
- Fallback contract: `DualSenseHidManager` checks `'hid' in navigator && typeof navigator.hid?.requestDevice === 'function'`. On missing API, `NotAllowedError`, empty selection, `open()` error, or `disconnect`, it emits a non-throwing status event (`'unavailable' | 'denied' | 'disconnected'`) and `app.js` / `gamepad-map.js` immediately serves Tier 1 Gamepad API (`buttons[0..18]`, `axes[0..3]`, `vibrationActuator`) without double-input.

### 2. Browser DataChannel <-> `pc-bridge/bridge.mjs` <-> `pc-bridge/steam/session.mjs`
- **Browser -> Bridge**:
  - Existing compact binary gamepad packet + JSON `{ type: 'gamepad', ... }` extended backward-compatibly with optional `buttons[18]` (Mute), `extraButtons`, `imu`, `touchpad`, `seq`.
  - When `kind === 'dualsense'`: `session.mjs` increments per-slot `seq` (`0..255`), calls `packDualSenseReport(state, seq)` (including Mute `0x04` at byte 10, Edge bits, `sensor_timestamp`), and responds to Steam `device_get_feature_report` for `0x05` (41-byte calibration), `0x09` (20-byte pairing/MAC), and `0x20` (64-byte firmware info).
- **Bridge -> Browser (Feedback)**:
  - `session.mjs` `_handleHidToRemote` parses incoming Steam DualSense output reports (`0x02` USB / `0x31` BT) and emits structured `{ type: 'dualsense-feedback', rumble: { strong, weak, durationMs }, lightbar?: [r,g,b], playerLeds?: number, muteLed?: number, leftTrigger?: number[], rightTrigger?: number[] }` alongside legacy `{ type: 'rumble', strong, weak, durationMs }`.
  - Browser routes `dualsense-feedback` to active `DualSenseHidManager.applyFeedback(...)` (USB `0x02` / BT `0x31` with CRC32) when WebHID is active, and falls back to `gamepad.vibrationActuator.playEffect('dual-rumble', ...)` when only Gamepad API is active.

### 3. `web/` <-> `server/public/` & Asset Pipeline
- Every shared file in `web/` (all files except legacy `web/api/signal.php`) MUST be byte-for-byte identical to `server/public/`.
- `tools/sync-public.mjs` (or equivalent Node script) performs deterministic copy + SHA-256 verification and fails non-zero on any drift.
- `server/steamlink-vendor.mjs` extracts Steam Link QRC SVGs/PNGs/fonts/QSS (with APK or fallback support if Node lacks `zstdDecompressSync`) into `vendor-steamlink/` without breaking Hostinger auto-deploy.
