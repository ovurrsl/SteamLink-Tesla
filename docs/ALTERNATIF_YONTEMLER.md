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
