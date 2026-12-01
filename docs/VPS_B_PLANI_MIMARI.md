# VPS Tabanlı Steam Remote Play Protokol Köprüsü (B Planı) — Doğrulanmış Mimari ve Kapasite Raporu

Tarih: 1 Aralık 2026  
Durum: **Araştırma ve kod tabanı doğrulaması tamamlandı (`swarm` ekip doğrulamalı).**

---

## 1. Önceki Planların Özeti ve Neden Bu Yol Doğru?

Önceki belgelerimizde ([B_PLANI_PROTOKOL_KOPRUSU.md](./B_PLANI_PROTOKOL_KOPRUSU.md), [MIMARI_VE_KARARLAR.md](./MIMARI_VE_KARARLAR.md), [HOSTINGER_BUSINESS_ANALIZ.md](./HOSTINGER_BUSINESS_ANALIZ.md), [YEREL_DEVAM_NOTLARI.md](./YEREL_DEVAM_NOTLARI.md)) başlangıçta **VPS üzerinde çalışan ve yeniden kodlama yapmayan Steam protokol köprüsü (B Planı)** tasarlanmıştı. Bu sayede:
- **Evdeki Windows PC'ye hiçbir ek yazılım (`pc-bridge`, sürücü, `.exe`) kurulmaz** — yalnızca resmi `steam.exe` çalışır.
- `pc-bridge`'in geçici olarak Windows'a alınmasının tek nedeni, o aşamada VPS yerine **Hostinger paylaşımlı web hosting** denenmesi ve `probe_node.mjs` testinde giden ham UDP'nin `EPERM` ile engelli çıkmasıydı.
- **Ubuntu 24.04 KVM VPS** üzerinde ise genel IPv4/IPv6, giden/gelen UDP soketleri ve C++ GNS/SDR ikili yardımcısı kullanılabildiği için tüm kısıtlar kalkar.

---

## 2. Sıfır-PC-Kurulumlu Uçtan Uca Mimari

```
[Ev PC: yalnızca resmi steam.exe] (CGNAT arkasında olsa bile)
   ▲  1) Bulut Sinyalizasyon & Eşleştirme: wss://<cm>/remoteplay/ (4 haneli Steam PIN)
   ▼  2) Medya & HID: GameNetworkingSockets ICE P2P (doğrudan VPS genel IP'sine)
         veya yedek olarak Valve SDR Rölesi (transport = 4: k_EStreamTransportSDR)
[Hostinger KVM VPS — Frankfurt]
   ├─ Node.js Sunucu + Oturum Yöneticisi (SQLite / şifreli per-user secretKey)
   ├─ gns-sdr-tunnel (oturum başına yalıtılmış hafif C++ alt süreci: GNS + SDR)
   ├─ Mevcut IHS Çekirdeği (session.mjs, crypto.mjs, proto.mjs, hid-reports.mjs)
   └─ WebRTC Çıkışı (node-datachannel / libdatachannel veya izole werift)
   ▲  3) WebRTC SRTP (H.264/Opus) + DataChannel (DualSense 054C:0CE6 RemoteHID)
   ▼     — VPS genel IP'li olduğu için harici TURN gerekmeden doğrudan LTE/Tesla'ya!
[Tesla Chromium 148 / Mobil LTE Tarayıcı]
   └─ Temiz URL (https://alanadin.com/, HttpOnly çerez, URL'de ?claim/?token yok)
```

### 2.1 Hesap Girişi, Temiz URL ve Tek Steam PIN Akışı
1. **Temiz URL + Steam OpenID (QR Giriş):** Kullanıcı Tesla tarayıcısında yalnızca `https://alanadin.com/` açar ve **Steam ile Giriş Yap (QR)** butonuna basar. OpenID dönüşünde `?steam_token=` yerine **`HttpOnly; Secure; SameSite=Lax` çerez (`Set-Cookie`)** atanır; adres çubuğunda hiçbir kod veya parametre kalmaz.
2. **Terminal PIN'i Kaldırılır:** `pc-bridge/device-lock.mjs` içindeki 2. terminal PIN'i tamamen kaldırılır.
3. **Tek Seferlik Bulut Steam PIN Eşleştirmesi (`wss://<cm>/remoteplay/`):**
   - `GET https://api.steampowered.com/ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets` ile CM adresi alınır.
   - `CreateSession` → `StartPairing` çağrısı **4 haneli Steam Link PIN** üretir; kullanıcı bu PIN'i evdeki PC'de **Steam → Ayarlar → Remote Play → Steam Link Eşleştir** ekranına tek seferlik girer.
   - X25519 + RSA-OAEP ile üretilen `paired_secret`, `device_id`, `host_client_id` ve `steamId` VPS üzerinde o kullanıcının hesabına **AES-256-GCM şifreli** olarak kaydedilir.
   - Sonraki bağlantılarda parola veya Steam Guard saklamaya gerek kalmadan `RegisterStatusUpdate(session_id, steamid, device_id)` ile kullanıcının çevrimiçi PC'leri bulut üzerinden otomatik listelenir.

### 2.2 CGNAT Arkasındaki Ev PC'si ile VPS Bağlantısı (`transport = 4`)
- `CMsgRemoteDeviceStreamingRequest.supported_transport` içinde **`[1, 4]`** (`k_EStreamTransportUDP`, `k_EStreamTransportSDR`) veya `[4]` gönderilir; `5` (`k_EStreamTransportUDP_SNS`) **eklenmez** (`nsteamlink/sns_backend.cpp:496` `transport == 4` ister).
- `k_EStreamTransportSDR (4)` etkinleştirildiğinde GNS `ConnectP2PCustomSignaling`:
  1. VPS'in genel IPv4 portunda `HostPublic` ICE adayı toplar ve paralel olarak hem **GNS ICE direkt P2P** hem **Valve SDR rölesini** başlatır.
  2. Evdeki `steam.exe` CGNAT arkasında olsa bile VPS'in genel IP'sine **dışarıya doğru** STUN paketleri gönderdiği için asimetrik/CGNAT geçitlerinde `prflx` üzerinden doğrudan P2P bağlantı kurulur.
  3. Ev ISS'si UDP'yi tamamen kısıtlarsa otomatik olarak `kxn/nsteamlink` SDR tüneli (`sdr_wire.c`, `sdr_config.c`, `sdr_probe.cpp`, `gns_hooks.cpp`) devreye girer.

---

## 3. Mevcut Kod Tabanı Yeniden Kullanım ve Geçiş Haritası

### %100 Değişmeden Kullanılabilecek Modüller
- `pc-bridge/steam/crypto.mjs` (1–308): Saf `node:crypto` (RSA-OAEP, X25519, AES-256-ECB/CBC, HMAC-MD5/SHA256, `createDeviceToken`, CRC32C).
- `pc-bridge/input/hid-reports.mjs` (1–400): DualSense (`054c:0ce6`), DualSense Edge (`054c:0df2`), DS4 (`054c:09cc`) rapor paketleme, `0x05/0x09/0x20` özellik raporları ve haptik/uyarlanabilir tetik ayrıştırma.
- `pc-bridge/steam/session.mjs` çekirdeği (`228–579`, `1184–1479`, `1566–2698`): Güvenilir/güvensiz paket birleştirme, NACK kurtarma, şifreli kontrol kanalı, H.264 Annex-B birleştirme, Opus ses akışı, DualSense RemoteHID.
- `pc-bridge/rtp.mjs` (1–398), `pc-bridge/stream-lease.mjs` (1–59), `pc-bridge/logger.mjs` (1–32), `web/stream-prefs.js`, `web/gamepad-map.js`, 1:1 Steam Link APK arayüzü (`web/*`).

### VPS Geçişi İçin Yapılacak Kod Değişiklikleri
1. **Hafif C++ Alt Süreci (`gns-sdr-tunnel`):**
   - `GameNetworkingSockets_Init` / `SetCertificate` süreç-genelinde tekil (*process-global singleton*) olduğu için çoklu kullanıcıda sertifika çakışmasını önlemek amacıyla **her aktif yayın oturumu için 1 hafif `gns-sdr-tunnel` alt süreci** (yalnızca yamalı `GameNetworkingSockets_s` + `nsteamlink` SDR dosyaları; SDL2/FFmpeg/ihslib yok) çalıştırılır ve raw IHS UDP çerçevelerini Node.js `SteamSession` ile paylaşır.
2. **Bulut Protobuf ve Taşıma Soyutlaması:**
   - `pc-bridge/steam/proto.mjs`: Eksik `CMsgRemoteDeviceStreamTransportSignal` (`token=1`, `payload=2`) ve `CCMRemoteClient_ClientMessage`/`ServerMessage` (`CreateSession`, `StartPairing`, `SetPairingInfo`, `RegisterStatusUpdate`, `RemotePacket`) tanımları eklenir.
   - `pc-bridge/steam/discovery.mjs`, `auth.mjs`, `session.mjs`: Sabit `dgram` (`127.0.0.1:27036`) çağrıları `CmClient` (WebSocket) + `StreamTransport` arayüzüne taşınır (`session.mjs` `_handleIncomingDatagram(raw)` zaten ham `Buffer` kabul ettiği için çekirdeğe doğrudan bağlanır).
3. **Çoklu Kullanıcı Kalıcılık, Temiz URL ve WebRTC Çıkışı:**
   - `server/accounts.mjs` & `server/index.mjs`: Bellek içi `Map`'ler yerine kalıcı SQLite (`users`, `web_sessions`, `paired_hosts`); her kullanıcının Steam `secretKeyHex` verisi AES-256-GCM ile şifreli tutulur.
   - `pc-bridge/device-lock.mjs`, `?claim=`, `?steam_token=`, `?u=`, `&access=` parametreleri kaldırılır; çerez (`HttpOnly; Secure; SameSite=Lax`) ve `/api/auth/me` kullanılır.
   - WebRTC katmanında çoklu 1080p60/1440p60 yayını V8 GC takılması olmadan taşımak için `node-datachannel` (`libdatachannel` + OpenSSL AES-NI `libsrtp2`) veya her kullanıcı için ayrı `worker_threads`/alt süreç izolasyonu kullanılır.

---

## 4. Hostinger KVM 1 vs KVM 2 Kapasite, Bant Genişliği ve Gecikme Analizi

Hostinger VPS Avrupa veri merkezleri **Frankfurt (DE)** ve **Kaunas (LT)** konumlarındadır (Hollanda yalnızca paylaşımlı/cloud planlarda bulunur). Hostinger VPS kotası **gelen + giden toplam (combined)** trafiği sayar; kota aşımında ek ücret kesilmez ancak port ay sonuna kadar **10 Mbps**'e düşürülür.

### 4.1 Aylık Yayın Kapasitesi (`ingress + egress` birlikte)
*(Parantez içi ~%7 Opus + IHS/SRTP başlık payı dahil net saatlerdir; yalnızca tek yön sayılsaydı 2 kat olurdu.)*

| Kalite | Saatlik Çift Yön Veri | KVM 1 (4 TB — 276,99 TL/ay) | KVM 2 (8 TB — 395,99 TL/ay) |
| :--- | :--- | :--- | :--- |
| **10 Mbps** | 9,00 GB/saat | **444,4 saat** *(415,4 sa)* | **888,9 saat** *(830,7 sa)* |
| **15 Mbps** | 13,50 GB/saat | **296,3 saat** *(276,9 sa)* | **592,6 saat** *(553,8 sa)* |
| **20 Mbps** | 18,00 GB/saat | **222,2 saat** *(207,7 sa)* | **444,4 saat** *(415,4 sa)* |

### 4.2 CPU ve Eşzamanlı Kullanıcı (Video Yeniden Kodlama Yok — @15 Mbps)
- **KVM 1 (1 vCPU, 4 GB RAM):** `werift` (JS) ile **1 kararlı yayın**; `node-datachannel` (C++ AES-NI) ile **2–3 yayın**.
- **KVM 2 (2 vCPU, 8 GB RAM):** İzole `werift` ile **2–3 yayın**; `node-datachannel` ile **4–6 eşzamanlı yayın** (2. vCPU OS/Caddy/ağ kesmelerini izole ederek RTP jitter'ını önler).

### 4.3 Gecikme (Türkiye Fiber ↔ Hostinger Frankfurt ↔ Tesla MCU3 LTE)
- **Neden Frankfurt:** Türkiye'deki Avrupa menşeli Tesla MCU3 araçların mobil eSIM trafiği genellikle **KPN (Hollanda)** çekirdeği üzerinden çıkar. Türkiye içi bir VPS seçilseydi trafik `TR LTE → Hollanda → TR VPS → Hollanda → TR LTE` dolaşarak **+60–100 ms** gereksiz gecikme ekleyecekti.
- **Frankfurt ile Beklenen Süre:**
  - Ev Fiber (TR) ↔ Frankfurt VPS: **~30–35 ms RTT**
  - Frankfurt VPS ↔ Tesla LTE (KPN NL üzerinden): **~65–100 ms RTT** (Frankfurt ↔ KPN Amsterdam ~6–11 ms)
  - **Toplam Kontrol RTT:** ~95–135 ms | **Tek Yön Görüntü Gecikmesi (*Glass-to-Glass*):** **~65–115 ms** (A Planı yeniden kodlamalı mimariye göre ~30–60 ms daha hızlı).

**Özet Tavsiye:** Çoklu kullanıcı ve stabil RTP zamanlaması için **Hostinger KVM 2 (Frankfurt, Ubuntu 24.04)** + **`gns-sdr-tunnel`** + **`node-datachannel`** mimarisi en dengeli ve ölçeklenebilir çözümdür.
