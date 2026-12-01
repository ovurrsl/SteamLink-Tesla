# SteamLink-Tesla

Evdeki Windows bilgisayarınızda çalışan **resmi Steam** uygulamasını (`127.0.0.1`), açık kaynaklı ve `.exe` olmayan bir Node.js köprüsü (`pc-bridge`) ve WebRTC P2P/TURN üzerinden doğrudan **Tesla araç tarayıcısına** veya masaüstü/mobil Chrome tarayıcısına aktaran proje.

## Mimari

```text
[Evdeki PC: Resmi Steam]
   └── 127.0.0.1:27036/27031 (Keşif, PIN eşleştirme, H.264/Opus, RemoteHID)
          │
          ▼
[pc-bridge/bridge.mjs — Saf Node.js (.exe yok)]
   ├── Hostinger'a yalnızca ilk WebRTC el sıkışması (SDP/ICE) için bağlanır
   ├── Dahili TURN (UDP 3478 / TCP 3479) + UPnP ile her ağdan P2P erişim
   └── Yerel durum & PIN paneli: http://127.0.0.1:47989/
          │
          │  WebRTC P2P (H.264/HEVC/AV1 + 10ms Opus stereo + DataChannel HID)
          ▼
[Tarayıcı: Tesla Chromium / Masaüstü Chrome]
   ├── 1:1 Steam Link APK/Linux arayüzü (web/ -> server/public/)
   └── DualSense tam destek (W3C Gamepad API + WebHID + Dokunmatik Kontrolcü)
```

- **Hostinger (`server/index.mjs`):** Yalnızca statik arayüzü (`server/public/`, Brotli/Gzip + sürüm bazlı uzun önbellek) ve ilk WebRTC sinyalleşmesini taşır; görüntü/ses/girdi trafiği Hostinger'dan geçmez.
- **Çok Kullanıcılı İzolasyon:** Hesap kayıt/giriş (`/api/account/*`), 8 haneli PC bağlama kodu (`/api/claim`) ve yeni tarayıcılar için tek seferlik 4 haneli **Cihaz Onayı** PIN kilidi (`device-lock.mjs`).

## Hızlı Başlangıç (PC Köprüsü)

1. `pc-bridge/` klasöründeki `BASLAT.bat` dosyasına çift tıklayın (veya terminalde çalıştırın):
   ```powershell
   cd pc-bridge
   npm install
   node bridge.mjs
   ```
2. Terminalde ve http://127.0.0.1:47989/ adresinde görünen **8 haneli bağlama kodunu** not alın.
3. Sitede **Ayarlar > Bilgisayar** bölümünden hesap oluşturup/giriş yapın ve 8 haneli kodu girerek **Bu PC'yi Bağla**'ya basın.
4. **Oynamaya Başla**'ya bastığınızda:
   - İlk tarayıcı bağlantısında http://127.0.0.1:47989/ ekranındaki 4 haneli **Cihaz Onayı PIN**'ini girin (tarayıcı bir kez onaylanır).
   - Steam henüz eşleştirilmemişse, tarayıcıda girdiğiniz 4 haneli PIN'i Windows Steam'in Remote Play penceresinde onaylayın.

## Öne Çıkan Özellikler

- **1:1 Steam Link Arayüzü (`web/`):** Resmi Steam Link APK/Linux `shell.qss` tasarımı, ekran akışları (`CPanelLogo`, `CPanelWelcome`, `CPanelMain`, `CPanelComputers`, `CPanelSettings`, `CPanelStreaming`, `CPanelControllers`, `CPanelSupport`, `CPanelDialog`), Tesla (`1254x784`, `773x601`, `1920x1200`) ve masaüstü (`1280x720`) uyumu, yayın içi `CControllerOverlay` ve çoklu dokunmatik sanal kontrolcü.
- **Tam DualSense Desteği:**
  - **Tier 1 (`web/gamepad-map.js`):** Tesla ve tüm tarayıcılarda standart W3C Gamepad API (tüm 19 tuş: PS, Dokunmatik Tık, Mikrofon Sessiz dahil; analog tetikler/çubuklar; `vibrationActuator`).
  - **Tier 2 (`web/dualsense-hid.js`):** Masaüstü Chromium'da WebHID USB (`0x01`/`0x02`) ve Bluetooth (`0x31` + IEEE CRC32) üzerinden 2 noktalı dokunmatik yüzey, 6 eksen IMU, DualSense Edge pedallar, adaptif tetikler, ışık çubuğu, haptik ve otomatik Gamepad API fallback.
- **Düşük Gecikmeli Ses & Görüntü:** Ayrılmış video/ses `MediaStream` hatları, 10 ms Opus TOC kilitli RTP zaman damgaları ve WebRTC DataChannel NACK/ABR.

## Geliştirme ve Doğrulama

```powershell
# web/ -> server/public/ senkronizasyonu ve SHA-256 doğrulaması
node tools/sync-public.mjs
node tools/sync-public.mjs --check

# Tüm birim, DualSense ve başsız tarayıcı E2E testleri (60 test)
cd pc-bridge
node --test
```

Detaylı referans izlenebilirliği ve mimari belgeler için [`docs/ANALYSIS_TRACEABILITY.md`](docs/ANALYSIS_TRACEABILITY.md) ve [`docs/SISTEM_IYILESTIRME_RAPORU.md`](docs/SISTEM_IYILESTIRME_RAPORU.md) dosyalarına bakın.
