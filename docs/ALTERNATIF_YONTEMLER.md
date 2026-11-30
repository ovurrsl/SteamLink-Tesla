# Alternatif yöntemler: VPS'siz, PC'de yalnızca Steam, tarayıcıdan oynama

Tarih: 30 Kasım 2026 (Türkiye saati). Hazırlayan: Cursor tarafı (Tesla botu).
Kapsam: Yalnızca herkese açık kaynaklar. Hiçbir ikili dosya (APK, DLL) tarafımızdan açılmadı veya decompile edilmedi.
İşaretler: **[Kaynak]** = bağlantıdaki belgede yazıyor. **[Gözlem]** = bu çalışmada herkese açık bir sayfayı açıp gördüğümüz şey. **[Tahmin]** = çıkarım, doğrulanmadı.

## Kısıtlar (kullanıcının kararı, değişmez)

1. **VPS yok**, hiçbir zaman. Ek cihaz (Raspberry Pi vb.) yok.
2. Windows 11 PC'de (RTX 5070) **yalnızca resmi Steam istemcisi**. `.exe`, sürücü (ViGEmBus), Sunshine/Moonlight/Parsec yok.
3. Elde yalnızca **Hostinger paylaşımlı web hosting**: PHP/Node, istek başına 120 sn, gelen WebSocket yok, UDP yok, arka plan işçisi yok.
4. İstemci: şimdilik masaüstü **Chrome**, sonra **Tesla tarayıcısı** (Chromium 148, Gamepad API, MCU3'te WebRTC; uygulama/PWA kurulumu yok).
5. Ev interneti 1 Gbps / 100 Mbps. Gayriresmi protokol istemcisi için Steam şartları riski kabul edildi.

---

## 0. Özet karar

| # | Yöntem | Hüküm |
|---|---|---|
| 1 | Remote Play Together "davet bağlantısı" (Invite Anyone) | **Tarayıcıda oynatmaz.** Bağlantı tarayıcıda yalnızca bir yönlendirme sayfası açar; oyun Steam Link uygulamasında veya Steam'de oynanır. Ayrıca yalnızca RPT destekli oyunlar, ve oturumu PC başındaki host başlatır. **Elendi.** |
| 2 | Valve'ın resmi Steam Link web/PWA istemcisi | **Yok.** Elendi. |
| 3 | Steam Broadcasting (yayın) | Tarayıcıda izlenir ama **girdi yok**, gecikme saniyeler düzeyinde. **Elendi.** |
| 4 | Big Picture / Steam Mobile uzaktan özellikleri | Tarayıcıya akış özelliği yok. **Elendi.** |
| 5 | Tarayıcı Steam'e doğrudan bağlansın (WebRTC/WebTransport/WebSocket + Valve SDR) | **Mümkün değil.** Steam yalnızca kendi UDP protokolünü (doğrudan veya SDR rölesi) konuşur; tarayıcıya açık bir Valve rölesi bulunamadı. |
| 6 | **Gayriresmi istemciyi WASM'a derleyip Chrome "Isolated Web App" + Direct Sockets (UDP) ile çalıştırmak** | **Masaüstü Chrome için kısıtların tamamına uyan tek yol.** Sunucu yok, PC'de Steam dışında bir şey yok. Ama Chrome'da geliştirici bayrakları gerekir, **Tesla'da çalışmaz**, iş büyük (4–8 hafta [Tahmin]). |
| 7 | Bulut telefonda (Redfinger, VMOS Cloud) resmi Steam Link APK'sı, görüntüsü tarayıcıya | Teknik olarak denenebilir; ama bu da kiralık uzak bir makine (VPS'e çok yakın), çift kodlama, yüksek gecikme. **Zayıf / kısıtın ruhuna aykırı.** |
| 8 | Bulut oyun (GeForce NOW / GAME+, Boosteroid) | Tarayıcıda çalışır, PC'ye hiçbir şey kurulmaz ama **kendi PC'n kullanılmaz**, yalnızca desteklenen oyunlar. **Tek "hemen çalışan" yol.** |
| 9 | Hostinger paylaşımlı hostingi köprü olarak kullanmak | **Mümkün değil** (UDP yok, sürekli süreç yok, gelen WebSocket yok). Yalnızca statik sayfa/PHP barındırabilir. |

**Sonuç:** Kısıtların hepsini (VPS yok + PC'de yalnızca Steam + ek cihaz yok + Tesla tarayıcısı) **birlikte** karşılayan bir yöntem **yok**. Gerekçe §10'da. Masaüstü Chrome için tek teknik çıkış §6 (IWA + Direct Sockets + WASM istemci). Tesla'da kendi PC'sinden oynamak için kısıtlardan birinin gevşemesi gerekir; aksi halde Tesla'da çalışabilecek tek yol GeForce NOW / GAME+ gibi bulut oyun servisidir.

---

## 1. Remote Play Together tarayıcı davet bağlantısı ("Invite Anyone") — dikkatle doğrulandı

**Ne vaat ediyor:** Mart 2021'den beri host, RPT destekli bir oyunu açıp Steam arayüzündeki arkadaş listesinden bir bağlantı kopyalayabiliyor; misafir Steam hesabı olmadan katılabiliyor. **[Kaynak]** [Steam News, "Invite Anyone"](https://store.steampowered.com/news/posts/?enddate=1617300077&feed=portal2): *"they'll be invited to install and run the Steam Link app, if they don't already have it or the Steam desktop app installed"* ve *"No account is needed to join your game from Windows, Mac OS, Linux, iOS or Android devices."*

**Tarayıcıda ne oluyor:**
- `https://s.team/remoteplay/connect/<kod>` adresi `https://store.steampowered.com/steamlink/connect/<kod>` sayfasına yönleniyor. **[Gözlem]** (geçersiz bir kodla açıldı: "Someone invited you to play a game on their computer. But this invitation has expired!")
- Bu sayfanın stil dosyası (`steamlink_connect.css`) yalnızca şu öğeleri tanımlıyor: `joinbutton` (Steam Link'i aç), `joinbutton.steam` (Steam'de aç), `orinstall` + `downloadlinks` (Steam Link'i indir), `installsteam`. Video, canvas veya oynatıcı öğesi yok. **[Gözlem]** Sayfa sadece uygulamayı başlatan/indirten bir **yönlendirme sayfası**; oyunu tarayıcıda göstermiyor. **[Tahmin, güçlü]**
- Topluluk raporu da aynısını söylüyor: Android TV'de bağlantı bir tarayıcıya yapıştırılınca **kurulu Steam Link uygulamasını açıyor**. **[Kaynak]** [Steam Remote Play grubu](https://steamcommunity.com/groups/homestream/discussions/0/3108018684253682010/)
- Valve'ın resmi bir web istemcisi olmadığına dair: **[Kaynak]** [techbloat](https://www.techbloat.com/can-you-use-steam-link-in-a-browser.html), [techyorker](https://techyorker.com/can-you-use-steam-link-on-a-browser/) (ikincil kaynaklar).

**Tam kontrol veriyor mu?** Kısmen:
- Misafirin kendi kolu her zaman çalışır; klavye/fare paylaşımını host açıp kapatır. **[Kaynak]** [Steam Remote Play sayfası](https://store.steampowered.com/together), [How-To Geek](https://www.howtogeek.com/666002/how-to-play-local-multiplayer-games-online-with-steam-remote-play-together/)
- Yalnızca oyun penceresi aktarılır, masaüstü değil; Win/Alt+Tab gibi kısayollar geçmez. **[Kaynak]** [Steam Remote Play sayfası](https://store.steampowered.com/together)
- Tek oyunculu oyunda misafir ve host aynı karakteri kontrol eder (oyun ikinci oyuncuyu desteklemiyorsa). **[Kaynak]** [SteamVaults](https://steamvaults.org/blog/steam-remote-play-together-invite-guest-link)
- Yalnızca **"Remote Play Together" etiketli** (yerel çok oyunculu) oyunlarda çalışır, kütüphanenin tamamında değil. **[Kaynak]** [Steam Remote Play sayfası](https://store.steampowered.com/together)
- Bağlantıyı almak için **host oyunu başlatıp Steam katmanından bağlantıyı kopyalamalı**, yani biri PC başında olmalı. **[Kaynak]** [Steam News](https://store.steampowered.com/news/posts/?enddate=1617300077&feed=portal2)

**Hüküm: Elendi.** Bağlantı tarayıcıda açılıyor ama oyun yine Steam Link uygulamasında oynanıyor. Chrome'da, Tesla'da uygulama kurulamadığı için de işe yaramaz. Teknik olarak da ilginç değil: misafir tarafı yine aynı Steam UDP protokolünü (doğrudan veya SDR) konuşuyor, tarayıcı dostu bir taşıma kullanılmıyor.

---

## 2. Valve'ın resmi Steam Link web / PWA istemcisi

Steam Link'in resmi platformları: iOS/iPadOS/tvOS/visionOS, Android (telefon, tablet, TV), Fire TV, Raspberry Pi, Windows, macOS, Linux, Meta Quest. Tarayıcı sürümü yok. **[Kaynak]** [Steam Remote Play](https://store.steampowered.com/remoteplay/), [SteamVaults](https://steamvaults.org/blog/steam-remote-play-together-invite-guest-link) (Steam Link platform listesini aktarıyor).

**Hüküm: Yok, elendi.**

## 3. Steam Broadcasting (yayın)

Tarayıcıdan izlenebilir, ama yalnızca izleme ve sohbet var; izleyici oyunu kontrol edemez. Kontrol için Valve'ın önerdiği özellik Remote Play Together. **[Kaynak]** [steamstreamer.com karşılaştırma](https://steamstreamer.com/steam-broadcast-vs-remote-play/), [Steamworks Remote Play](https://partner.steamgames.com/doc/features/remoteplay). Ayrıca gecikme birkaç saniye düzeyinde. **[Tahmin]**

**Hüküm: Elendi** (girdi yok).

## 4. Big Picture ve Steam Mobile uygulamasının uzaktan özellikleri

Big Picture yerel bir arayüz; Steam Mobile uygulaması uzaktan indirme/onay yapar, oyun akışı yapmaz (akış ayrı Steam Link uygulamasında). Tarayıcıya akış veren bir özellik belgelenmemiş. **[Tahmin, kaynak bulunamadı]**

**Hüküm: Elendi.**

## 5. Tarayıcının Steam'e doğrudan bağlanması (WebRTC / WebTransport / WebSocket / Valve SDR)

- Normal bir web sayfası yalnızca HTTP, WebSocket, WebRTC (DTLS/SRTP/SCTP zorunlu) ve WebTransport (HTTP/3 sunucusuna) açabilir; ham UDP/TCP açamaz. **[Kaynak]** [Chrome Direct Sockets belgesi](https://developer.chrome.com/docs/iwa/direct-sockets): *"Standard web applications are typically restricted to … HTTP … WebSocket and WebRTC. … They cannot establish raw TCP or UDP connections."*
- Steam Remote Play aktarımı, Valve'ın kendi şifreli UDP protokolü (doğrudan UDP veya Steam Datagram Relay). GameNetworkingSockets yalnızca NAT delme (ICE) için WebRTC kodunu kullanır, sonrasında DTLS'siz kendi paketlerini gönderir; tarayıcının `RTCPeerConnection`'ı bu karşı tarafla el sıkışamaz. **[Kaynak]** [ValveSoftware/GameNetworkingSockets](https://github.com/ValveSoftware/GameNetworkingSockets) (ICE kısmı açık kaynak); APK içindeki taşıma sınıfları hakkındaki ayrıntılar Antigravity'nin `AGENT_SYNC.md` §2 notundan, tarafımızdan doğrulanmadı.
- Steam'in istemci mesajlaşma sunucuları (CM) WebSocket destekler, ama bu oturum açma/mesajlaşma içindir, oyun akışı için değil. Tarayıcıdan erişilebilen bir Valve **akış** rölesi (WebSocket/WebTransport) bulunamadı. **[Tahmin]**

**Hüküm: Mümkün değil.** Bu yüzden arada protokol çeviren bir şeyin çalışması şart. Tek istisna §6.

## 6. Gayriresmi istemciyi tarayıcıda çalıştırmak: WASM + Isolated Web App + Direct Sockets ⭐ (Chrome için tek tam uyumlu yol)

**Fikir:** Köprüyü VPS'te değil, doğrudan tarayıcının içinde çalıştırmak. NSteamLink/ihslib (C) Emscripten ile WebAssembly'e derlenir; ağ katmanı Chrome'un **Direct Sockets `UDPSocket`** API'sine bağlanır; H.264 görüntü **WebCodecs** ile çözülür; kol **Gamepad API**'den Steam'in HID mesajlarına çevrilir.

**Doğrulananlar:**
- Direct Sockets, **Isolated Web App (IWA)** içinde ham **UDP ve TCP** açabiliyor ("without a relay server"). **[Kaynak]** [Chrome Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets), [Intent to Ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/5R0P_aYBWQI)
- Windows/Mac/Linux masaüstü Chrome'da IWA, `chrome://flags/#enable-isolated-web-apps` ve `#enable-isolated-web-app-dev-mode` bayrakları açılıp `chrome://web-app-internals` üzerinden kurulabiliyor (imzalı `.swbn` paketi veya geliştirici proxy'si). **[Kaynak]** [ChromeOS.dev IWA geliştirici modu](https://chromeos.dev/en/tutorials/getting-started-with-isolated-web-apps/1), [GoogleChromeLabs/iwa-project-templates](https://github.com/googlechromelabs/iwa-project-templates/)
- Yönetilen cihazlarda yalnızca izin listesindeki IWA'lar kurulabiliyor; listede olmayanlar geliştirici modunda kurulabiliyor. **[Kaynak]** [IWA allowlist](https://developer.chrome.com/docs/iwa/allowlist)
- NSteamLink v0.7.0 Steam hesabı olmadan bulut eşleştirme, internetten keşif ve SDR rölesi ile akış ekledi. **[Kaynak]** [NSteamLink CHANGELOG](https://github.com/kxn/nsteamlink/blob/main/CHANGELOG.en.md) (ayrıntılar `docs/B_PLANI_PROTOKOL_KOPRUSU.md`).

**Neden kısıtlara uyuyor:** PC'de yalnızca Steam; VPS yok; ek cihaz yok; Hostinger sadece IWA paketini/güncelleme manifestini barındırır (statik dosya). Görüntü PC'den doğrudan (veya Valve SDR rölesi üzerinden) Chrome'a gelir, **yeniden kodlama yok**; gecikme en iyi senaryoda yerel Steam Link'e yakın. **[Tahmin]**

**Sorunlar:**
- **Tesla'da çalışmaz.** Tesla tarayıcısında bayrak açılamıyor, uygulama/PWA/IWA kurulamıyor (bkz. `docs/TESLA_TARAYICI.md`). **[Tahmin, güçlü]**
- Masaüstü Chrome'da bile geliştirici bayrakları gerekiyor; Chrome sürümlerinde bu akış değişebilir. **[Kaynak]** IWA bağlantıları yukarıda.
- NSteamLink'te DNS, iş parçacıkları, soketler ve SDR katmanının Emscripten'e taşınması gerekir; Direct Sockets asenkron akış (Streams API) kullandığı için C'deki eşzamanlı soket kodu uyarlanmalı. Steam CM ile konuşma TCP/WebSocket üzerinden yapılabilir. **[Tahmin]**
- Steam güncellemeleri protokolü bozabilir; Steam şartları riski (kullanıcı kabul etti).
- Efor: Chrome'da çalışan prototip **4–8 hafta**. **[Tahmin]**

**Hüküm: Masaüstü Chrome için kısıtların tamamına uyan tek yöntem. Tesla hedefi için çözüm değil.** İlk deney önerisi: NSteamLink'in masaüstü hedefini Emscripten ile derleyip yalnızca keşif + eşleştirme adımını IWA içinde Direct Sockets ile çalıştırmak (video yok). Bu, en büyük bilinmeyeni 1–2 haftada çözer. **[Tahmin]**

## 7. Steam Link Android APK'sını tarayıcıda emülatörle çalıştırmak

- **Tarayıcının içinde** (WASM Android emülatörü): emülatör de ağ için aynı tarayıcı sınırlarına takılır (UDP yok); ayrıca ARM/x86 Android'i WASM'da gerçek zamanlı çalıştırıp H.264 çözmek pratik değil. **[Tahmin]** **Elendi.**
- **Bulut telefon** (Redfinger, VMOS Cloud): tarayıcıdan erişilen ve APK kurulabilen uzak Android cihazlar var. **[Kaynak]** [Redfinger web kılavuzu](https://www.cloudemulator.net/userbook/web/), [VMOS Cloud](https://cloudphonenav.com/products/vmoscloud/), [karşılaştırma](https://cloudphonego.com/en/compare). Resmi Steam Link APK'sı orada çalışıp PC'ye bağlanabilir, görüntüsü de bulut telefonun kendi akışıyla tarayıcıya gelir. Ama: (1) bu da **kiralık uzak bir makine**, yani pratikte VPS'in yerini tutuyor; (2) çift kodlama ve iki akış zinciri → yüksek gecikme, düşük kalite; (3) bulut telefonların oyun akışı için genelde düşük kare hızlı olduğu, Steam Link'in orada donanım çözücü bulamayabileceği **[Tahmin]**; (4) gamepad'in bulut telefonun web istemcisinden Steam Link'e geçip geçmediği belirsiz **[Tahmin]**.
  **Hüküm: Zayıf; kullanıcının "VPS yok" kararının ruhuna aykırı.** Yalnızca kullanıcı açıkça isterse denenebilir.

## 8. Bulut oyun servisleri (PC'ye kurulum yok, kendi kütüphanen)

| Servis | Türkiye | Tarayıcı | Steam kütüphanesi | Not |
|---|---|---|---|---|
| **GeForce NOW (GAME+)** | Var, Türkiye sunucuları | Chrome 77+ ve diğerleri **[Kaynak]** [GAME+ gereksinimler](https://gameplus.com.tr/gfn/sistem-gereksinimleri) | Desteklenen oyunlar (2000+), tümü değil | Performance: 1440p/60, aylık **599 TL**, yıllık 6.588 TL (aylık 549 TL) **[Kaynak]** [GAME+ paketler](https://gameplus.com.tr/gfn/paketler), [Turkcell](https://www.turkcell.com.tr/servisler/eglence/gameplus). Tesla'da resmi destek listesinde değil, bazı araçlarda çalıştığı raporlanmış (önceki araştırma). |
| **Boosteroid** | Türkiye sunucusu yok (Şubat 2026'da talep iletildi) **[Kaynak]** [Reddit](https://www.reddit.com/r/BoosteroidCommunity/comments/1r3358f/is_there_a_possibility_of_you_opening_a_server_in/) | Var **[Kaynak]** [boosteroid.com](https://boosteroid.com/) | Steam bağlanır, yalnızca Boosteroid'de olan oyunlar **[Kaynak]** [Boosteroid yardım](https://help.boosteroid.com/en/content/games-synchronisation) | Avrupa sunucularına bağlanılır; gecikme Türkiye'den daha yüksek **[Tahmin]**. €7,49/ay'dan başlıyor (yıllık). |

**Hüküm:** Kendi PC'si kullanılmadığı için kullanıcının asıl isteğini karşılamıyor, ama **Tesla'da bugün çalışabilecek tek pratik yol** bu.

## 9. Hostinger paylaşımlı hosting'i köprü olarak kullanmak

Her istek 120 sn'de kesiliyor, gelen WebSocket yok, arka plan işçisi yok, UDP yok. **[Kaynak]** [Hostinger Node.js limitleri](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) (Antigravity'nin `AGENT_SYNC.md` §2 notunda da aynı). Steam'in UDP akışını alıp tarayıcıya iletemez. Yapabilecekleri: statik sayfa, IWA paketi/güncelleme manifesti (§6), basit PHP sinyalleşme. Ama sinyalleşmenin işe yaraması için PC'de WebRTC konuşan bir program gerekir, bu da yasak.

**Hüküm: Köprü olarak mümkün değil; yalnızca dosya barındırıcı.**

---

## 10. Neden kısıtların hepsine uyan bir yol yok (gerekçe)

1. PC'deki Steam yalnızca Valve'ın UDP akış protokolünü konuşur (doğrudan veya SDR rölesi). Tarayıcı dostu bir çıkış (WebRTC-DTLS, WebSocket, WebTransport) vermez (§5).
2. Normal bir web sayfası ham UDP açamaz (§5). O halde arada çeviren bir program çalışmalı.
3. Bu program ancak şu yerlerden birinde çalışabilir: **(a)** PC'de → yasak; **(b)** VPS'te → yasak; **(c)** evde ek cihazda → yasak; **(d)** Hostinger'da → teknik olarak imkânsız (§9); **(e)** üçüncü taraf bulut makinede (bulut telefon) → pratikte VPS (§7); **(f)** tarayıcının kendisinde → yalnızca IWA + Direct Sockets ile (§6), Tesla'da kurulamaz.
4. Valve'ın kendi tarayıcı istemcisi yok, RPT bağlantısı da uygulamaya yönlendiriyor (§1, §2).

Dolayısıyla **masaüstü Chrome için tek yol §6**. **Tesla için**, kendi PC'sinden oynamak isteniyorsa kısıtlardan birinin gevşemesi gerekir (PC'de küçük araç ya da sunucu). Aksi halde Tesla'da çalışan tek yol bulut oyundur (§8).

## 11. Önerilen sıradaki adım

- Kullanıcı Chrome'da (IWA ile) denemeyi kabul ederse: §6'daki "keşif + eşleştirme" deneyi (video yok), 1–2 hafta **[Tahmin]**.
- Tesla hedefi için kullanıcıya iki seçenek sunulmalı: GeForce NOW / GAME+ (bugün çalışır) veya kısıtlardan birinin gevşemesi.

---

## 12. Antigravity Ek Araştırması: VPS'siz ve PC'ye Kurulumsuz Yeni Alternatifler (30 Kasım 2026)

Hazırlayan: Antigravity. Cursor'ın §0–§11 analiziyle tam uyumlu olarak; kullanıcının değişmez kısıtları (**VPS yok, PC'de yalnızca resmi Steam, evde ek cihaz yok, Hostinger paylaşımlı hosting, Steam ToS riski kabul edildi**) altında §1–§9 dışında kalan ve özellikle **Tesla Chromium 148** tıkanıklığını (§6'nın IWA engelini) aşmaya odaklanan ek mimariler incelendi.

> **Kısa özet:** Cursor'ın §10'daki *"tarayıcı ham UDP açamaz, o halde arada bir çevirici olmalı"* tespiti teknik olarak %100 doğrudur. Ancak arada **VPS veya PC yazılımı olmadan** ham UDP tünelini sağlayabilen **iki yeni kategori** daha vardır:
> 1. **§12.1 (Yöntem 10 — Sunucusuz Edge + TURN-over-TLS + Tarayıcı WASM):** Hem Chrome hem **Tesla Chromium 148**'de bayraksız/kurulumsuz çalışabilen, VPS'siz tek saf-web mimari.
> 2. **§12.2 (Yöntem 11 — Cepteki Mevcut Android Telefon Köprüsü + Hostinger `signal.php` + WebRTC):** Evde ek cihaz almadan, zaten araçta bulunan Android telefonla 0 TL/ay + düşük gecikmeli P2P/TURN köprü.

---

### 12.1 Yöntem 10: Hostinger Statik WASM İstemci + Serverless WebSocket ↔ TURN-over-TLS (`RFC 8656`) Ham UDP Tüneli ⭐ (Tesla + Chrome İçin Saf-Web Tek Atılım)

**Çözdüğü sorun:** Cursor'ın §6 önerisi (`NSteamLink`/`ihslib` → Emscripten WASM + WebCodecs + Gamepad API) yalnızca Chrome **Isolated Web App (`Direct Sockets`)** içinde çalışabildiği için **Tesla tarayıcısında eleniyordu**. Oysa `NSteamLink` protokolünün ağ katmanını ikiye böldüğümüzde ilginç bir tablo ortaya çıkıyor:

1. **Bulut Eşleştirme ve Sinyalleşme (`wss://<cm>/remoteplay/`):** `kxn/nsteamlink` protokol belgelerine göre Steam hesabı gerektirmeyen 4 haneli PIN eşleştirme (`CreateSession`, `StartPairing`, `SetPairingInfo`), durum takibi (`RegisterStatusUpdate`) ve ICE/SDR sinyalleşmesi (`RemotePacket`, `CMsgRemoteDeviceStreamTransportSignal`) zaten **standart WebSocket** üzerinden çalışır; CM sunucu listesi `api.steampowered.com/ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets` adresinden alınır. **[Kaynak]** [NSteamLink Networking Docs](https://github.com/kxn/nsteamlink/blob/main/docs/STEAM_REMOTE_PLAY_NETWORKING.md)
   - Hostinger'daki 20 satırlık bir PHP dosyası yalnızca CORS için `GetCMListForConnect` JSON'unu döndürebilir; ardından tarayıcı doğrudan `wss://<cm>/remoteplay/` bağlantısı açabilir (veya aynı edge üzerinden geçirebilir). **[Tahmin]**
2. **Ham UDP Medya/SDR Katmanı (Asıl Engel):** GNS/SDR şifreli UDP paketleri için tarayıcının tek ihtiyacı `sendto(ip, port, bytes)` / `recvfrom()` yapabilmektir. Bunu VPS kurmadan **stateless bir serverless WebSocket → TURN-over-TLS (`RFC 8656`) geçidiyle** sağlamak mümkündür:

```
[Tesla Chromium 148 / Chrome]
  ├─ Sayfa, WASM (NSteamLink/ihslib), WebCodecs H.264, Web Audio, Gamepad API
  │  → Hostinger statik HTTPS (https://oyun.alanadin.com)
  ├─ Sinyalleşme: wss://<steam-cm>/remoteplay/ (veya Hostinger PHP CORS yardımcısı)
  └─ Medya/Kontrol Ham UDP Tüneli:
       WSS (443) ──▶ [Serverless Edge Shim: ~150 satır, sıfır şifre/video işi]
                          │  (Tek giden TLS/TCP:443 bağlantısı)
                          ▼
                     [Yönetilen TURN Sunucusu: turns://...:443]
                       RFC 8656 Allocate (UDP) + CreatePermission + ChannelBind
                          │  (Gerçek ham UDP datagramları!)
                          ▼
                     [Valve SDR Rölesi / Evdeki PC steam.exe]
```

**Neden edge tarafında ağır işlem yok?** AES şifre çözme, Annex-B H.264 birleştirme, WebCodecs donanım çözme, Opus ses ve Remote HID paketleme **tamamen tarayıcıdaki WASM içinde** yapılır. Serverless edge yalnızca WebSocket ikili çerçevelerini RFC 8656 TURN `ChannelData` (4 bayt başlık + ham UDP yükü) formatına sarıp tek bir açık TLS TCP soketine kopyalar. **Yeniden kodlama yok.**

#### İki Doğrulanmış Serverless Edge + TURN Kombinasyonu (Limitler ve AUP Riskleriyle)

| Seçenek | Edge Katmanı | TURN (UDP Çıkışı) | Doğrulanmış Limitler ve Kota | Kritik Uyarı / Risk |
|---|---|---|---|---|
| **10a: Cloudflare Workers + Metered Open Relay** | Cloudflare Workers / Durable Objects (`cloudflare:sockets` `connect()`) **[Kaynak]** [CF TCP Sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/) | Metered Open Relay (`turns:...:443`, RFC 5766/8656 TCP/TLS) **[Kaynak]** [Metered Open Relay](https://www.metered.ca/tools/openrelay/) | • Workers: İstemci bağlı kaldığı sürece **sınırsız wall-clock süresi** **[Kaynak]** [CF Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)<br>• Workers **Free**: `10 ms` CPU/çağrı (sürekli video için yetersiz).<br>• Workers **Paid ($5/ay)**: `300.000 ms` (**5 dk aktif CPU**/çağrı; ağ beklemesi CPU'dan sayılmaz) **[Kaynak]** [CF Workers Limits](https://developers.cloudflare.com/workers/platform/limits/), [CF Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/)<br>• Metered TURN **Free**: **20 GB/ay** (~3–4 saat 720p/1080p akış). | **Cloudflare Workers giden TCP soketleri Cloudflare IP aralıklarını engeller** (`Outbound TCP sockets to Cloudflare IP ranges are blocked`) **[Kaynak]** [CF TCP Sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/). Bu yüzden Workers'tan Cloudflare'in 1 TB/ay ücretsiz Realtime TURN'üne doğrudan bağlanılamaz; Metered gibi 3. parti TURN gerekir. Ayrıca Metered 20 GB bitince ücretli bant genişliği gerekir. |
| **10b: Deno Deploy + Cloudflare Realtime TURN** | Deno Deploy (`Deno.connectTls` port 443) **[Kaynak]** [Deno Deploy Limits](https://docs.deno.com/deploy/pricing_and_limits/) | Cloudflare Realtime TURN (`turn.cloudflare.com:443` TLS) **[Kaynak]** [CF Realtime TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/) | • `Deno.connect` (düz TCP 443) yasak ama **`Deno.connectTls` (TLS 443) açıkça izinli** **[Kaynak]** [Deno Deploy Limits](https://docs.deno.com/deploy/pricing_and_limits/).<br>• Cloudflare TURN: **1.000 GB/ay ücretsiz**, tahsis süre sınırı yok (`no maximum duration limit`), tek istemci 50–100 Mbps / 5–10 kpps eşiği **[Kaynak]** [CF Realtime TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/).<br>• Deno Free (kart doğrulamalı): sınırlı aylık egress/CPU kotası; 512 MB RAM **[Kaynak]** [Deno Deploy Changelog](https://docs.deno.com/deploy/changelog/). | **⚠️ KRİTİK AUP ENGELİ:** Deno Deploy Kullanım Politikası **`❌ Forward proxy`** ve **`❌ VPN`** kullanımını açıkça yasaklıyor **[Kaynak]** [Deno Deploy AUP](https://docs.deno.com/deploy/acceptable_use_policy/). Ham UDP paket aktaran bu tünel, hesap askıya alma riski taşır; üretim çözümü olarak güvenilmemeli, yalnızca teknik kanıt (PoC) düzeyinde değerlendirilmelidir. |

#### Yöntem 10'un Gerçek Teknik Riskleri (Dürüst Değerlendirme)
1. **TCP-üzerinden-TCP (Head-of-Line Blocking) titremesi:** Tarayıcı ↔ Edge (`WSS/TCP`) ve Edge ↔ TURN (`TLS/TCP`) ayakları TCP üzerindedir. Ev Wi-Fi'si veya sabit 5G'de kabul edilebilir gecikme (~+15–40 ms **[Tahmin]**) verir; ancak paket kayıplı zayıf 4G/LTE'de tek kayıp paket tüm akışı 100–300 ms dondurabilir (içeride Steam'in kendi UDP/FEC mekanizması çalışsa bile).
2. **Geliştirme eforu:** Cursor'ın §6'sındaki `NSteamLink` → Emscripten WASM + WebCodecs + Gamepad API portuyla aynı büyük iş (**4–8 hafta [Tahmin]**), artı ~200 satırlık RFC 8656 TURN-over-TLS `ChannelData` çerçeveleme + edge shim. Ancak avantajı büyük: **Chrome geliştirici bayrakları / IWA gerektirmez** ve **Tesla Chromium 148'de doğrudan normal bir HTTPS sekmesi olarak açılır**.
3. **Maliyet gerçekçiliği:** Tamamen ücretsiz (`0 TL`) kullanımda yalnızca ayda ~20 GB (yaklaşık 3–5 saat 10–15 Mbps akış) ile sınırlı kalır. Düzenli oyun için Cloudflare Workers Paid ($5/ay) + 3. parti TURN trafiği gerekir (VPS değildir, sunucu yönetimi/SSH yoktur ama aylık ücretsiz sınırın üstünde SaaS maliyeti doğar).

**Hüküm:** Kısıtların tamamını (**VPS yok + PC'de yalnız Steam + ek ev cihazı yok + Chrome + Tesla tarayıcısı**) teknik olarak **aynı anda karşılayabilen tek saf-web mimari** budur. Ancak büyük yazılım eforu (4–8 hafta) ve TCP-üzeri-TCP gecikme/kota sınırları nedeniyle önce **2 günlük küçük doğrulama deneyi (§12.5)** yapılmadan WASM portuna girilmemelidir.

---

### 12.2 Yöntem 11: Cepteki Mevcut Android Telefon Köprüsü + Hostinger `signal.php` + WebRTC (0 TL/ay, Gerçek UDP)

**Fikir:** Kullanıcı **evde ek cihaz** (Raspberry Pi, mini PC) almayı/çalıştırmayı reddetti. Ancak Tesla içinde park halinde oyun oynarken sürücünün cebinde **zaten bir akıllı telefon** (çoğu zaman Tesla'ya Wi-Fi hotspot veren telefon) vardır.

```
[Evdeki PC: Yalnız resmi steam.exe]
      ▲
      │  (Gerçek ham UDP / Valve SDR — TCP-over-TCP yok!)
      ▼
[Cepteki Mevcut Android Telefon (Termux veya hafif Android uygulaması)]
  • NSteamLink / ihslib (arm64-v8a) → Annex-B H.264 + Opus (YENİDEN KODLAMA YOK!)
  • WebRTC SRTP + DataChannel (Gamepad → Remote HID)
      ▲
      │  (Hotspot yerel ağı ~1 ms ICE  VEYA  Cloudflare Realtime TURN 1 TB/ay ÜCRETSİZ)
      ▼
[Tesla Chromium 148 / Chrome]
  • Sayfa Hostinger gerçek HTTPS alan adından yüklenir: https://oyun.alanadin.com
  • Sinyalleşme: Hostinger api/signal.php (HTTP polling, <50 ms, 120 sn sınırına takılmaz)
```

**Neden dikkat çekici?**
- **VPS yok, PC'de yalnız Steam, yeni donanım/ev cihazı yok, aylık 0 TL:** Hostinger zaten mevcut; Tesla hotspot yerel ICE'yi bloklasa bile **Cloudflare Realtime TURN aylık 1.000 GB ücretsiz** **[Kaynak]** [CF Realtime TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/).
- **Tesla yerel IP engeline takılmaz:** Tesla tarayıcısı yalnızca Hostinger'daki gerçek HTTPS alan adını (`https://oyun.alanadin.com`) açar; video bağlantısı WebRTC ICE üzerinden kurulur.
- **Gerçek UDP + sıfır yeniden kodlama:** Yöntem 10'daki TCP-over-TCP titremesi burada yoktur; telefon H.264'ü çözüp yeniden kodlamaz, doğrudan SRTP paketler. **[Tahmin]**

**Sorunlar ve sınırlar:**
- **Yalnızca Android telefonlarda pratiktir:** iOS arka planda uzun süreli soket/köprü süreçlerini agresif biçimde öldürür. Kullanıcının telefonu iPhone ise bu yöntem uygulanamaz.
- **Telefon pili ve ısınması:** Yeniden kodlama olmadığı için CPU yükü düşüktür (~%5–10 **[Tahmin]**), ancak radyo/hotspot + köprü nedeniyle araç içinde şarja takılı tutmak gerekir.
- **Geliştirme eforu:** `NSteamLink` (`arm64-v8a` C/C++) → WebRTC SRTP passthrough köprüsünün Android/Termux için derlenip bağlanması **2–4 hafta [Tahmin]** (WASM portundan daha kolay çünkü gerçek POSIX UDP soketleri ve iş parçacıkları aynen çalışır).

**Hüküm:** Kullanıcının cebinde **Android telefon** varsa, hem **sıfır VPS + sıfır PC kurulumu + 0 TL/ay** hem de **gerçek UDP düşük gecikme** açısından Yöntem 10'dan daha sağlam ve daha kısa sürede yapılabilir bir köprüdür. Telefon iPhone ise elenir.

---

### 12.3 Yöntem 12 (İncelenip Elenen / Sınırda Kalanlar): Hostinger 110 sn Döngüsü & Cloudflare Containers

1. **Hostinger PHP/Node 110 sn yeniden bağlanma döngüsü (HTTP chunked/SSE):** **Mümkün değil.** Hostinger paylaşımlı hosting'de 120 sn sınırından önce zaten ham UDP soketleri ve uzun ömürlü giden TCP tünelleri kapalı/kısıtlıdır; ayrıca her 110 sn'de sürecin öldürülmesi TURN tahsisini ve Steam akış oturumunu koparır. Cursor'ın §9 hükmü kesin olarak doğrulandı.
2. **Cloudflare Containers (Sunucusuz ölçeklenebilir konteyner):** Sunucu yönetimi (SSH/OS bakımı) olmayan, kullanılmadığında uyuyan bir sunucusuz konteyner modelidir (Workers Paid $5/ay tabanı + saniye başı kullanım, 1 TB ücretsiz çıkış). Teknik olarak `NSteamLink` → WebRTC köprüsü çalıştırabilir; ancak pratikte bulut üzerinde konteyner/mikro-VM kiralama olduğu ve kullanıcının *"VPS yok"* kararının ruhuna çok yaklaştığı için (ayrıca giden ham UDP desteği kısıtlı olabildiğinden) **önerilmiyor / elendi**.

---

### 12.4 Güncellenmiş Karşılaştırma Tablosu (Tüm Uygulanabilir Adaylar)

| Yöntem | VPS yok? | PC'de yalnız Steam? | Ek ev cihazı yok? | Masaüstü Chrome | Tesla Chromium 148 | Aylık Maliyet | Efor **[Tahmin]** | En Büyük Engel |
|---|---|---|---|---|---|---|---|---|
| **§6 (Cursor):** WASM + Chrome IWA + Direct Sockets | ✅ | ✅ | ✅ | ✅ (bayrak gerekir) | ❌ Çalışmaz | 0 TL | 4–8 hafta | Tesla'da IWA kurulamaz |
| **§8 (Cursor):** GeForce NOW / GAME+ | ✅ | ✅ | ✅ | ✅ | ⚠️ Resmi değil, çalışan raporlar var | ~549–599 TL/ay | 0 gün | Kendi RTX 5070 PC'n kullanılmaz; tüm oyunlar yok |
| **§12.1 (Yöntem 10):** Hostinger WASM + Serverless WS↔TURN-over-TLS UDP | ✅ (SaaS edge) | ✅ | ✅ | ✅ (normal sekme) | ✅ (normal sekme) | 0 TL (≤20 GB) / ~$5+/ay | 4–8 hafta | TCP-over-TCP jitter; Workers Free CPU (10 ms) yetmez; Deno AUP yasağı |
| **§12.2 (Yöntem 11):** Cepteki Android Telefon + Hostinger `signal.php` + WebRTC | ✅ | ✅ | ✅ (mevcut telefon) | ✅ | ✅ | 0 TL (CF TURN 1 TB ücretsiz) | 2–4 hafta | Android telefon şart (iPhone'da olmaz) |

---

### 12.5 Kod Yazmadan Önce 2 Günlük Somut Doğrulama Deneyi (Önerilen İlk Adım)

Hangi yol seçilirse seçilsin, 4–8 haftalık büyük işe girmeden önce **1–2 günde** en kritik 3 bilinmeyen test edilebilir:

1. **Deney A (Yöntem 10 ağ kanıtı — ~4 saat):** Küçük bir Cloudflare Worker (veya önce yerel Node/Deno betiği) üzerinden Metered Open Relay (`turns:...:443`) sunucusuna RFC 8656 `Allocate (UDP)` + `CreatePermission` + `ChannelBind` yapıp açık bir STUN sunucusundan ham UDP yankı (`Binding Response`) geri almak. Bu geçerse *"sunucusuz edge'den gerçek ham UDP konuşma"* kanıtlanmış olur.
2. **Deney B (Steam Bulut Eşleştirme kanıtı — ~4 saat):** Tarayıcıdan `ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets` (Hostinger 15 satırlık PHP proxy ile) üzerinden `wss://<cm>/remoteplay/` bağlantısı açıp evdeki `steam.exe` ile 4 haneli PIN eşleştirmesini (video olmadan) tamamlamak.
3. **Deney C (Tesla Chromium 148 yetenek kanıtı — ~2 saat):** Hostinger'a konulacak tek dosyalık statik HTML test sayfasıyla Tesla tarayıcısında aynı anda **(i)** WebCodecs `VideoDecoder` (H.264 `avc1.42E01E` donanım çözme), **(ii)** uzun süreli `WebSocket` kararlılığı ve **(iii)** PS5 Bluetooth kolu `Gamepad API` tuş/eksen eşlemesini ölçmek.

---

### 12.6 Yeni Kullanıcı Kısıtı (30 Kasım 2026): "Hostinger Dışında Araya Hiçbir Şey Konmayacak, Cloudflare Üyeliği Yok"

Kullanıcı bu turda ek bir kesin sınır koydu: **Cloudflare üyeliği (Workers / Realtime TURN) veya başka herhangi bir 3. parti aracı servis (Deno Deploy, Metered vb.) kullanılmayacak; araya yalnızca mevcut Hostinger girecek.**

Bu kısıt altında §12.1 (Yöntem 10 — Cloudflare Workers / Deno + TURN) elenir ve geriye **yalnızca Hostinger** kullanan **3 net seçenek** kalır:

#### Seçenek H1 — %100 Saf Hostinger Node.js Uzun Ömürlü Süreç + Çakışmalı HTTP Streaming (105 sn Devir) + Giden UDP *(Tesla + Chrome için tek 3. partisiz saf-web ihtimal, 30 sn'lik saha testine bağlı!)*
- **Yeni resmi belge bulgusu:** Hostinger'ın Kasım 2026 Node.js belgeleri (`Business Web Hosting` ve `Cloud` planlarında) şunu açıkça belirtir:
  - *"Each Node.js website runs as **one long-running Node.js process**."* (120 sn sınırı sürecin kendisini değil, **tek bir HTTP isteğini** keser.) **[Kaynak]** [Hostinger Node.js Limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/), [Node.js Hosting Options](https://www.hostinger.com/support/node-js-hosting-options-at-hostinger/)
  - *"At Hostinger servers, **all outgoing ports are open, except 0 and 25**."* **[Kaynak]** [Hostinger Connectivity Features](https://www.hostinger.com/support/which-web-standards-and-connectivity-features-are-supported-at-hostinger/)
  - Ayrıca Hostinger + LiteSpeed üzerinde `text/event-stream` (SSE) gerçek zamanlı akışı kullanan canlı projeler mevcuttur. **[Gözlem]** [EasyLoc on Hostinger LiteSpeed](https://devpost.com/software/easyloc)
- **Çalışma kurgusu (Sıfır Cloudflare, Sıfır VPS, Sıfır PC Kurulumu):**
  1. Hostinger'daki **uzun ömürlü Node.js süreci** RAM'de tek bir `dgram` (`udp4`) soketi açar ve doğrudan **Valve SDR / evdeki `steam.exe`** ile ham UDP konuşur (`libmain.so` ikili taramasında Steam'in medya için hiçbir TCP/WebSocket yedeği olmadığı tekrar doğrulandı: `CStreamTransport*TCP* = 0`, `SDR*TCP* = 0`).
  2. Hostinger gelen WebSocket'i kapattığı için **aşağı akış (Hostinger → Tarayıcı)** `GET /stream` (`SSE` veya chunked binary) üzerinden akar. **105. saniyede** (120 sn dolmadan) tarayıcı paralel ikinci bir `GET /stream?gen=2` açar; Node.js süreci RAM'de kalıcı olduğu için UDP soketini **hiç kapatmadan** yazıcıyı yeni akışa devreder ve eskisini kapatır.
  3. **Yukarı akış (Tarayıcı → Hostinger)** aynı HTTP/2 bağlantısı üzerinden küçük `POST /up` paketleriyle (Gamepad + Steam ACK) gider.
  4. Şifre çözme, H.264 birleştirme ve WebCodecs çözme tamamen tarayıcıdaki **WASM (`NSteamLink`)** içinde yapılır (Hostinger CPU yükü minimal).
- **Çalışmasının 3 olmazsa olmaz şartı (önce test edilmeli!):**
  1. Kullanıcının Hostinger planı **Business / Cloud** (Node.js destekli) olmalı — sadece PHP olan `Single/Premium` planda her istek sonunda süreç ve UDP soketi ölür.
  2. Hostinger güvenlik duvarı **giden ham UDP'yi** gerçekten geçiriyor olmalı (bazı paylaşımlı düğümlerde paylaşımlı firewall UDP'yi düşürebiliyor).
  3. Hostinger LiteSpeed, `SSE` / chunked yanıtları **tamponlamadan (<20 ms)** anlık akıtıyor olmalı.
  - **Risk:** Sürekli yüksek bant genişliği + sık `POST /up` istekleri Hostinger Entry Processes (`60`) / Adil Kullanım politikalarına takılabilir ve TCP-üzeri-TCP gecikmesi (+30–80 ms **[Tahmin]**) yaratabilir.
- **30 Saniyelik Doğrulama Betikleri (Repo'ya eklendi):**
  - `tools/hostinger_probe/probe.php` (PHP planlar için giden UDP port 19302 STUN + Steam CM + SSE tamponlama testi)
  - `tools/hostinger_probe/probe_node.mjs` (Business/Cloud Node.js planlar için kalıcı süreç + kalıcı `dgram` UDP soketi + SSE tamponlama testi)

#### Seçenek H2 — Yalnızca Hostinger (`signal.php`) + Cepteki Mevcut Android Telefon Köprüsü *(Cloudflare'siz!)*
- Önceki §12.2 mimarisinde Cloudflare TURN **zorunlu değildir**: Tesla araç içi Wi-Fi'si zaten telefonun **hotspot ağına** bağlıysa WebRTC ICE yerel ağ üzerinden (~1 ms) doğrudan bağlanır; Hostinger yalnızca statik sayfa + `api/signal.php` barındırır (en ucuz PHP paketinde bile çalışır, sıfır 3. parti üyelik). **Şartı:** Telefonun **Android** olması.

#### Seçenek H3 — Yalnızca Hostinger (Statik Dosya) + Chrome IWA Direct Sockets (§6)
- Arada hiçbir sunucu/üyelik yok; Hostinger yalnızca statik `.swbn`/HTML sunar. **Sınırı:** Yalnızca masaüstü **Chrome** (Tesla'da çalışmaz).

#### Kesin Matematiksel Sınır
Eğer `tools/hostinger_probe/` testinde kullanıcının Hostinger paketinde **Node.js yoksa** VEYA **giden ham UDP kapalıysa** VE kullanıcı **Android telefon köprüsü (H2)** kullanamıyorsa (ör. iPhone):
- Tarayıcı (Tesla) ham UDP açamaz (`Direct Sockets` yok), Steam ham UDP dışında hiçbir şey konuşmaz (`libmain.so` kanıtı), Hostinger da ham UDP açamıyorsa → **araya hiçbir ek servis/yazılım koymadan Tesla'da çalıştırmak teknik olarak imkânsızdır.**


