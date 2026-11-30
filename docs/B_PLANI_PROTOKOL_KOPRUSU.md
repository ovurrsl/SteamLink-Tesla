# B Planı: Steam Remote Play protokol köprüsü (yeniden kodlamasız) — araştırma raporu

Tarih: 30 Kasım 2026 (Türkiye saati). Hazırlayan: Cursor tarafı (Tesla botu).
Kapsam: Yalnızca herkese açık kaynaklar (web, GitHub depoları, README/CHANGELOG/kaynak kod ve üçüncü tarafların yayımladığı protokol belgeleri). Bu çalışmada hiçbir ikili dosya (APK, DLL, ELF) tarafımızdan açılmadı, decompile edilmedi.

İşaretler: **[Kaynak]** = bağlantısı verilen belgede yazıyor. **[Tahmin]** = benim çıkarımım, doğrulanmadı.

---

## 0. Özet karar

- **Uygulanabilir mi? Evet, teknik olarak mümkün görünüyor ve A Planından belirgin şekilde hafif.** En kritik soru olan "açık kaynak bir istemci internet üzerinden (Valve SDR relay ile) Steam PC'ye bağlanabiliyor mu?" sorusunun cevabı Ekim 2026 itibarıyla **evet**: NSteamLink v0.7.0, Steam hesabıyla giriş yapmadan bulut eşleştirme, internetten keşif ve Valve SDR relay üzerinden akış ekledi ve bir hotspot üzerinde gerçek oturumda doğrulandı [Kaynak: [NSteamLink CHANGELOG v0.7.0](https://github.com/kxn/nsteamlink/blob/main/CHANGELOG.en.md)].
- **En iyi temel proje:** [kxn/nsteamlink](https://github.com/kxn/nsteamlink) (C, GPLv3) — içinde yamalı [IHSlib](https://github.com/mariotaku/ihslib) (LGPLv3) + Valve [GameNetworkingSockets](https://github.com/ValveSoftware/GameNetworkingSockets) + kendi yazdıkları SDR relay katmanı var ve bir **Linux masaüstü hedefi** de derleniyor. Köprü = NSteamLink'in masaüstü çekirdeği, ekran/ses çıkışı yerine "tarayıcıya ilet" katmanı.
- **Tarayıcı tarafı şablonu:** [MrCreativ3001/moonlight-web-stream](https://github.com/MrCreativ3001/moonlight-web-stream) ve Tesla fork'u [Argon2000/moonlight-web-stream-tsla](https://github.com/Argon2000/moonlight-web-stream-tsla) aynı mimariyi Moonlight/Sunshine için yapıyor (sunucu akışı WebRTC veya WebSocket+WebCodecs ile tarayıcıya iletiyor).
- **Ana engeller:** (1) NSteamLink'in internet yolu çok yeni ve "her NAT türünde çalışır" diye doğrulanmamış; açık bir internet bağlantı sorunu var ([#93](https://github.com/kxn/nsteamlink/issues/93)). (2) Steam güncellemeleri protokolü değiştirebilir (ör. yeni PyroWave codec'i). (3) Steam Abone Sözleşmesi tersine mühendisliği ve yetkisiz üçüncü taraf yazılımı yasaklıyor. (4) Tesla tarayıcısında WebCodecs/H.264 profil uyumu test edilmedi.
- **Efor [Tahmin]:** Chrome'da çalışan ilk prototip için deneyimli bir C/C++ + web geliştiricisiyle 3–6 hafta; Tesla uyumu ve sağlamlaştırma ile 2–3 ay.
- **Gecikme [Tahmin]:** ~60–130 ms uçtan uca (A Planı ~80–170 ms). Kazanç ağırlıklı olarak VPS'teki decode + llvmpipe + x264 yeniden kodlama aşamasının kalkmasından gelir (~20–50 ms).
- **Barındırma [Tahmin]:** CPU'su zayıf, GPU'suz ucuz bir KVM VPS (1–2 vCPU) yeter; çünkü köprü sadece şifre çözme + paket birleştirme + yeniden paketleme yapar. Hostinger web hosting (paylaşımlı) **yetmez**: UDP ve sürekli çalışan süreç gerekir. Tamamen tarayıcıda çalıştırmak mümkün değil (tarayıcı ham UDP açamaz).

---

## 1. Steam Remote Play / In-Home Streaming istemci protokolünü uygulayan açık kaynak projeler

Tüm bağlantılar 30.11.2026'da açılarak doğrulandı (HTTP 200). "Son etkinlik" GitHub `pushed_at` değeridir (UTC tarihinden).

| Proje | Dil / Lisans | Olgunluk ve son etkinlik | Keşif | Eşleştirme | İnternet / relay | Video | Ses | Girdi |
|---|---|---|---|---|---|---|---|---|
| [mariotaku/ihslib](https://github.com/mariotaku/ihslib) | C / LGPLv3 | Çekirdek kütüphane, birçok istemcinin temeli; son push 05.10.2026 | LAN UDP yayın | PIN eşleştirme | **Yok**, yalnızca `k_EStreamTransportUDP` bildiriyor [Kaynak: NSteamLink ağ belgesi §4] | H.264, HEVC (Annex-B birleştirme) | Opus | Fare, klavye, dokunma, metin, HID (gamepad) API'leri [Kaynak: `include/ihslib/input.h`, `hid.h`] |
| [mariotaku/ihsplay](https://github.com/mariotaku/ihsplay) | C | ihslib'in referans istemcisi (webOS/embedded; moonlight-tv yazarının HIS çalışması) | LAN | Var | Yok [Kaynak: NSteamLink ağ belgesi §7.1] | H.264/HEVC | Opus | Var |
| [mariotaku/steamlink.py](https://github.com/mariotaku/steamlink.py) | Python | ihslib'in dayandığı ilk tersine mühendislik çalışması | LAN | — | UDP/UDPRelay/SDR **bildiriyor ama uygulamıyor**; `--native` ile resmi `streaming_client`'ı çağırıyor [Kaynak: aynı belge §4] | — | — | — |
| [kxn/nsteamlink](https://github.com/kxn/nsteamlink) | C/C++ / GPLv3 | **En aktif ve en kapsamlı**; v0.7.3 (24.10.2026), son push 25.11.2026; Switch + Linux masaüstü hedefi | LAN + **bulut (internet)** | LAN PIN + **hesapsız bulut eşleştirme** | **Var: otomatik direkt/ICE veya Valve SDR relay** (v0.7.0) | H.264 (FFmpeg), HEVC seçeneği | Opus | HID gamepad (Switch Pro kimliğiyle), jiroskop, masaüstü fare/klavye |
| [jmelovich/Steam-Link-PS5](https://github.com/jmelovich/Steam-Link-PS5) | C++ | Çalışır (PS5 homebrew), son push 28.11.2026 | LAN | PIN | Yok (README: LAN) | H.264, HEVC (doğrulanmamış) | Opus stereo | DualSense HID; klavye/fare yok |
| [beudbeud/plume](https://github.com/beudbeud/plume) | C / LGPLv3 | Hafif SDL3+FFmpeg istemcisi, yamalı ihslib fork'u; son push 17.11.2026 | LAN | PIN | Yok [Kaynak: NSteamLink ağ belgesi §4] | H.264, HEVC | Opus | Klavye, mutlak fare, gamepad (göreli fare yok) |
| [hungarianhardstyle/steam-tv-tizen](https://github.com/hungarianhardstyle/steam-tv-tizen) | C→WASM + JS / MIT (+ihslib LGPL) | **Tarayıcıya en yakın örnek**: ihslib'i Samsung Tizen WASM'a derleyip HTML `<video>` (EMSS) ile oynatıyor | LAN | PIN | Yok | H.264 (TV donanım decode) | Opus | XInput HID |
| [Neyvoris/steam-remote-play-ps4](https://github.com/Neyvoris/steam-remote-play-ps4) | C / GPLv3 | Deneysel (PS4 GoldHEN) | LAN | PIN | Yok | H.264 | Opus | DualShock 4 |
| [shoesio/steam-remote-play-tvos](https://github.com/shoesio/steam-remote-play-tvos) | Swift | Erken (v0.1), Apple TV | Var | PIN | Belirtilmemiş | PyroWave | Var | Gamepad |
| [krzys-h/SteamStreaming](https://github.com/krzys-h/SteamStreaming) | C# | Terk edilmiş PoC (2019), yalnızca localhost'ta denenmiş, girdi yok | — | — | Yok | Var (kopuyor) | Var | Yok |
| [luser/steamstreaming](https://github.com/luser/steamstreaming) | Rust | Başlangıç aşamasında, 2017'den beri pasif | Kısmi | — | Yok | — | — | — |
| [latentdev/SteamRemotePlay](https://github.com/latentdev/SteamRemotePlay) | C# | Tamamlanmamış (cihaz ID/token yer tutucu) [Kaynak: NSteamLink ağ belgesi §7.1] | — | Kısmi | Yok | — | — | — |

Protokol tanımları:
- [SteamDatabase/Protobufs](https://github.com/SteamDatabase/Protobufs) — bağlantı şu an GitHub'da [SteamTracking/Protobufs](https://github.com/SteamTracking/Protobufs)'a yönleniyor (API yönlendirmesiyle doğrulandı). Steam istemcisinin `.proto` dosyalarını otomatik takip eder; `steammessages_remoteclient_discovery.proto`, `steammessages_remoteclient_service_messages.proto`, `steammessages_hiddevices.proto` burada.
- ihslib'in kendi `protobuf/remoteplay.proto` ve `discovery.proto` dosyaları akış kontrol mesajlarını (`EStreamControlMessage`) içeriyor.
- Çok ayrıntılı üçüncü taraf protokol belgeleri (Çince): NSteamLink [`docs/STEAM_REMOTE_PLAY_NETWORKING.md`](https://github.com/kxn/nsteamlink/blob/main/docs/STEAM_REMOTE_PLAY_NETWORKING.md) (internet keşfi, sinyalleşme, SDR), [`STEAM_REMOTE_PLAY_AUTH.md`](https://github.com/kxn/nsteamlink/blob/main/docs/STEAM_REMOTE_PLAY_AUTH.md) (eşleştirme), [`STEAMLINK_PROTOCOL_RE.md`](https://github.com/kxn/nsteamlink/blob/main/docs/STEAMLINK_PROTOCOL_RE.md) (kanallar, şifreleme, FEC), [`OFFICIAL_INPUT_RE.md`](https://github.com/kxn/nsteamlink/blob/main/docs/OFFICIAL_INPUT_RE.md) (girdi). Not: bu belgeler NSteamLink geliştiricilerinin resmi Steam Link APK'sı üzerinde yaptığı analizlere dayanıyor; biz yalnızca yayımlanmış metni okuduk.

Benzer mimari (Steam değil, Moonlight/Sunshine):
- [MrCreativ3001/moonlight-web-stream](https://github.com/MrCreativ3001/moonlight-web-stream) (ana dil TypeScript, GPLv3, son push 29.11.2026): sunucu, Sunshine akışını WebRTC ile tarayıcıya iletiyor; kısıtlı ağlarda WebSocket taşımasına düşüyor, bu modda WebCodecs (`VideoDecoder`) kullanıyor ve Secure Context (HTTPS) istiyor [Kaynak: README].
- [Argon2000/moonlight-web-stream-tsla](https://github.com/Argon2000/moonlight-web-stream-tsla): yukarıdakinin Tesla fork'u; Tesla Chromium'u için ses, video, gamepad, WebSocket/WebRTC düzeltmeleri içeriyor [Kaynak: README]. **Tarayıcı istemcisini büyük ölçüde buradan uyarlayabiliriz [Tahmin].**

Aramada "Steam Remote Play'i doğrudan tarayıcıya (WebRTC/WebCodecs) aktaran" hazır bir açık kaynak proje **bulamadım**. Bu, yapılmamış olduğunun kanıtı değil; sadece GitHub aramasında çıkmadı.

---

## 2. İnternet (LAN dışı) akış nasıl çalışıyor?

Kaynak: NSteamLink [`STEAM_REMOTE_PLAY_NETWORKING.md`](https://github.com/kxn/nsteamlink/blob/main/docs/STEAM_REMOTE_PLAY_NETWORKING.md) §1–§5, §8–§9, [`docs/decisions.md`](https://github.com/kxn/nsteamlink/blob/main/docs/decisions.md) D-A061…D-A065 ve CHANGELOG v0.7.0.

1. **Resmi özellik:** Valve 2019'da Steam Link Anywhere'i duyurdu ([Steam Link build 688 duyurusu](https://steamcommunity.com/app/353380/discussions/0/3362406825533023360/)); 2020-06-01 Steam istemci güncellemesi, Remote Play'in önce doğrudan bağlantıyı denediğini, NAT geçişi başarısızsa veya relay daha hızlıysa relay kullandığını söylüyor [Kaynak: belge §1].
2. **Bulut kontrol kanalı (Remote Client servisi):** İstemci `ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets` ile bir CM sunucusu bulur ve `wss://<cm>/remoteplay/` WebSocket'ine bağlanır. Her WebSocket mesajı doğrudan bir `CCMRemoteClient_ClientMessage` / `ServerMessage` protobuf'ıdır: `CreateSession`, `StartPairing`, `SetPairingInfo`, `CancelPairing`, `RegisterStatusUpdate`, `RemotePacket` vb. [Kaynak: belge §2.1, §8.1]. LAN'daki keşif paketleri (`FF FF FF FF 21 4C 5F A0` + `CMsgRemoteDeviceHeader` + gövde) aynı çerçeveyle bulut üzerinden taşınıyor.
3. **Steam hesabıyla giriş gerekiyor mu? Hayır.** NSteamLink'e göre resmi bulut `CreateSession/StartPairing/SetPairingInfo` çağrıları Steam girişi istemiyor; servis 4 haneli bir eşleştirme kodu veriyor, kullanıcı bunu PC'deki Steam'e giriyor, yetkilendirme X25519 anahtar değişimiyle yapılıyor [Kaynak: decisions.md D-A061; AUTH belgesi]. Köprünün Steam şifresi, Steam Guard ya da web çerezi saklaması gerekmiyor. Saklanan: cihaz kimliği, eşleşilen SteamID ve PC başına gizli anahtar.
4. **Akış başlatma ve doğrulama:** Eşleştirme yetkisi (pairing) ile oturum doğrulaması (`AuthenticationRequest`, HMAC token) ayrı adımlar [Kaynak: `STEAMLINK_PROTOCOL_RE.md` ve AUTH belgesi]. `StreamingResponse` ile transport, sertifika ve relay bilgileri gelir.
5. **Medya taşıması (GameNetworkingSockets + SDR):** Taşıma sinyalleri (`CMsgRemoteDeviceStreamTransportSignal`, HMAC-SHA256 ile imzalı) bulut kanalından geçer; medya ise SteamNetworkingSockets P2P bağlantısıyla (ICE ile doğrudan veya SDR relay ile) taşınır [Kaynak: belge §3, D-A062].
6. **Açık kaynak GNS, SDR'yi destekliyor mu? Hayır, tek başına desteklemiyor.** Valve'ın [README'si](https://github.com/ValveSoftware/GameNetworkingSockets/blob/master/README.md) Steam'in kimlik doğrulama, sinyalleşme ve SDR relay servislerinin yalnızca Steamworks sürümünde olduğunu ve SDR'nin diğer platformlara herkese açık olmadığını açıkça söylüyor. NSteamLink bu boşluğu **kendi yazdığı SDR relay tel formatı** (`app/platforms/common/sdr_wire.c`, `sdr_config.c`, `sdr_client.h`…) ile kapatmış; GNS'nin ICE, P2P durum makinesi, şifreleme ve sertifika kodunu yamalı olarak kullanıyor [Kaynak: D-A062, D-A063]. Gerçek serviste "authenticated+relayed" sonucu ve video kareleri alındığı yazıyor [Kaynak: D-A063].
7. **CGNAT:** SDR relay'de her iki taraf da relay'e dışarı doğru bağlandığı için CGNAT arkasındaki ev PC'si için de çalışması beklenir; ancak NSteamLink belgesi "CGNAT/simetrik NAT dinamik olarak doğrulanmadı" diyor ve v0.7.0 notu yalnızca bir hotspot oturumunu doğruladığını belirtiyor [Kaynak]. Bizim durumda köprü genel IP'li bir VPS'te olacağı için ICE ile doğrudan yol bulma şansı daha yüksek **[Tahmin]**.

---

## 3. Video akışı doğrudan WebCodecs/WebRTC'ye iletilebilir mi?

**Kısa cevap: Evet, ama "olduğu gibi" değil; köprü önce şifreyi çözüp parçaları birleştirmeli. Bu, decode/encode'a göre çok ucuz bir iş.**

- **Taşıma katmanı:** Steam'in kendi kanal protokolü UDP üzerinde çalışıyor: paket türleri 3=Unreliable, 4=UnreliableFrag, 5=Reliable, 6=ReliableFrag, 7=ACK, 8=NACK, 11=FEC [Kaynak: `STEAMLINK_PROTOCOL_RE.md`]. SDR/SNS yolunda bu datagramlar GNS bağlantısının içinde taşınıyor; NSteamLink, IHS'nin CRC, kimlik doğrulama ve ACK/NACK mantığını koruyarak datagramları GNS'ye aktaran bir adaptör yazmış [Kaynak: D-A062].
- **Şifreleme:** Kontrol mesajları oturum anahtarıyla şifreli (IV = HMAC-MD5(anahtar, veri), simetrik şifreleme) [Kaynak: `STEAMLINK_PROTOCOL_RE.md` `CStreamFrame::BEncrypt` bölümü]. Video kareleri için başlıkta `VideoFrameFlagEncrypted = 0x20` bayrağı var; ihslib bu karelerin şifresini `IHS_CryptoSymmetricDecryptWithIV` ile çözüyor [Kaynak: ihslib `src/session/channels/video/ch_data_video.c`, `ch_data_video.h`]. Anahtar köprüde olduğu için çözme sorun değil.
- **Çerçeveleme:** Bir kare birden çok parçaya bölünerek gelir; ihslib "partial frames" listesinde birleştirir. H.264/HEVC için başlıktaki `NeedStartSequence` / `NeedEscape` bayraklarına göre `00 00 00 01` başlangıç kodunu ekleyip emulation-prevention (0x03) baytlarını geri koyuyor; çıktı **Annex-B** H.264 erişim birimi [Kaynak: ihslib `frame_h264.c`, `frame_hevc.c`]. Codec yapılandırması (SPS/PPS) `IHS_StreamVideoConfig.codecData` ile, anahtar kare bilgisi `IHS_StreamVideoFrameKeyFrame` bayrağıyla geliyor [Kaynak: `include/ihslib/video.h`].
- **WebCodecs uyumu:** W3C AVC kaydına göre `VideoDecoder` yapılandırmasında `description` verilmezse veri **Annex B** kabul edilir ([W3C WebCodecs AVC registration](https://www.w3.org/TR/webcodecs-avc-codec-registration/)). Yani ihslib'in `submit` geri çağırmasından çıkan tampon doğrudan `EncodedVideoChunk` olarak gönderilebilir. Codec dizesi (`avc1.PPCCLL`) SPS'ten üretilmeli **[Tahmin: gerekli küçük bir ayrıştırıcı]**.
- **WebRTC uyumu:** Annex-B NAL'ler RTP H.264 paketleyicisine (RFC 6184) yeniden kodlamadan verilebilir; ör. [libdatachannel](https://github.com/paullouisageneau/libdatachannel) (C/C++) veya [Pion](https://github.com/pion/webrtc) (Go). Risk: tarayıcıların WebRTC'de kabul ettiği H.264 profilleri Steam'in kullandığı profille eşleşmeyebilir **[Tahmin; test gerekli]**. WebCodecs yolu bu açıdan daha esnek.
- **FEC:** Steam'de ayrı bir FEC paket tipi (11, sistematik Reed-Solomon) var; NSteamLink gerçek oturumda tek eksik parçanın FEC ile geri kazanıldığını doğrulamış [Kaynak: CHANGELOG, FEC bölümü]. FEC ve yeniden iletim köprü ↔ PC arasında kalır; tarayıcıya giden bacakta WebRTC'nin kendi NACK/PLI'si ya da WebSocket'in TCP güvenilirliği kullanılır.
- **Anahtar kare isteği:** ihslib, kare sırası bozulunca veya şifre çözme hatasında anahtar kare istiyor ve 200 ms içinde gelmezse tekrar istiyor [Kaynak: `ch_data_video.c`]; NSteamLink LAN testinde kayıptan anahtar karenin gönderilmesine ~40 ms ölçmüş [Kaynak: CHANGELOG]. Köprü, tarayıcıdan gelen "decoder hatası/PLI" sinyalini bu isteğe bağlamalı.
- **Ses:** Opus; WebRTC'ye doğrudan, WebCodecs `AudioDecoder` ile de çözülebilir **[Tahmin]**.
- **PyroWave'den kaçınılmalı:** Steam'in yeni beta wavelet codec'i (`k_EStreamVideoCodecPyrowave = 9`) 200–500 Mbit/s istiyor ve tarayıcıda çözücüsü yok [Kaynak: Steam-Link-PS5 README]. Köprü yalnızca H.264 (ve isteğe bağlı HEVC) bildirmeli.

---

## 4. Girdi yolu (gamepad, klavye, fare)

- **Klavye/fare:** Kontrol kanalında ayrı mesajlar: `k_EStreamControlInputMouseMotion = 54`, `MouseWheel = 55`, `MouseDown = 56`, `MouseUp = 57`, `KeyDown = 58`, `KeyUp = 59` [Kaynak: ihslib `protobuf/remoteplay.proto`]. ihslib API'si: `IHS_SessionSendMousePosition/Movement/Down/Up/Wheel`, `IHS_SessionSendKeyDown/Up(scancode)`, `IHS_SessionSendText`, dokunma için `IHS_SessionSendTouchDown/Up/Motion` [Kaynak: `include/ihslib/input.h`]. Tarayıcıdaki `KeyboardEvent.code` → USB HID scancode eşlemesi gerekir **[Tahmin]**.
- **Gamepad:** `k_EStreamControlRemoteHID = 106` ile sanal bir HID cihazı olarak gönderiliyor (`steammessages_hiddevices.proto`). ihslib'de "HID provider" arayüzü var; uygulama cihazı tanımlıyor ve tam/delta raporları (`IHS_HIDDeviceReportAddFull/Delta`) ekliyor [Kaynak: `include/ihslib/hid.h`]. NSteamLink v0.7.3, "Generic RAW V3" rapor biçimini kullanıp Switch Pro kimliği (`057e:2009`) bildiriyor [Kaynak: CHANGELOG]. Köprüde: tarayıcı Gamepad API durumunu (~60–250 Hz) WebSocket/DataChannel ile köprüye yollar, köprü bunu sanal bir HID gamepad raporuna çevirir **[Tahmin]**.
- **Dikkat:** Plume, HID'nin oturum gerçekten "streaming input" durumuna geçmeden gönderilmesinin girdiyi kilitleyebileceğini ve kaybolan HID raporunu 20 kez tekrar iletmenin ~200 ms donmaya yol açtığını, 3 denemeye düşürdüklerini yazıyor [Kaynak: plume README, "Patches to IHSlib"]. Bu yamaları almak gerekir.
- **Tesla:** Tesla'da fiziksel klavye/fare yok; gamepad ve dokunma ana girdi. Tesla Chromium'da gamepad tuş indekslerinin farklı gelebildiği Argon2000 fork'unda not edilmiş (AGENT_SYNC.md §4).

---

## 5. Efor, gecikme, barındırma, engeller

### 5.1 Önerilen mimari [Tahmin]

```
Ev PC (yalnız resmi Steam) ⇄ [ICE/doğrudan UDP veya Valve SDR relay] ⇄ VPS: köprü
   köprü = NSteamLink masaüstü çekirdeği (ihslib + GNS + SDR) − SDL/FFmpeg çıkışı
           + video/ses "sink": Annex-B H.264 + Opus → WebRTC (libdatachannel) veya WebSocket
           + girdi "source": tarayıcı JSON → IHS fare/klavye/HID API'leri
   ⇄ HTTPS (Caddy) ⇄ Chrome / Tesla tarayıcısı (WebCodecs VideoDecoder + canvas, Gamepad API)
```

### 5.2 Efor [Tahmin]

| İş | Süre |
|---|---|
| NSteamLink masaüstü hedefini VPS'te başsız (headless) derleme, bulut eşleştirme + internet akışını terminalden doğrulama | 3–7 gün |
| Video/ses sink'i (Annex-B → WebSocket/WebCodecs; sonra WebRTC) | 1–2 hafta |
| Tarayıcı istemcisi (moonlight-web-stream/Tesla fork'undan uyarlama), anahtar kare isteği, yeniden bağlanma | 1–2 hafta |
| Girdi (Gamepad API → HID raporu, klavye/fare) | 3–7 gün |
| Tesla'ya özel düzeltmeler, ağ dayanıklılığı, Steam güncellemelerine karşı bakım | sürekli; ilk tur 2–4 hafta |

Toplam: Chrome prototipi **3–6 hafta**, Tesla'da güvenilir kullanım **2–3 ay**. NSteamLink kod tabanı Switch odaklı ve çok büyük (protokol belgesi tek başına ~1 MB); başsız bir hedefe ayırmak beklenenden zor olabilir.

### 5.3 Gecikme karşılaştırması [Tahmin]

| Aşama | A Planı (Steam Link + Selkies) | B Planı (köprü) |
|---|---|---|
| PC'de NVENC kodlama | ~5–10 ms | ~5–10 ms |
| Ev → VPS (TR içi VPS varsayımı) | ~10–30 ms | ~10–30 ms |
| VPS'te H.264 decode + Xvfb/llvmpipe çizim + x264 yeniden kodlama | ~30–60 ms | **yok** (şifre çözme+birleştirme <2 ms) |
| VPS → araç (mobil ağ) | ~30–70 ms | ~30–70 ms |
| Tarayıcı decode + gösterim | ~10–20 ms | ~10–20 ms |
| **Toplam** | **~80–170 ms** | **~60–130 ms** |

Ayrıca görüntü kalitesi iyileşir (çift kayıplı sıkıştırma kalkar) ve VPS CPU yükü düşer.

### 5.4 Barındırma

- **Ucuz CPU-only KVM VPS: yeterli [Tahmin].** Video çözülmediği için 1–2 vCPU, 1–2 GB RAM fazlasıyla yeter. UDP giriş/çıkış ve sürekli çalışan bir süreç gerekir.
- **Hostinger paylaşımlı web hosting: yetersiz.** UDP, sürekli süreç ve gelen WebSocket yok (önceki araştırmamız, `docs/ARASTIRMA.md`).
- **Tamamen tarayıcıda:** Mümkün değil; tarayıcılar ham UDP açamaz, SDR/ICE için GNS'nin UDP soketleri gerekir. steam-tv-tizen ihslib'i WASM'a derlemiş ama Tizen'in yerel UDP API'sini kullanıyor, sıradan Chrome'da bu yok **[Tahmin]**. Bulut eşleştirme WebSocket'i tarayıcıdan açılabilir mi denenmedi **[Tahmin: Origin/CORS kısıtları olabilir]**; ama medya için yine sunucu gerekir.
- **Alternatif:** Köprü bir ev cihazında (ör. NAS) çalışabilirdi, ama kullanıcı ek cihaz istemiyor.

### 5.5 Ana engeller ve bilinmeyenler

1. **İnternet yolu yeni ve dar doğrulanmış:** NSteamLink v0.7.0 yalnızca bir hotspot SDR oturumunu doğruladığını, tüm NAT türlerini değil, açıkça söylüyor; "bulut eşleştirme servisine ulaşılamıyor" sorunu açık ([#93](https://github.com/kxn/nsteamlink/issues/93), 24.10.2026'dan beri açık).
2. **Masaüstü/başsız hedef olgunluğu:** Masaüstü sürüm "gerçek akış ve UI doğrulaması" için var [Kaynak: `docs/TECHNICAL.md`], ama sunucu olarak kullanılması için tasarlanmamış.
3. **Protokol değişiklikleri:** Steam her güncellemede ekleme yapıyor (ör. Eylül 2026 PyroWave, ihslib'in `remoteplay.proto`'su bundan eski [Kaynak: Steam-Link-PS5 README]). Kırılmalar topluluk düzeltene kadar bizi durdurabilir.
4. **Tesla tarafı:** Tesla Chromium'da WebCodecs'in ve Steam'in H.264 profilinin donanım decode ile çalışması test edilmedi; WebSocket bağlantılarının düşmesi raporlanmış (AGENT_SYNC.md §4).
5. **Lisans:** NSteamLink GPLv3, ihslib LGPLv3 → köprü kodu GPLv3 olmalı; kişisel kullanım ve açık depo için sorun değil.

---

## 6. Riskler

- **Steam Abone Sözleşmesi (SSA)** ([metin](https://store.steampowered.com/subscriber_agreement/english/)):
  - Bölüm 2.G (Kullanım Kısıtlamaları): İzin verilenler dışında içeriği ve hizmetleri "tersine mühendislik yapmak, kaynak kodunu türetmek, değiştirmek, disassemble/decompile etmek" yasak. Kullandığımız projeler bu tür çalışmalara dayanıyor.
  - Bölüm 4.B (Hile): "Steam İçerik ve Hizmetlerinin süreçleriyle etkileşim kurmak veya bunları kontrol etmek için ... yetkisiz üçüncü taraf yazılım" kullanmak yasak. Resmi olmayan bir Remote Play istemcisi bu tanıma girebilir **[Tahmin: yorum]**.
  - Bölüm 4.D (Yaptırım): Valve hesaba yaptırım uygulayabilir.
- **VAC / ban:** VAC, VAC korumalı oyunlarda hileleri hedefliyor (SSA 4.B). Köprü oyun sürecine dokunmuyor ve PC'de yalnız resmi Steam çalışıyor; bu yüzden VAC tetiklenmesi beklenmez **[Tahmin]**. ihslib tabanlı istemciler (IHSplay, NSteamLink, PS4/PS5 istemcileri) yıllardır herkese açık; resmi olmayan Remote Play istemcisi yüzünden ban haberine rastlamadım, ama ayrıntılı arama yapmadım. Bu "risk yok" demek değil. Kullanıcı riski kabul etti.
- **Sunucu tarafı tespit:** Valve, bulut servisinde istemci sürümü/kimliği kontrolü ekleyerek resmi olmayan istemcileri kesebilir **[Tahmin]**.
- **Güvenlik:** Köprü PC başına gizli eşleştirme anahtarını tutacak; VPS ele geçirilirse PC'nize Remote Play erişimi açılır. Anahtar dosyası 600 izinli olmalı, web arayüzü güçlü kimlik doğrulamayla korunmalı.

---

## 7. Önerilen sonraki adımlar

1. A Planı (resmi Steam Link + Selkies) ilk test olarak kalsın; o çalışırken B Planı paralel bir prototip olarak başlasın.
2. VPS kiralandığında ilk deney: NSteamLink masaüstü sürümünü VPS'te derleyip "Show pairing code" akışıyla ev PC'sini **internet üzerinden** eşleştirmek ve terminalde kare istatistiği almak. Bu tek deney, B Planının en büyük bilinmeyenini (VPS ↔ ev PC'si internet/SDR yolu) çözer.
3. Ardından en basit sink: Annex-B kareleri WebSocket ile Chrome'a, WebCodecs `VideoDecoder` + canvas. Sonra WebRTC.
4. NSteamLink'in internet sorunlarını (#93) ve sürümlerini takip edip yamalarını düzenli almak.

## Kaynak listesi (hepsi 30.11.2026'da açıldı)

- https://github.com/kxn/nsteamlink — README, CHANGELOG.en.md, docs/TECHNICAL.md, docs/decisions.md, docs/STEAM_REMOTE_PLAY_NETWORKING.md, docs/STEAM_REMOTE_PLAY_AUTH.md, docs/STEAMLINK_PROTOCOL_RE.md, issue #93
- https://github.com/mariotaku/ihslib — README, include/ihslib/*.h, src/session/channels/video/*, protobuf/remoteplay.proto (commit 1881b9a)
- https://github.com/mariotaku/ihsplay, https://github.com/mariotaku/steamlink.py
- https://github.com/beudbeud/plume, https://github.com/jmelovich/Steam-Link-PS5, https://github.com/hungarianhardstyle/steam-tv-tizen, https://github.com/Neyvoris/steam-remote-play-ps4, https://github.com/shoesio/steam-remote-play-tvos, https://github.com/krzys-h/SteamStreaming, https://github.com/luser/steamstreaming, https://github.com/latentdev/SteamRemotePlay
- https://github.com/SteamDatabase/Protobufs (→ https://github.com/SteamTracking/Protobufs)
- https://github.com/ValveSoftware/GameNetworkingSockets — README.md, README_P2P.md
- https://github.com/MrCreativ3001/moonlight-web-stream, https://github.com/Argon2000/moonlight-web-stream-tsla
- https://github.com/paullouisageneau/libdatachannel, https://github.com/pion/webrtc
- https://www.w3.org/TR/webcodecs-avc-codec-registration/
- https://store.steampowered.com/subscriber_agreement/english/
- https://steamcommunity.com/app/353380/discussions/0/3362406825533023360/ (NSteamLink belgesinde atıf yapılan Valve duyurusu)
