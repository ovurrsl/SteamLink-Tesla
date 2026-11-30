# Vercel Değerlendirmesi ve Açık Kaynak Steam Remote Play Ekosistemi (30 Kasım 2026)

Hazırlayan: Antigravity.
İşaretler: **[Kaynak]** = resmi belge / depo kodu. **[Gözlem]** = GitHub API üzerinden doğrudan incelenen dosya/ağaç. **[Tahmin]** = mühendislik çıkarımı.

---

## 1. Vercel Üzerinde Yapılabilir mi? (Kasım 2026 Resmi Belgeleriyle)

**Kısa hüküm:** **Hayır — oyun akışı köprüsü olarak uygun değil.** Vercel'de 2026'da önemli bir yenilik geldi (yerel WebSocket desteği), ancak **3 sert engel** (5 dk zorunlu kesinti, 10 GB aylık Fast Origin Transfer kotası ve açık Proxy/VPN AUP yasağı) Vercel'i yalnızca **statik ön yüz barındırıcısı** düzeyinde bırakır (bunu elindeki Hostinger Business zaten yapıyor).

| Özellik / Limit | Vercel Hobby (Ücretsiz) | Vercel Pro ($20/ay) | Bizim Projeye Etkisi |
|---|---|---|---|
| **Gelen WebSocket** | ✅ **Destekleniyor** (Public Beta, Fluid Compute, `ws` / `Socket.IO` / `upgradeWebSocket`) **[Kaynak]** [Vercel WebSockets](https://vercel.com/docs/functions/websockets), [KB Guide](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections) | ✅ Destekleniyor | Hostinger'dan farklı olarak gelen WebSocket açık; ancak aşağıdaki 3 engel yüzünden kullanılamıyor. |
| **Maks. Bağlantı Süresi** | **300 sn (5 dakika)** — süre dolunca zorla kapanır (*"Nothing holds it open past that ceiling"*) **[Kaynak]** [Vercel Functions Limits](https://vercel.com/docs/functions/limitations) | 800 sn (~13 dk) / 1800 sn beta | Yeniden bağlanmada istek **farklı instance'a** düşebilir (*"not guaranteed to reach the same instance"*); her 5 dakikada UDP oturumu kopar/donar. |
| **Bant Genişliği Kotası** | **Fast Origin Transfer: 10 GB/ay** + Fast Data Transfer: 100 GB/ay **[Kaynak]** [Vercel Pricing](https://vercel.com/docs/pricing), [Fair Use](https://vercel.com/docs/limits/fair-use-guidelines) | Kullanım bazlı ($0.06–$0.15/GB) | WebSocket trafiği hem Fast Data hem **Fast Origin Transfer** kotasından düşer **[Kaynak]** [Vercel WebSockets](https://vercel.com/docs/functions/websockets). 10–15 Mbps oyun akışı saatte ~4.5–6.5 GB harcar → **Hobby kotası ayda ~1.5–2 saatte dolar!** |
| **Aktif CPU Kotası** | **4 saat/ay** (2 GB / 1 vCPU) **[Kaynak]** [Vercel Pricing](https://vercel.com/docs/pricing) | Kullanım bazlı | Sürekli yüksek paket/sn işlemede sınırlı. |
| **Giden Ham UDP (`dgram`)** | AWS Lambda tabanlı (resmi olarak desteklenmiyor/garanti edilmiyor, simetrik NAT) **[Tahmin]** | Aynı | Test edilse bile aşağıdaki AUP yasağı yüzünden üretimde kullanılamaz. |
| **⚠️ Kullanım Politikası (AUP)** | **AÇIK YASAK:** *"Scrape, **proxy, act as a VPN**, or host media for hot-linking"* **[Kaynak]** [Vercel AUP (Nisan 2026)](https://vercel.com/legal/acceptable-use-policy) | Aynı | Ham UDP/video tünelleme proxy'si doğrudan Vercel AUP ihlalidir ve hesap askıya alma riski taşır. |

**Sonuç:** Vercel'i araya köprü olarak koymak hem **AUP ihlali** hem de **ayda ~2 saatlik 10 GB kota duvarı** + **5 dakikalık zorunlu kopma** nedeniyle elenir. Statik WASM/HTML barındırmak için zaten elindeki **Hostinger Business + Domain** fazlasıyla yeterlidir.

---

## 2. Açık Kaynak & GitHub Depo Taraması (Kasım 2026 — 5 Altın Depo!)

Daha önce *"ihslib'i sıfırdan Emscripten/WASM'a port etmek 4–8 hafta sürer"* tahminini yapmıştık. GitHub API ile yapılan derin taramada, **Kasım 2026 itibarıyla aktif ve en zor mühendislik problemlerini şimdiden çözmüş 5 açık kaynak depo** tespit edildi:

### 2.1 `pebeto/tizen-steam-link` ⭐ (EN BÜYÜK KEŞİF — `ihslib` WASM Derlemesi ZATEN Hazır!)
- **Repo:** [github.com/pebeto/tizen-steam-link](https://github.com/pebeto/tizen-steam-link) (`57★`, Lisans: `GPL-3.0`, son güncelleme: **28 Kasım 2026**) **[Gözlem]**
- **Ne yapmış?** Samsung Tizen TV web uygulaması için **`ihslib` + `mbedTLS 3.6` + `protobuf-c` + `Opus`** yığınını **Emscripten (`-s USE_PTHREADS=1`) ile doğrudan WebAssembly (`WASM`) olarak derlemiş!** **[Gözlem]** (`CMakeLists.txt`, `docs/how-it-works.md`)
- **Hazır çözdüğü kritik WASM/Steam sorunları (`patches/ihslib/` — 30 yama!):**
  - `0004-timer-thread-worker-signature.patch`: Emscripten Web Worker zamanlayıcı iş parçacığı imzası.
  - `0012-packet-timestamp-overflow.patch`: 32-bit WebAssembly'de paket zaman damgası taşma hatasının 64-bit çözümü.
  - `0005-control-cumulative-ack.patch`, `0006`–`0007` (kayıp kare atlama), `0009-unreliable-fec.patch` (FEC), `0026-adaptive-bitrate.patch`, `0027-keep-playing-after-loss.patch`.
  - `0015-hid-poll-250hz.patch`: 250 Hz gamepad yoklama.
  - `src/platform/mbedtls_entropy_wasm.c`: WASM içinde kriptografik entropi sağlayıcı.
  - **`src/platform/ihs_udp_poll.c`:** `ihslib`'in SDL/POSIX UDP katmanını temizce soyutlayan değiştirilebilir UDP backend'i!
- **Eksik parçası:** Yalnızca yerel ağ (LAN) keşif/akış destekliyor; internet üzerinden **Cloud Pairing + Valve SDR** için `kxn/nsteamlink` ile birleştirilmesi gerekiyor.
- **Önemli tarayıcı notu:** `-s USE_PTHREADS=1` (`SharedArrayBuffer`) için sunucunun şu iki HTTP başlığını göndermesi gerekir (Hostinger `.htaccess` / Node.js'te 2 satır):
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Embedder-Policy: require-corp`

### 2.2 `kxn/nsteamlink` ⭐ (İnternetten Bulut PIN Eşleştirme + Valve SDR Rölesi)
- **Repo:** [github.com/kxn/nsteamlink](https://github.com/kxn/nsteamlink) (`56★`, son güncelleme: **30 Kasım 2026**) **[Gözlem]**
- **Ne yapmış?** `ihslib` + `GameNetworkingSockets` üzerine:
  - Steam hesabı olmadan 4 haneli PIN bulut eşleştirme (`wss://<cm>/remoteplay/`),
  - İnternetten PC keşfi ve durum takibi,
  - **Valve SDR (Steam Datagram Relay)** üzerinden internetten akış eklemiş.
- **Belgeleri:** `docs/STEAM_REMOTE_PLAY_NETWORKING.md` (tüm CM WebSocket + SDR el sıkışma akışını belgeler).

### 2.3 `jmelovich/Steam-Link-PS5` ⭐ (PS5 DualSense 73 Baytlık Tam Steam HID Raporu)
- **Repo:** [github.com/jmelovich/Steam-Link-PS5](https://github.com/jmelovich/Steam-Link-PS5) (`10★`, Lisans: `GPL-3.0`, son güncelleme: **28 Kasım 2026**) **[Gözlem]**
- **Ne yapmış?** Yamalı `ihslib` üzerinde **PS5 DualSense** VID/PID bildirimi ve Steam'in **73 baytlık kontrolcü raporunu** (tüm tuşlar, analoglar, tetikler, jiroskop/ivmeölçer, 2 parmak touchpad, titreşim/lightbar) birebir uygulamış. Kullanıcının Tesla'daki **PS5 Bluetooth kolu** için hazır referans!

### 2.4 `beudbeud/plume` (Minimal C + SDL3 + FFmpeg Referans İstemcisi)
- **Repo:** [github.com/beudbeud/plume](https://github.com/beudbeud/plume) (son güncelleme: **11 Kasım 2026**) **[Gözlem]**
- `beudbeud/ihslib` (`plume` dalı) üzerinde ~1.500 satırlık sade C istemcisi (Raspberry Pi 5'te 1080p60). Temiz protokol çağrı akışı için referans.

### 2.5 `Argon2000/moonlight-web-stream-tsla` (Tesla Chromium Tarayıcısı Ön Yüz Referansı)
- **Repo:** [github.com/Argon2000/moonlight-web-stream-tsla](https://github.com/Argon2000/moonlight-web-stream-tsla) (son güncelleme: **9 Eylül 2026**) **[Gözlem]**
- Moonlight protokolü (PC'de Sunshine istediği için) **kullanılmayacak**; ancak bu deponun **tarayıcı ön yüzü** Tesla Chromium için kritik 3 çözümü hazır gösteriyor:
  1. `canvas` + **WebCodecs H.264** donanım çözme hattı,
  2. İstemci tarafı ses çözme + ilk dokunuşta `AudioContext` kilidi açma,
  3. **Tesla Bluetooth Gamepad API** buton/eksen haritalama düzeltmeleri.

---

## 3. Bu 5 Açık Kaynak Parçanın Birleşimi (Tek Çekirdek, İki Taşıma Adaptörü)

`pebeto/tizen-steam-link` sayesinde `ihslib` → WASM derlemesi sıfırdan yazılmayacak; tahmini prototip eforu **4–8 haftadan ~2–4 haftaya [Tahmin]** iniyor:

```
┌───────────────────────────────────────────────────────────────────────┐
│  Tarayıcı Çekirdeği (Hostinger Business HTTPS + COOP/COEP)            │
│  1. WASM Protokol: pebeto/tizen-steam-link (ihslib + 30 WASM yaması)  │
│  2. İnternet/SDR:  kxn/nsteamlink (CM wss:// PIN + SDR mantığı)       │
│  3. PS5 Kolu:      jmelovich/Steam-Link-PS5 (73-byte DualSense HID)   │
│  4. Tesla UI:      Argon2000 desenleri (WebCodecs Canvas + Gamepad)   │
│                                                                       │
│  Tek Değişen Katman: src/platform/ UDP Adaptörü                       │
│   ├─ Adaptör 1 (Hostinger UDP=AÇIK çıkarsa): Hostinger Node.js SSE+POST│
│   │    → Hem Tesla Chromium 148 hem Chrome!                           │
│   └─ Adaptör 2 (Hostinger UDP=KAPALI çıkarsa): Chrome Direct Sockets  │
│        → Yalnız masaüstü Chrome IWA (sıfır aracı, sıfır maliyet!)     │
└───────────────────────────────────────────────────────────────────────┘
```

*(Lisans notu: `tizen-steam-link` ve `Steam-Link-PS5` GPL-3.0, `ihslib` LGPL-3.0 lisanslıdır; bu depolardan kod/yama kullanılırsa proje GPL-3.0 uyumlu açık kaynak olarak tutulmalıdır.)*
