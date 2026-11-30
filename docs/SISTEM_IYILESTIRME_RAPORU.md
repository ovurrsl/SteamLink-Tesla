# SteamLink-Tesla — Sistem İyileştirme ve Düşük Gecikme Araştırma Raporu (v0.5)

Bu rapor; depodaki protokol/mimari belgeleri (`docs/B_PLANI_PROTOKOL_KOPRUSU.md`, `docs/VERCEL_VE_ACIK_KAYNAK_ANALIZ.md`, `docs/YEREL_DEVAM_NOTLARI.md`, `docs/TESLA_TARAYICI.md`, `docs/ARASTIRMA.md`) ile `pc-bridge` (`werift`, `steam/session.mjs`, `rtp.mjs`, `bridge.mjs`) kaynak kodunun incelenmesine dayalı teknik kök neden analizini ve sonraki iyileştirme yol haritasını özetler.

---

## 1. Ses Gecikmesi Kök Nedenleri ve v0.5 Çözümleri

Canlı `steam.exe` testlerinde gözlenen ses gecikmesi ve tampon şişmesi üç birleşik etkenden kaynaklanıyordu:

### 1.1 A/V Ortak `MediaStream` Dudak Senkronu Tamponlaması
- **Kök neden:** `pc-bridge/bridge.mjs` içinde `videoTrack` ve `audioTrack` tek bir `MediaStream([videoTrack, audioTrack])` içine ekleniyordu. Chromium WebRTC motoru, aynı `msid` (MediaStream ID) altındaki ses ve video izlerini *A/V lip-sync* için birbirine kilitler; video tarafında H.264 kare birleştirme, NACK veya anahtar kare beklentisi oluştuğunda ses tamponu yapay olarak geride tutulur.
- **v0.5 Çözümü:**
  - `pc-bridge/bridge.mjs` (`createBridgeSession`): `videoStream = new MediaStream()` ve `audioStream = new MediaStream()` ayrıldı; her `track` önce kendi akışına (`videoStream.addTrack(videoTrack)`, `audioStream.addTrack(audioTrack)`) eklendi ve `pc.addTrack(...)` ile iki ayrı `a=msid:` hattı üretildi. (`werift` içinde `RTCRtpSender.streamId`, `track.streamId` üzerinden okunduğu için `addTrack` öncesi akışa bağlamak kritik.) Mevcut test uyumluluğu için `mediaStream: videoStream` korundu.
  - Tarayıcı tarafı (`web/`): Video `<video id="remoteVideo" muted>` üzerinde tutulurken ses tamamen bağımsız `<audio id="remoteAudio" autoplay>` öğesine yönlendirilir ve `ev.receiver.playoutDelayHint = 0` / `jitterBufferTarget = 0` uygulanır.

### 1.2 Opus RTP Zaman Damgası Kayması (Steam Timestamp vs Opus TOC)
- **Kök neden:** `pc-bridge/bridge.mjs` içindeki `emitOpusFrame`, Steam'in `IHS_SessionDataFrameHeader` içindeki ham 32-bit `timestamp` alanını mikrosaniye (`1_000_000`) varsayıp `lastAudioRtpTs + Math.round((deltaUs * clock) / 1_000_000)` ile RTP zaman damgası üretiyordu. Steam'in dahili saat ölçeği (ör. 16.16 sabit nokta veya atlamalı sayaçlar) Opus çerçevesinin gerçek örnek süresiyle uyuşmadığında Chrome RTP alıcısı yapay saat kayması (clock skew) algılayıp jitter tamponunu yüzlerce milisaniyeye/saniyelere şişirir.
- **v0.5 Çözümü:**
  - `pc-bridge/bridge.mjs` (`emitOpusFrame`) ve `pc-bridge/rtp.mjs` (`OpusRtpPacketizer.packetizeFrame`): RTP zaman damgası artışı artık **yalnızca** RFC 6716 Section 3.1 Opus TOC baytından okunan `getOpusFrameSamples(audioData, 48000)` değerinden (ör. 10 ms → 480 örnek, 20 ms → 960 örnek) türetilir; Steam ham `timestamp` farkı kullanılmaz.
  - Canlı `steam.exe` çerçevelemesini doğrulamak için oturumdaki ilk 3 Opus paketinin boyutu, TOC hex değeri (`0x..`) ve çözümlenen örnek/ms süresi `[steam-audio]` etiketiyle loglanır.

### 1.3 Düşük Gecikmeli Opus SDP ve Sıfır Kuyruklu İletim
- **v0.5 SDP Ayarı (`createRtcPeerConnection`):** `useOPUS({ parameters: 'minptime=10;ptime=10;maxptime=20;useinbandfec=1;stereo=1;sprop-stereo=1' })` ile `werift` tarafında 10–20 ms çerçeveleme, stereo ve kayıp direnci (in-band FEC) ilan edilir (`werift` içinde `findCodecByMimeType` MIME bazlı eşleştirme yaptığı için SDP müzakeresini kırmaz).
- **Anlık Yayım (`pc-bridge/steam/session.mjs`):** `_handleIncomingDatagram` → `_handleUnreliablePacket` (parçasız paketlerde doğrudan) → `_deliverCompleteFrame` → `_handleDataFrame` → `_handleAudioData` hattında hiçbir ara kuyruk, zamanlayıcı veya gereksiz `Buffer.from` kopyası tutulmadan `'audio'` olayı senkron olarak tetiklenir.

---

## 2. Video Gecikmesi, Ağ Dayanıklılığı ve Kalite Yol Haritası

Depodaki açık kaynak analizlerinden (`mariotaku/ihslib`, `pebeto/tizen-steam-link`, `kxn/nsteamlink`, `MrCreativ3001/moonlight-web-stream`, `Argon2000/moonlight-web-stream-tsla`, `Selkies`) çıkarılan sonraki adım önerileri:

### 2.1 Tarayıcı Video Çözme: `<video>` vs Doğrudan `WebCodecs` (`VideoDecoder`)
| Yaklaşım | Avantaj | Dezavantaj / Risk | Ne Zaman Seçilmeli? |
|---|---|---|---|
| **Mevcut WebRTC + `<video>`** | Sıfır ek paketleyici, tarayıcı uyumluluğu yüksek, `werift` ile hazır | Tarayıcı dahili medya oynatıcı kuyruğu (özellikle MCU2 Atom gibi yavaş GPU/CPU'larda 1–3 kare ek gecikme) | Varsayılan kararlı mod (v0.5) |
| **WebCodecs `VideoDecoder` + `<canvas>`** (`moonlight-web-stream` / `moonlight-web-stream-tsla` deseni) | Kare gelir gelmez `EncodedVideoChunk` olarak decode + anında çizim; tarayıcı video oynatıcı tamponu tamamen aşılır | Güvenli bağlam (`HTTPS`) şart; WebRTC DataChannel (kayıplı/sırasız) veya WebSocket üzerinden Annex-B NAL taşıması + SPS'ten `avc1.PPCCLL` üretimi gerekir; Tesla Chromium 148 profil uyumu araçta doğrulanmalı | Düşük gecikme deneysel modu (`?decoder=webcodecs` veya ayar anahtarı) |

- **Önerilen adım:** `session.mjs` halihazırda her tam Annex-B kareyi (`video`) ve ayrı NAL birimlerini (`nal`) olay olarak yayıyor. İleri aşamada isteğe bağlı bir `DataChannel` (unreliable/unordered video veya WebSocket fallback) ile `WebCodecs VideoDecoder` hattı `moonlight-web-stream-tsla` desenine paralel eklenebilir.

### 2.2 Host (PC) NVENC ve H.264 Düşük Gecikme Ayarları
- **Steam Host Tarafı:** Resmi `steam.exe` üzerinde donanım kodlama (RTX 5070 NVENC) açık, HEVC kapalı (tarayıcı WebRTC H.264 passthrough uyumu için) tutulmalıdır (`docs/MIMARI_VE_KARARLAR.md`).
- **Anahtar Kare (Keyframe) Kurtarma:** `pc-bridge/steam/session.mjs` zaten sıra boşluğu veya şifre çözme hatasında `requestKeyframe()` (`k_EStreamDataLost`) gönderiyor; `pc-bridge/bridge.mjs` de WebRTC `videoSender.onPictureLossIndication` geldiğinde bunu doğrudan Steam'e iletiyor. `nsteamlink` ölçümlerine göre kayıptan anahtar kare gelmesi LAN'da ~40 ms mertebesindedir (`docs/B_PLANI_PROTOKOL_KOPRUSU.md`).

### 2.3 Çift CGNAT / Tesla LTE için İsteğe Bağlı `coturn` / TURN ve `nsteamlink` SDR Notları
- **Mevcut Durum:** Aynı LAN/Wi-Fi üzerinde çoklu STUN (`stun.l.google.com`, `stun.cloudflare.com`) ile WebRTC P2P doğrudan kurulur. Ancak Tesla hücresel (LTE/5G) bağlantısı ile ev fiberi arasında **çift CGNAT / simetrik NAT** varsa ICE `checking` aşamasında kalabilir (`docs/YEREL_DEVAM_NOTLARI.md`).
- **Çözüm Seçenekleri:**
  1. **İsteğe Bağlı `coturn` (TURN/TURNS 443/TCP-TLS):** `pc-bridge/bridge.mjs` içinde `iceServers` yapılandırmasını ortam değişkeni (`STEAMLINK_ICE_SERVERS` / `--turn`) ile genişletmek; yalnızca P2P başarısız olduğunda TURN rölesine düşmek (VPS veya mevcut `coturn` örneği varsa; kullanıcının "VPS yok" kısıtı nedeniyle varsayılan olarak kapalı/opsiyonel tutulmalı).
  2. **Ev Router IPv6 / UDP Port Yönlendirme:** Çift CGNAT olmayan hatlarda ek sunucu gerektirmeden doğrudan ICE bağlantısı şansını artırır.
  3. **`kxn/nsteamlink` SDR Desteği (Referans):** `pebeto/tizen-steam-link` LAN odaklıdır; `nsteamlink` v0.7.x ise Valve SDR (`GameNetworkingSockets`) üzerinden CGNAT aşımı sağlar. `pc-bridge` zaten ev PC'sinde (yerel `steam.exe` yanında) çalıştığı için Steam↔Bridge bacağı `127.0.0.1` UDP üzerindedir; internet geçişi sorumluluğu yalnızca Bridge↔Tarayıcı WebRTC ICE katmanındadır.

### 2.4 Dinamik Bitrate Adaptasyonu (`tizen-steam-link` + WebRTC RTCP)
- `pebeto/tizen-steam-link` deposundaki `0026-adaptive-bitrate.patch` ve `0027-keep-playing-after-loss.patch` yamaları, ağ kaybı arttığında yayını kesmek yerine hedef bitrate'i dinamik düşürme yaklaşımını gösterir (`docs/VERCEL_VE_ACIK_KAYNAK_ANALIZ.md`).
- `werift` tarafında `videoSender` üzerinden gelen RTCP `REMB` / `TWCC` veya DataChannel üzerinden tarayıcının raporladığı paket kaybı (`inbound-rtp` `packetsLost` / `jitter`) izlenerek; kayıp eşiği aşıldığında tarayıcı uyarısı gösterilebilir ve gerekirse oturum `maxBitrateKbps` otomatik düşürülerek yeniden müzakere (veya Steam kontrol kanalı bitrate güncellemesi) tetiklenebilir.

---

## 3. Steam Link 1.4.9 APK Arayüz Eşitliği Yol Haritası

1. **v0.5 Temeli (Tamamlanan / Aktif Katman):**
   - Koyu lacivert radyal Big Picture görünümü, çoklu PC rafı, monitör SVG kartı, büyük "Oynamaya Başla" butonu, alt `A/X/Y/B` kontrolcü ipucu çubuğu.
   - Tam ekran sol sekmeli Ayarlar (`Bilgisayar` | `Yayın` | `Ses` | `Kontrolcü` | `Ağ`), Gamepad menü gezintisi, dokunmatik sanal kol (`#touchController`), titreşim (`rumble` → `vibrationActuator`) ve canlı ağ testi.
2. **Sıradaki İyileştirmeler (v0.6+):**
   - **Oyun / Big Picture Hızlı Başlatma:** `requestStream` zaten `gameId` parametresini destekliyor (`session.mjs`); tarayıcı arayüzünden son oynanan oyunları veya doğrudan masaüstü/Big Picture seçimini geçebilme.
   - **Tesla Chromium 148 & MCU2/MCU3 Doğrulaması:** `docs/TESLA_TARAYICI.md` ölçülerinde (`1254×784`, `773×601`, `1920×1200`) park halinde gerçek araç testi, PS5 DualSense Bluetooth tuş/eksen eşlemesinin doğrulanması (`jmelovich/Steam-Link-PS5` ve `Argon2000/moonlight-web-stream-tsla` referanslarıyla).
   - **Performans HUD Katmanı:** Mevcut `#streamStats` satırına ek olarak isteğe bağlı detaylı grafik/teşhis görünümü (video decode FPS, ses `jitterBufferDelay`, DataChannel RTT, kayıp paket oranı).
   - **Güvenlik Sertleştirmesi (`docs/GUVENLIK_MIMARISI.md`):** Uçtan uca canlı yayın doğrulandıktan sonra oda/oturum yetkilendirme, hız sınırlama ve erişim korumalarının devreye alınması.
