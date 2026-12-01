# SteamLink-Tesla

Tesla araç içi tarayıcı (Chromium 148) ve mobil tarayıcılar için **evdeki PC'ye ek yazılım kurmadan** resmi `steam.exe` üzerinden düşük gecikmeli **WebRTC (H.264 + Opus + DualSense)** akışı sağlayan, 1:1 Steam Link arayüzlü VPS protokol köprüsü.

## Mimari (VPS B Planı — Sıfır PC Kurulumu)

```
Ev PC (yalnız resmi steam.exe)
  ▲  wss://<cm>/remoteplay/ (4 haneli Steam PIN)
  ▼  GameNetworkingSockets ICE P2P + Valve SDR (k_EStreamTransportSDR = 4)
VPS (Ubuntu 24.04 — Caddy HTTPS + Node.js 22 + gns-sdr-tunnel + werift)
  ▲  WebRTC SRTP (playout-delay=0) + DataChannel (ordered:false, DualSense 054C:0CE6)
  ▼
Tesla / Mobil Tarayıcı (https://teslasteam.tech)
```

- **Evdeki PC'de kurulum yok:** Yalnızca resmi Steam çalışır; köprü `wss://<cm>/remoteplay/` ve `gns-sdr-tunnel` üzerinden VPS üzerinde çalışır.
- **1:1 Orijinal Steam Link Akışı:** Ekstra kod/anahtar yok — tarayıcıda **Diğer Bilgisayar → Bulut Steam PIN Al** ile 4 haneli PIN üretilir, PC'de **Steam → Ayarlar → Remote Play → Steam Link'i Eşleştir** ekranına girilir. İsteğe bağlı **Steam ile Giriş Yap (QR)** ile eşleşen PC'ler başka cihazlarda da otomatik görünür.
- **Düşük Gecikme & Tam DualSense:** `playout-delay=0` RTP uzantısı, `ordered: false, maxRetransmits: 0` gamepad kanalı, `DualSense (054C:0CE6)` / `DualSense Edge (054C:0DF2)` sanal HID, jiroskop, touchpad, uyarlanabilir tetik ve haptik geri bildirim.

## Klasör Yapısı

- `server/` — `HttpOnly` çerezli API, Steam OpenID 2.0, bulut eşleştirme, SSE sinyalleşme, `0600` şifreli kalıcı depo (`STORE_PATH`) ve Brotli/Gzip statik sunucu.
- `pc-bridge/` — `CmRemotePlayClient`, `GnsSdrTransport` (`gns-sdr-tunnel`), `SteamSession` (H.264/Opus/NACK/RemoteHID), `werift` WebRTC köprüsü ve testler (`node --test`).
- `web/` ve `server/public/` — 1:1 Steam Link APK arayüzü (`tools/sync-public.mjs` ile SHA-256 eşitlenir).
- `docs/` — [VPS B Planı Mimarisi](docs/VPS_B_PLANI_MIMARI.md), [Protokol Raporu](docs/B_PLANI_PROTOKOL_KOPRUSU.md), [Tesla Tarayıcı Notları](docs/TESLA_TARAYICI.md).

## Test ve Senkronizasyon

```bash
node tools/sync-public.mjs --check
cd pc-bridge && node --test
```
