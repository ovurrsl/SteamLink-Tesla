# SteamLink-Tesla — Yerel Devam ve Devir Teslim Notları (2026-11-30)

Bu belge, bulut oturumunda elde edilen tüm teknik bulguları, canlı donanımda doğrulanan kilometre taşlarını ve yerelde (Cursor / Antigravity / manuel) kalınan yerden kesintisiz devam etmek için gereken tüm adımları özetler.

---

## 1. Kesinleşen Kullanıcı Kuralları ve Kısıtlar

- **VPS yok, Cloudflare/ücretli 3. parti proxy yok, araya telefon koyma yok, ek ev donanımı yok.**
- **Hostinger Business yükü minimum + kesintisiz bağlantı:** `server/index.mjs` yalnızca statik web arayüzünü sunar ve ilk ~1 saniyelik WebRTC P2P sinyalleşmesini (`SSE` + `POST`) yapar. WebRTC P2P (`DataChannel`) açıldığı anda Hostinger SSE bağlantısı kapatılır (**0 medya yükü, 0 zaman aşımı kesintisi**).
- **PC yazılımı %100 açık kaynak olacak, derlenmiş `.exe` olmayacak:** `pc-bridge/bridge.mjs` (Node.js) + çift tıklanabilir `pc-bridge/BASLAT.bat` (`$HOME\Desktop\SteamLink-Tesla.lnk`).
- **Resmi Steam Link (`steam.exe`) protokolü kullanılacak.**
- **Prototip aşaması (`v0.1–v0.3`):** Parola / 2FA / ekstra oturum engeli şimdilik kapalı; önce uçtan uca canlı görüntü+ses+kontrol çalıştırılacak, ardından `docs/GUVENLIK_MIMARISI.md` katmanı eklenecek.
- **Web arayüzü:** Resmi Steam Link 1.4.9 APK ile birebir aynı görsel dil (koyu lacivert radyal Big Picture, çoklu PC rafı, "Oynamaya Başla", 4 haneli PIN modalı, Ayarlar, alt A/X/Y/B çubuğu, tam ekran `<video>`).
- **Hedef platformlar:** Faz 1 = Chrome (Windows, Linux, Android) + iOS; Faz 2 = Tesla Chromium 148 (PS5 Bluetooth kol + isteğe bağlı klavye/fare).

---

## 2. Canlı Ortam ve Donanım Özeti

- **Windows 11 PC:** `Z890` (RTX 5070, Core Ultra 9 285K, 48 GB DDR5, 1 Gbps down / 100 Mbps up, resmi `steam.exe` çalışıyor).
  - Yerel repo: `%USERPROFILE%\SteamLink-Tesla`
  - Masaüstü kısayolu: `%USERPROFILE%\Desktop\SteamLink-Tesla.lnk` → `pc-bridge\BASLAT.bat` (otomatik `git pull` + `node bridge.mjs`).
  - Kayıtlı Steam eşleşmesi: `pc-bridge/steam_creds.json` (`steamId=76561198280598169`, `git` tarafından takip edilmez).
- **Hostinger Business Node.js:**
  - Canlı alan adı: `https://breezy-dodgerblue-rabbit-18.hostingersite.com`
  - GitHub kaynağı: `ovurrsl/SteamLink-Tesla` (`main`), Root Directory: `server`, Entry File: `index.mjs`, Node.js `v24.22.3`, SSH açık.
  - **Ampirik test sonucu (`tools/hostinger_probe/probe_node.mjs`):** Gerçek zamanlı SSE açık, dışarı `wss://` açık, **dışarı ham UDP `send EPERM` ile engelli** (bu yüzden Hostinger'da Steam UDP istemcisi çalıştırılamaz; yalnızca WebRTC sinyalleşme yapılır).
- **Steam Link 1.4.9 APK Tersine Mühendislik (REA) Özeti:**
  - `libsteamwebrtc.so` ölü/kullanılmıyor (`k_EStreamTransportWebRTC_OBSOLETE = 3`). Aktif tüm Steam medya taşımaları UDP (`UDP=1`, `UDP_SNS=5`, `SDR=4`).
  - Tesla'da 2026 itibarıyla 3. parti yerel infotainment uygulama mağazası/SDK'sı yok (`developer.tesla.com` yalnızca Fleet API); tek resmi 3. parti yüzey Chromium tarayıcı.

---

## 3. Canlı Doğrulanmış Kilometre Taşları (`HEAD: 0cb464b`)

| Sürüm | Kapsam | Dosyalar | Durum |
|---|---|---|---|
| **v0.1** | Hostinger sinyalleşme + Steam Link UI + `werift` WebRTC P2P | `server/index.mjs`, `web/*`, `server/public/*`, `pc-bridge/bridge.mjs`, `pc-bridge/BASLAT.bat` | **CANLI DOĞRULANDI** (`ICE: connected`, `DataChannel: input` açıldı, fare tıklamaları P2P ile PC'ye ulaştı, Hostinger SSE kapandı) |
| **v0.2** | Gerçek Steam Link 4 haneli PIN eşleştirme (`RSA-OAEP-SHA1` + `X25519` + `SHA256` + `AES-256-ECB/CBC`) | `pc-bridge/steam-auth.mjs` | **CANLI DOĞRULANDI** (Windows'ta gerçek Steam PIN penceresi açıldı, eşleştirme tamamlandı, `steamId=76561198280598169` kaydedildi) |
| **v0.3a** | Steam `StartStreaming` + `ProofRequest/Response` + ICE yarış durumu düzeltmesi + `device_token` düzeltmesi | `pc-bridge/steam-stream.mjs`, `pc-bridge/bridge.mjs`, `web/app.js` | **KOD HAZIR (`0cb464b`), CANLI TEST BEKLİYOR** |

---

## 4. Kritik Protokol Notları ve Çözülen Tuzaklar

Yerelde geliştirme yaparken aynı hatalara tekrar düşmemek için doğrulanan kurallar:

1. **Steam `device_token` türetmesi (`ihslib` PR #4 `base.c`):**
   - `device_token` rastgele 32 bayt **değildir**.
   - Mutlaka `SymmetricEncrypt(u64le(deviceId), secretKey)` şeklinde hesaplanmalıdır (`0cb464b` ile düzeltildi). Aksi halde Steam `StreamingResponse` içinde `result=1` (`k_ERemoteDeviceStreamingUnauthorized`) döner.
2. **Steam `ERemoteDeviceStreamingResult` kodları:**
   - `0` = `Success`, `1` = `Unauthorized`, `2` = `ScreenLocked`, `3` = `Failed`, `4` = `Busy`, `5` = `InProgress`.
3. **Steam UDP 27036 Paket Çerçevesi (`ihslib` `IHS_ClientSend`):**
   - Magic: `FF FF FF FF 21 4C 5F A0` + `uint32LE(headerLen)` + `header` + `uint32LE(bodyLen)` + `body`.
   - `CMsgRemoteClientBroadcastHeader`: yalnızca field `1` (`client_id = deviceId`) ve field `2` (`msg_type`).
   - Simetrik şifreleme: İlk 16 bayt `AES-256-ECB` (padding yok) ile şifrelenmiş IV, devamı `AES-256-CBC` (PKCS7).
4. **WebRTC ICE Yarış Durumu (Race Condition):**
   - `werift` yerel ICE adaylarını `Answer` POST'u tamamlanmadan ateşleyebiliyor. `bridge.mjs` ve `web/app.js` artık `Offer`/`Answer` uygulanana kadar ICE adaylarını kuyruğa alıyor (`15ae93f`).
5. **Hostinger Monorepo & LiteSpeed SSE:**
   - `web/` klasöründe yapılan her değişiklik `server/public/` içine de kopyalanmalı (`cp web/* server/public/`).
   - LiteSpeed SSE yanıt başlıklarını ilk chunk yazılana kadar tamponlar; her SSE uç noktasında açılışta anında `event: ready` gönderilmelidir.
6. **Çift CGNAT (Mobil 4G/5G ↔ Ev Fiberi):**
   - Aynı LAN / ev Wi-Fi üzerinde WebRTC P2P doğrudan bağlanır (`ICE: connected`).
   - Mobil 4G/5G ile ev fiberi arasında çift CGNAT varsa ICE `checking` aşamasında kalır; Faz 2'de IPv6 / router UDP port yönlendirme veya TURN desteği eklenecektir.

---

## 5. Sıradaki Adımlar (Yerelde Kaldığımız Yer)

### Adım 1 — `v0.3a` Doğrulaması (Hemen)
1. Masaüstündeki **`SteamLink-Tesla`** kısayoluna çift tıklayın (`0cb464b` otomatik çekilir).
2. PC Chrome'da (veya ev Wi-Fi'ında) **"Oynamaya Başla"** deyin.
3. Terminalde şu çıktının geldiğini ve Steam Big Picture'ın açıldığını doğrulayın:
   `[steam-stream] BAŞARILI! Steam akışı hazır -> UDP 127.0.0.1:<port> (sessionKey=32 bayt)`

### Adım 2 — `v0.3b`: Canlı H.264 Görüntü + Opus Ses + Kontrol (`pc-bridge/steam-session.mjs`)
Referans kaynak: `mariotaku/ihslib/src/session/` (`session.c`, `frame.c`, `channel_control.c`, `channel_video.c`, `channel_audio.c`, `channel_input.c`).
1. `127.0.0.1:<port>` adresine UDP soketi açıp Steam oturum paket protokolünü başlat:
   - `Connect` / `ConnectACK`
   - `k_EStreamControlAuthenticationRequest` / `AuthenticationResponse` (`sessionKey` ile HMAC/AES)
   - `NegotiationInit` / `NegotiationSetConfig` (**H.264** video + **Opus** ses + `1920x1080` veya `1280x720`)
   - `StartVideoData` & `StartAudioData`
2. Gelen Steam video karelerini (Annex-B H.264 NAL birimleri) `werift` `MediaStreamTrack` (`kind: "video"`) üzerinden H.264 RTP (tek NAL + FU-A parçalama) ile, Opus karelerini `MediaStreamTrack` (`kind: "audio"`) üzerinden Opus RTP ile doğrudan tarayıcı `<video id="remoteVideo">` öğesine bas.
3. WebRTC `DataChannel` (`input`) üzerinden gelen Gamepad (`gp`), Klavye (`kd`/`ku`) ve Fare (`mm`/`md`/`mu`) mesajlarını Steam kontrol kanalına çevir:
   - Gamepad → `RemoteHID (106)`
   - Klavye → `InputKeyDown (58)` / `InputKeyUp (59)`
   - Fare → `InputMouseMotion (54)` / `InputMouseDown (56)` / `InputMouseUp (57)`

### Adım 3 — `v0.4`: Mobil / Tesla Chromium 148 & Güvenlik Sertleştirme
- Android Chrome, iOS Safari/Chrome ve Tesla Chromium 148 (PS5 DualSense Bluetooth kol) testleri.
- Dış ağ / 4G-5G erişimi (IPv6 / router UDP port / isteğe bağlı TURN).
- `docs/GUVENLIK_MIMARISI.md` içindeki erişim koruma ve hız sınırlama kurallarının eklenmesi.
