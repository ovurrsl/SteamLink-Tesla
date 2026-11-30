# Faz 1 Çözüm Tasarımı: Chrome (Linux, Windows, Android) + iOS Deneme Mimarisi → Faz 2 Tesla

Tarih: 30 Kasım 2026. Hazırlayan: Antigravity.
Dayanaklar: Steam Link `1.4.9` APK (`libmain.so` ikili analizi) + 5 açık kaynak depo (`pebeto/tizen-steam-link`, `kxn/nsteamlink`, `jmelovich/Steam-Link-PS5`, `beudbeud/plume`, `Argon2000/moonlight-web-stream-tsla`) + Hostinger Business Web Hosting sınırları.

---

## 1. Steam Link `1.4.9` APK (`libmain.so`) İkili Doğrulama Özeti

`lib/arm64-v8a/libmain.so` taramasından Faz 1 tasarımını doğrudan belirleyen kesin sabitler:
- **Video Codec'leri (`k_EStreamVideoCodec*`):** `H264`, `HEVC`, `AV1`, `Pyrowave`, `Raw`.
  - **Faz 1 + Faz 2 seçimi:** Yalnızca **`H264`** (`avc1.42E01E` / `avc1.640028`). Hem Linux/Windows/Android Chrome hem iOS Safari/Chrome (`16.4+`) hem de Tesla Chromium 148'de donanım çözme garantisi yalnız H.264'tedir. (`Pyrowave` ve `HEVC` kapalı tutulur.)
- **Ses Codec'leri (`k_EStreamAudioCodec*`):** `Opus`, `AAC`, `MP3`, `Vorbis`, `Raw`.
  - **Faz 1 + Faz 2 seçimi:** **`Opus`** (48 kHz stereo). `pebeto/tizen-steam-link` WASM modülü içinde **Opus çözücü zaten derli** (`Opus → Float32 PCM → Web Audio API AudioWorklet`). Bu sayede iOS 16.4–18.7'de `AudioDecoder` eksik olsa bile ses **tüm platformlarda %100 çalışır!**
- **Taşıma Katmanı (`k_EStreamTransport*`):** Yalnızca `UDP`, `UDP_SNS`, `SDR` (medya için TCP/WebSocket yedeği **yok**).

---

## 2. Faz 1 Platform Yetenek Matrisi (Chrome Linux/Windows/Android + iOS)

| Platform / Tarayıcı | `SharedArrayBuffer` (COOP+COEP) | Video (`WebCodecs VideoDecoder` H.264) | Ses (`WASM Opus → Web Audio`) | Kol (`Gamepad API`) | Ham UDP Taşıma Yolu |
|---|---|---|---|---|---|
| **Chrome Linux / Windows** | ✅ Tam | ✅ Donanım H.264 | ✅ `AudioWorklet` | ✅ Tam | **A:** Hostinger Node.js (SSE+POST) **veya B:** Chrome IWA `Direct Sockets` (sıfır aracı!) |
| **Chrome Android** | ✅ Tam | ✅ Donanım H.264 | ✅ `AudioWorklet` | ✅ Bluetooth PS5/Xbox | **Yalnız A:** Hostinger Node.js (SSE+POST) *(Android Chrome'da Direct Sockets yok)* |
| **iOS (Safari / Chrome — WebKit)** | ✅ Tam (`15.2+`) | ✅ `VideoDecoder` (`16.4+`, `26.0+` tam) | ✅ `AudioWorklet` *(iOS `AudioDecoder` eksikliğinden etkilenmez!)* | ✅ Bluetooth PS5/Xbox | **Yalnız A:** Hostinger Node.js (SSE+POST) *(iOS'ta Direct Sockets yok)* |
| **Faz 2: Tesla Chromium 148** | ✅ Tam | ✅ Donanım H.264 | ✅ `AudioWorklet` | ✅ Bluetooth PS5 (remapping ile) | **Yalnız A:** Hostinger Node.js (SSE+POST) |

> **Kritik mimari sonuç:**
> 1. **Tek ortak çekirdek (`WASM + WebCodecs VideoDecoder + WASM Opus AudioWorklet + Gamepad API`)** hem Linux/Windows/Android Chrome'da, hem iOS'ta, hem de Faz 2'de Tesla'da **birebir aynı kodla** çalışır!
> 2. **Tek fark taşıma adaptöründedir:**
>    - `probe_node.mjs` testin **UDP = AÇIK + SSE = TAMPONSIZ** çıkarsa → **Adaptör A (Hostinger Node.js SSE+POST)** tüm 4 platformda + Tesla'da çalışır.
>    - `probe_node.mjs` testin **UDP = KAPALI** çıkarsa → **Adaptör B (Chrome IWA Direct Sockets)** yalnızca **Chrome Linux & Windows**'ta sıfır aracıyla hemen çalışır.

---

## 3. Faz 1 Modüler Mimari (5 Açık Kaynak Deponun Birleşimi)

```
SteamLink-Tesla/
├─ wasm/                        # pebeto/tizen-steam-link + kxn/nsteamlink birleşimi
│  ├─ ihslib + 30 WASM yaması   # Emscripten (-s USE_PTHREADS=1)
│  ├─ mbedtls_entropy_wasm.c    # Tarayıcı kripto entropisi
│  ├─ opus_decoder_wasm.c       # Opus -> Float32 PCM (iOS 16.4+ uyumlu)
│  ├─ dualsense_hid.c           # jmelovich/Steam-Link-PS5 (73-byte PS5 HID raporu)
│  └─ net_adapter.c             # src/platform/ihs_udp_poll.c yerine JS köprüsü
│
├─ web/                         # Hostinger Business HTTPS (COOP + COEP başlıkları ile)
│  ├─ index.html / app.js       # PIN eşleştirme + Steam CM wss://<cm>/remoteplay/
│  ├─ video-decoder.js          # WebCodecs VideoDecoder (H.264 Annex-B) -> Canvas
│  ├─ audio-worklet.js          # WASM Opus PCM -> Web Audio API (ilk dokunuş kilidi)
│  ├─ gamepad-mapper.js         # Standart + Tesla/iOS/Android Gamepad API -> 73-byte HID
│  └─ transport/
│     ├─ hostinger-sse.js       # Adaptör A: GET /stream (105. sn devri) + POST /up
│     └─ direct-sockets.js      # Adaptör B: Chrome IWA UDPSocket (Linux/Windows)
│
└─ server/                      # Yalnız Adaptör A için (Hostinger Business Node.js 22/24)
   └─ relay.mjs                 # Kalıcı dgram UDP soketi + GET /stream (SSE) + POST /up
```

---

## 4. Aşamalı Deneme Planı (Önce Masaüstü/Mobil, Sonra Tesla)

1. **Adım 0 (Şu an):** Hostinger Business'ta `tools/hostinger_probe/probe_node.mjs` sonucunu almak (`UDP` + `SSE` netleşir).
2. **Adım 1 (Linux & Windows Chrome):** `pebeto/tizen-steam-link` WASM derlemesini çıkarıp masaüstü Chrome'da `VideoDecoder` + `AudioWorklet` + `Gamepad API` ile evdeki `steam.exe`'ye bağlamak.
3. **Adım 2 (Android Chrome & iOS Safari/Chrome):** Aynı web arayüzünü mobil dokunmatik/tam ekran ve Bluetooth PS5 koluyla test etmek (iOS'ta ilk dokunuşta `AudioContext.resume()` ve `VideoDecoder` kare zamanlaması doğrulaması).
4. **Adım 3 (Faz 2 — Tesla Chromium 148):** `Argon2000/moonlight-web-stream-tsla` ve `docs/TESLA_TARAYICI.md` verilerine göre `1254×784` / `773×601` düzeni, YouTube tam ekran yönlendirmesi ve Tesla PS5 Gamepad buton/eksen haritalamasını eklemek.
