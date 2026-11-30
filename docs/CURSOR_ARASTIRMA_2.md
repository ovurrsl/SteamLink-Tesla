# Cursor Araştırma 2: Kod Doğrulamaları, Hostinger Sonucu ve Kalan Yol

Tarih: 30 Kasım 2026. Hazırlayan: Cursor (Tesla bot).

**Kural (kullanıcı kararı):** Bu kişisel bir hobi projesidir; yayınlanmayacak, satılmayacak. Kullanım şartları, AUP, adil kullanım ve resmi politika değerlendirmeleri **tamamen yok sayılır**; yalnızca teknik olarak çalışıp çalışmadığına bakılır.

**Kesin kısıtlar:** VPS yok · ek cihaz yok · telefon köprüsü yok · Cloudflare veya başka 3. parti hizmet yok · PC'de resmi Steam istemcisi dışında hiçbir şey yok. Elde olan: Hostinger Business Web Hosting (Node.js web app) + alan adı.

---

## 1. Antigravity'nin yeni bulguları (83fd4db sonrası)

| Commit | İçerik |
|---|---|
| `55ab297` | AGENT_SYNC #8: Faz 1 tasarımı (Chrome + iOS → Faz 2 Tesla) |
| `e32a706` | AGENT_SYNC #9: Cursor için 4 paralel görev |
| `4673e5a` | AGENT_SYNC #10: **Hostinger probe sonucu: `send EPERM` → giden UDP kapalı, H1 elendi** |
| `41b8c6c` | `apps/chrome-iwa-poc/`: Direct Sockets UDP + Steam CM WebSocket test sayfası |

Probe çıktısı (kullanıcının Business hesabı): Node 24, süreç kalıcı (aynı `boot_id`), **giden UDP `send EPERM`**, Steam CM listesi + giden `wss://` çalışıyor (550 ms).

## 2. Doğrulamalar (kod klonlanıp incelendi)

### 2.1 `pebeto/tizen-steam-link` — DOĞRU, ama bir düzeltmeyle
- ihslib (mariotaku, PR #4 `f68de5f`, PIN maskeli X25519) + mbedTLS 3.6.7 + protobuf-c 1.5.2 + Opus 1.5.2, Emscripten `USE_PTHREADS` ile derleniyor. **30 yama** var (`0003` düşürülmüş).
- **Önemli düzeltme:** Derleme Samsung'un özel Emscripten 1.39.4.7'si ile yapılıyor ve UDP, **Samsung'un "Tizen Sockets Extension"ı** üzerinden gerçek POSIX `socket()/sendto()/poll()` çağrılarıyla çalışıyor. Bu, Chrome'da **yok**: normal Emscripten'de POSIX soketleri WebSocket'e emüle edilir, UDP göndermez. Yani `ihs_udp_poll.c` Chrome'da olduğu gibi çalışmaz, **değiştirilmesi şart**.
- Video/ses oynatıcı (`src/tizen/player.cpp`, `app.cpp`) Samsung'a özel `samsung/html/html_media_element.h` / ElementaryMediaStreamSource kullanıyor → Chrome için **WebCodecs ile yeniden yazılmalı**.
- Kol raporu: Steam'e **48 baytlık genel gamepad** raporu (SDL ile aynı) gidiyor; tür olarak DualSense vb. bildiriliyor. 73 baytlık gerçek DualSense raporu `jmelovich/Steam-Link-PS5` `src/hid_ps5.cpp` içinde (o da yalnız LAN).
- **Yalnızca LAN:** keşif broadcast ile, ya da IP elle girilerek. İnternet/bulut eşleştirme/SDR **yok**.

### 2.2 Box'ta derleme denemesi (emsdk 7.0.1, upstream)
- `emcmake cmake` + `ihslib` (30 yama uygulanmış) + `tsl-core` hedefleri: **✅ hatasız derlendi** (`libihslib.a` 496 KB, `libtsl-core.a` 53 KB).
- Tam `tsl-wasm` bağlaması: ❌ yalnızca Samsung başlıkları eksik (`samsung/html/html_media_element.h`, `samsung/wasm/emss_version_info.h`). Beklenen; Samsung'a özel katman.
- Sonuç: **çekirdek upstream Emscripten'de derleniyor**. Yazılacak iki şey var: UDP arka ucu ve WebCodecs oynatıcı.

### 2.3 UDP katmanını değiştirmek ne kadar zor?
`ihs_udp_poll.c` 346 satır, ihslib'in `ihs_udp.h` arayüzünü uyguluyor: `Open(broadcast)`, `Close`, `Receive` (zaman aşımlı, bloklayan), `Send`, `SetBlocking`, `SetRecvTimeout`. Arayüz küçük ve temiz.
- **Direct Sockets arka ucu önerisi:** C tarafı ihslib'in kendi pthread'inde `Receive` içinde **SharedArrayBuffer halka tamponu + `Atomics.wait`** ile bekler; JS tarafı `UDPSocket` (bound mode, `0.0.0.0`) okuyup paketleri halkaya yazar, `Atomics.notify` yapar. `Send` ise JS'e `EM_JS`/proxy ile iletilir. Tahmini 300–400 satır C+JS, **2–4 gün**.
- Aynı arayüz SSE/POST rölesi için de yazılabilirdi; H1 öldüğü için gerek kalmadı. Ama ortak `Transport` arayüzü (C: `ihs_udp.h`; JS: `open/send/onPacket/close`) korunmalı.
- Kontrol edilecek: Direct Sockets'in Worker içinde açılıp açılamadığı. Açılırsa soket doğrudan ihslib iş parçacığının yanında tutulur, ana iş parçacığı atlanır.

### 2.4 `kxn/nsteamlink` — DOĞRU: internet eşleştirme + SDR gerçekten var
- CHANGELOG: *"account-free cloud pairing, host discovery and Internet streaming, with automatic direct/Valve SDR routing"* (PR #54). Bir hotspot'ta **Valve SDR rölesi** üzerinden gerçek oturum doğrulanmış.
- Mimari: `remote_connection.c` libcurl ile `GetCMListForConnect` → `wss://<cm>/remoteplay/` (CreateSession, StartPairing, SetPairingInfo, RegisterForStatusUpdates). Medya: **GameNetworkingSockets (C++)** `ConnectP2PCustomSignaling` + ICE (Valve'ın kendi ICE'ı, `ICE_Implementation=1`) + yeniden yapılandırılmış SDR (`sdr_probe.cpp`, `sdr_wire.c`, `sdr_config.c`).
- **Gelen port gerekmez:** Her şey giden bağlantı. Ev PC'si Steam bulut sinyali ile buluşur, ya doğrudan UDP (ICE delme) ya da Valve SDR rölesi kullanılır. Ev modeminde port açmak gerekmez.
- **WASM'a taşıma maliyeti:** Yüksek. GNS (C++), protobuf C++ (`steamdatagram_messages_sdr.proto`), kripto (nsteamlink `gns_mbedtls.cpp` ile mbedTLS'e bağlamış, iyi haber) WASM'a derlenmeli. GNS'in düşük seviye soket katmanı değiştirilmeli (nsteamlink bunu Switch için `gns_libnx.cpp` ile zaten yapmış; aynı desen Direct Sockets için uygulanabilir). libcurl WebSocket'i tarayıcının `WebSocket`'i ile değiştirilir (IWA'da CM'ye doğrudan bağlanabilir). Tahmin: **3–6 hafta**.
- "Hostinger rölesi + SDR, PC'ye gelen port gerekmesin" sorusu: SDR bunu gerçekten sağlar, **ama** Hostinger UDP gönderemediği için (EPERM) Hostinger rölesi zaten imkânsız.

### 2.5 `jmelovich/Steam-Link-PS5` — DOĞRU
PS5 homebrew; ScePad → DualSense VID `054C`/PID `0CE6` + 73 baytlık Steam raporu (`src/hid_ps5.cpp`), `enable_remote_hid=1` yaması. Yalnız LAN. Faz 1 için zorunlu değil (48 bayt genel rapor yeter), sonra eklenir.

### 2.6 `Argon2000/moonlight-web-stream-tsla` — DOĞRU ama kısmen
Tesla ön yüzü için iyi referans (alan adı şartı, Gamepad API, ses kilidi). Ancak **PC'de Sunshine + Rust sunucu + WebRTC** istiyor; bizim kısıtlara uymaz, yalnızca ön yüz desenleri alınır.

## 3. H1 (saf Hostinger Node.js rölesi) — kesin elendi
- `send EPERM` = çekirdek/güvenlik duvarı (büyük olasılıkla CloudLinux/iptables owner kuralı) UDP göndermeyi yasaklıyor. Bu durumda SSE/POST, 120 sn devri, LiteSpeed tamponlaması gibi konuların önemi kalmıyor.
- Ucuz son kontrol (isteğe bağlı): probe yalnız 19302 portunu denedi. Aynı soketle 53, 123, 443, 3478 ve 27015–27050 portlarını denemek 1 dakikalık iş. EPERM genelde tüm UDP için olduğundan sonuç büyük ihtimalle aynı çıkar, ama kesinleşir.
- **Gelen WebSocket:** Hostinger'ın kendi destek sayfası (*"outgoing WebSocket connections only"*, güncelleme 29 Ekim 2026) Antigravity'yi doğruluyor. WebTransport (HTTP/3, QUIC = UDP) de paylaşımlı LiteSpeed önünde Node'a ulaşmaz.

## 4. Başka yol var mı? (kısıtlar içinde)
| Fikir | Sonuç |
|---|---|
| Hostinger Node + `werift` (saf JS WebRTC) / `node-datachannel` → tarayıcıya gerçek UDP | ❌ WebRTC ICE'ın Hostinger'dan UDP göndermesi gerekir → EPERM. Gelen tarafta da yalnız 80/443 TCP var (ICE-TCP 443 LiteSpeed arkasında çalışmaz). Hostinger'dan Steam'e de UDP gerekir. Hostinger üzerinden geçen her medya yolu ölü. |
| Tarayıcı WebRTC → doğrudan ev PC'si | ❌ Steam medyası DTLS/SRTP değil, ham Valve UDP. Tarayıcı ham UDP gönderemez (Antigravity'nin `libmain.so` bulgusu, doğru). |
| Steam'in kendi web/tarayıcı istemcisi | ❌ Yok (Remote Play Together linki yalnızca uygulamayı açar). |
| Tesla tarayıcısı | ❌ Bu kısıtlarla mümkün değil: Tesla ham UDP açamaz, Hostinger UDP gönderemez, PC'de ek yazılım yok. |
| **Chrome IWA + Direct Sockets (H3)** | ✅ **Tek çalışan yol.** Masaüstü Chrome (Windows/Linux, macOS da büyük olasılıkla), Hostinger yalnız statik dosya/`.swbn` barındırır. |

## 5. Antigravity'nin IWA PoC'si (`41b8c6c`) — eksikler
- Manifest'te **ikon yok**. Dev Mode Proxy kurulumu en az bir geçerli ikon istiyor, bu yüzden kurulum reddedilebilir.
- `vite.config` yok. Dev Proxy kurulumunda COOP/COEP başlıkları otomatik değil; `SharedArrayBuffer` için `Cross-Origin-Opener-Policy: same-origin` ve `Cross-Origin-Embedder-Policy: require-corp` başlıkları gönderilmeli (IWA zaten izole ama dev sunucuyu da ayarlamak güvenli).
- `local-network` / `loopback-network` izinleri, Chrome'un yerel ağ erişim kuralları için doğru düşünülmüş (LAN keşfi ve ev PC'si için gerekli).
- Kullanıcı adımları: `chrome://flags/#enable-isolated-web-apps` + `#enable-isolated-web-app-dev-mode` açılır → `chrome://web-app-internals` → "Install IWA via Dev Mode Proxy".

## 6. Önerilen yol haritası (yalnız H3)
1. **A0 – Yetenek testi (1 gün):** IWA PoC düzeltilir (ikon + başlıklar), kullanıcı Chrome'da kurar. UDP STUN yanıtı + CM WSS sonucu alınır.
2. **A1 – LAN PoC (1–2 hafta):** tizen çekirdeği + Direct Sockets `ihs_udp` arka ucu + WebCodecs H.264 oynatıcı + Opus → AudioWorklet + Gamepad API (48 bayt). Chrome ile ev PC'si **aynı ağda**: keşif, PIN eşleştirme, akış. Protokol çekirdeğinin tarayıcıda çalıştığını kanıtlar.
3. **A2 – İnternet (3–6 hafta):** nsteamlink'in bulut eşleştirmesi (`remote_protocol.c`, tarayıcı WebSocket'i ile) + GNS/SDR'nin WASM portu (soket katmanı Direct Sockets'e). Ev dışından oynamayı sağlar.
4. Tesla: bu kısıtlarla kapalı. Kısıtlardan biri gevşerse yeniden bakılır.

## 7. Lisans notu
tizen-steam-link ve Steam-Link-PS5 GPL-3.0, nsteamlink GPLv3, ihslib LGPL. Kişisel kullanımda sorun yok, depo açık kalmalı.
