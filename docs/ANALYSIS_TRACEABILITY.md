# SteamLink-Tesla Referans Analizi ve İzlenebilirlik Raporu (R1)

Bu belge; resmi Steam Link istemcileri, Valve açık kaynak depoları, yerel paket ikilileri ve `morluto/rea` mühendislik kurallarından çıkarılan **tüm ekranların, akışların, QSS tasarım belirteçlerinin, QRC/SVG varlıklarının ve Sony DualSense (`054C:0CE6` / `054C:0DF2`) girdi-çıktı protokolünün** `SteamLink-Tesla` içindeki karşılıklarını izlenebilir biçimde haritalar.

- **Referans Kapsam Etiketleri (`morluto/rea` kanıt disiplini)**:
  - `[Gözlem]`: Depo kaynaklarından, yerel paket ikililerinden (`1.4.5.326` / `1.4.9.332`) veya çalışma zamanı çıktılarından doğrudan doğrulanmış olgu.
  - `[Çıkarım]`: Doğrulanmış ikili/kaynak bulgularından türetilen davranış veya mimari gereksinim.
  - `[Hedef]`: M3–M5 kapsamında tamamlanması planlanan hedef dosya veya parite farkı.

---

## 1. Mevcut Belgelerle İlişki ve Kapsam Sınırı

- [STEAM_LINK_OZELLIK_ENVANTERI.md](./STEAM_LINK_OZELLIK_ENVANTERI.md): Önceki v0.5/v0.6 taban çizgisini belgeler (3. satırda arayüzün henüz resmi istemcinin piksel kopyası olmadığını ve klavye/fare yolunun kapalı tutulduğunu belirtir). R1–R3 hedefleriyle birlikte `web/` arayüzü 1:1 Steam Link QSS/akış paritesine ve 3 katmanlı DualSense mimarisine (`Gamepad API` + `WebHID` + `CControllerOverlay`) yükseltilmiştir; ilgili eski notlar tarihsel taban olarak korunur.
- [TEMA_YUKLEME.md](./TEMA_YUKLEME.md): [EXTRACT.bat](../tools/steamlink-assets/EXTRACT.bat), [extract.mjs](../tools/steamlink-assets/extract.mjs) ve [steamlink-vendor.mjs](../server/steamlink-vendor.mjs) tabanlı `vendor-steamlink/` çıkarımını açıklar. Bu rapor Node `v22.14.0` zstd/APK çıkarım düzeltmelerini ve 7 `CControllerOverlay` SVG eşlemesini güncel duruma bağlar.
- [TESLA_TARAYICI.md](./TESLA_TARAYICI.md): Tesla Chromium (`dpr ~1.53`), MCU2/MCU3 donanım farkları, hedef görünüm alanları (`1254×784`, `773×601`, `1920×1200`) ve WebHID kısıtı altında W3C Gamepad API zorunluluğunu tanımlar.
- [SISTEM_IYILESTIRME_RAPORU.md](./SISTEM_IYILESTIRME_RAPORU.md) ve [EKSIK_KONTROL_LISTESI.md](./EKSIK_KONTROL_LISTESI.md): Ses/video gecikme iyileştirmelerini, ağ dayanıklılığını ve operasyonel kontrol listesini belgeler.
- [PROJECT_PLAN_V07.md](./PROJECT_PLAN_V07.md): M1–M5 kilometre taşlarını ve 3 arayüz sözleşmesini (Browser Input, Bridge RemoteHID, `web/` <-> `server/public/` senkronizasyonu) tanımlar.

---

## 2. R1 Referans Kaynak Sütunları (4 Ana Kaynak)

| # | Kaynak | İncelenen Bileşenler | Projeye Doğrudan Katkı |
|---|---|---|---|
| 1 | `https://github.com/flathub/com.valvesoftware.SteamLink` | `com.valvesoftware.SteamLink.yml`, `patches/steamlink/qtbase.patch`, `com.valvesoftware.SteamLink.metainfo.xml`, `README.md`, `ThirdPartyLegalNotices.html` `[Gözlem]` | Resmi Linux ikilisinin (`steamlink-1.4.5.326.tgz`, 20.4 MB) **Qt 6.9.2 (`QWidget` + `qtsvg` + `qtwayland`) + SDL2 + FFmpeg 4.3.2** tabanlı olduğunu doğrular; `qtbase.patch` (`qevent.h:1239-1353`, `qevent.cpp:1165-1228`) `QEvent::Controller` (`QControllerEvent`) oyun kolu gezintisini tanımlar; `README.md` `steam-devices` udev gereksinimini belirtir; `homescreen1280-2.png` (`1280×720`) resmi görsel parite referansıdır. |
| 2 | `https://github.com/ValveSoftware` (`steamlink-sdk`, `steam-devices`, `libsdl-org/SDL`) | `steamlink-sdk` (`README.md`, `external/` Qt `5.14.1` / `6.6.1` yamaları), `steam-devices/60-steam-input.rules:40-50`, `SDL_hidapi_ps5.c`, `SDL_gamepad_db.h:570` `[Gözlem]` | `steamlink-sdk` ARMv7/GLES2 donanım profilini ve `116×116` uygulama simgesi kuralını belgeler (not: Windows çalışma ağacı `aux.c` ayrılmış dosya adı nedeniyle `git ls-tree`/`git show` ile okunur). `60-steam-input.rules` PS5 DualSense (`054c:0ce6`) ve DualSense Edge (`054c:0df2`) USB/BT `hidraw` `uaccess` kurallarını verir. `SDL_hidapi_ps5.c` + Linux `hid-playstation.c` DualSense girdi/çıktı bayt düzeni ve `0x05`/`0x09`/`0x20` özellik raporlarının kaynağıdır. |
| 3 | Yerel Paketler (`c:\Users\ovurr\Desktop\SteamLink-Tesla`) | `Steam+Link_1.4.9_APKPure.xapk` (34,491,289 B), `com.valvesoftware.SteamLink-beta.zip` (259,763 B), `com.valvesoftware.SteamLink.flatpakref` (4,044 B), `steamlink.deb` (28,418 B) `[Gözlem]` | **APK `1.4.9.332`** (`config.arm64_v8a.apk`): `libshell_arm64-v8a.so` (20.05 MB) içinde **120 QRC girdisi** (`shell.qss` 23,283 B zlib, 30 `.qm` çeviri dosyası — `shell_tr_TR.qm` 15 Qt bağlamında 314 Türkçe dize, 81 SVG, 5 `panelmain_*.png`, `connecting.gif`, `support_url.png`, `click.flac`); `libmain.so` (16.56 MB) içinde **205 `<svg>`** ve 7 benzersiz `CControllerOverlay` docname varlığı; `libSDL3.so` içinde PS5 DualSense/Edge HIDAPI sembolleri. **Linux `1.4.5.326`** (`package/bin/steamlink`, 21.21 MB): **90 çeviri-dışı QRC girdisi** (9'u `flags=4` zstd sıkıştırmalı) ve **212 `<svg>`**. **`steamlink.deb`**: Raspberry Pi `/usr/bin/steamlink` önyükleyicisi ve `hicolor` simgeleri. |
| 4 | `https://github.com/morluto/rea` | 6 beceri (`reverse-engineer-anything` v63, `rea-analysis-optimization`, `rea-bug-fix`, `rea-changelog-update`, `rea-ci-tests-audit`, `rea-tool-design`), 8 referans kılavuzu, 6 yönlendirilmiş istem, `AGENTS.md`, `docs/reconstruction-coverage.md`, `docs/development/tool-design.md` `[Gözlem]` | Kanıt kaynak ayrımı (**Observation / Inference / Unknown**), çoklu ekran görüntüsü piksel/yapı paritesi doğrulaması (`reconstruction-coverage.md`), geliştirici olmayan kullanıcıya yönelik açık Türkçe metin (`AGENTS.md`), üretici-sahipli fail-closed hata/geri dönüş durumları (`tool-design.md:168-228`), tek merkezli sınır ayrıştırması (`tool-design.md:370-439`) ve sahte-yeşil olmayan bağımsız test kâhinleri (`rea-ci-tests-audit`). |

---

## 3. Ekran ve Akış İzlenebilirlik Matrisi (15 Qt Bağlamı -> `web/`)

`libshell_arm64-v8a.so` (`shell_tr_TR.qm`, 314 dize) ve `package/bin/steamlink` (`CPanel*` / `CStream*` / `CController*` sınıfları) kaynaklı tüm ekranlar:

| Qt Bağlamı / Ekran | Resmi Davranış ve QRC/QSS Kaynağı `[Gözlem]` | Mevcut Durum (`web/`) `[Gözlem]` | Hedef Parite ve Sorumlu Modül `[Hedef]` |
|---|---|---|---|
| `CPanelLogo` | `#000000` zemin üstünde ortalanmış `steam_logo.svg` (`200×200`) açılış ekranı. | Yok; doğrudan `#homeStage` açılır. | Zamanlı/atlanabilir `#000000` + `steam_logo.svg` (`200×200`) açılışı ([steamlink-screens.js](../web/steamlink-screens.js), [steamlink-qss.css](../web/steamlink-qss.css)). |
| `CPanelWelcome` | İlk çalıştırmada `"STEAM LİNK'E HOŞ GELDİNİZ"` (`60px`), alt başlık (`50px`) ve `BAŞLAYIN` (`400×120`, `50px`) -> `CPanelComputers`. | `scr === 'welcome'` [steamlink-screens.js](../web/steamlink-screens.js) içinde var ama otomatik tetiklenmiyor. | İlk ziyarette `localStorage` bayrağıyla otomatik gösterim ([steamlink-screens.js](../web/steamlink-screens.js)). |
| `CPanelComputers` | `"Bilgisayara Bağlan"` listesi, `radio_button_checked.svg`, boş durumda destek URL + alt butonlar (`Atla`, `Tekrar Tara`, `Diğer Bilgisayar`). | `computers` & `computer-settings` ekranları + eski `#hostSelect` (`Select Computer`) [index.html](../web/index.html) içinde paralel duruyor. | Eski `#hostSelect` katmanını kaldırıp tek `#slScreenHost` QSS akışında birleştirme. |
| `CPanelMain` (Ana Ekran) | `MainPanelTitle` (`80px`), sağ üst `96×96` Ayarlar/Yardım, `315×210` Oynat kartı, altta `48×48` devre dışı ikon şeridi, `100×76` Bilgisayar/Kontrolcü/Ağ durum satırları, `278×130` oyun kısayolları. | `#homeStage` [index.html](../web/index.html) ve [home.css](../web/home.css) içinde sabit `1024×498` ölçek kilidi (`app.js` `fitStages`). | Sabit `1024×498` kilidini kaldırıp Tesla (`1254×784`, `773×601`, `1920×1200`) ve masaüstü (`1280×720`) için duyarlı QSS ölçekleme ([home.css](../web/home.css), [steamlink-qss.css](../web/steamlink-qss.css), [app.js](../web/app.js)). |
| `CPanelSettings` | 3 büyük karo (`Bilgisayar`, `Kontrolcü`, `Yayın`; isteğe bağlı 4. `VirtualHere`). | `settings` QSS ekranı var ama paralel eski `#settingsView` çekmecesi ([index.html](../web/index.html)) hâlâ mevcut. | Ayarları QSS ekranlarında konsolide et, mükerrer `#settingsView` çekmecesini temizle (hesap/claim akışını koruyarak). |
| `CPanelConnect` & `CheckForUpdates` | `#btnPlay` sonrası `connecting.gif` bağlantı ekranı, 4 haneli `AuthorizationCode` (`120px`) PIN ekranı, ağ testi (`NetworkTestGraph` + Mbps / `% frame loss` / `ms variance` + iyileştirme sorusu) ve bağlantı hata diyalogları. | `#btnPlay` doğrudan `startWebRtcSession('stream')` başlatıyor; PIN için eski `#pinModal` (`<dialog>`) açılıyor. | `#btnPlay` -> `connecting` akışı, ağ testi grafiği ve kullanıcı dostu hata/onay diyaloglarının QSS `CPanelDialog` üzerinde birleştirilmesi. |
| `CPINEntry` & `CHostEntry` | `100×80` sayısal PIN tuş takımı (`digit_0..9.svg`, `key_backspace.svg`) ve `60×80` `CKeyButton` IP/ana makine klavyesi. | `other-computer` ekranı düz HTML input kullanıyor. | QSS `CPINButton` (`digit_0..9.svg`, `key_backspace.svg`) ve `CHostEntry` tuş takımı bileşenleri. |
| `CPanelControllers` | Bağlı kontrolcüler (`steam_controller.svg` / `game_controller.svg`), `Kontrolcü Eşle` (`360×340` 2 karo), `Kontrolcüyü Test Et` ve görsel düğme/eksen eşleme sihirbazı (`panelcontroller_map_*.svg`, `controller_button.svg`, `controller_axis_*.svg`). | `controller-test` ham `#0/#1` metin listesi basıyor; WebHID DualSense eşleme/durum UI'ı yok. | Görsel SVG haritalama/test sihirbazı + DualSense WebHID eşleme butonu ve özellik/geri dönüş durum kartı ([steamlink-screens.js](../web/steamlink-screens.js), [dualsense-hid.js](../web/dualsense-hid.js)). |
| `CPanelStreaming` & `CPresetWidget` | 3 ön ayar karosu (`Varsayılan`, `Geliştirilmiş 1080p`, `Geliştirilmiş 4K`), 5 özelleştirme başlığı (`Genel`, `Ağ Bağlantısı`, `Görüntü`, `Ses`, `Girdi`) + sağ `PanelDescription` sütunu ve alt ayar satırları (`CSettingsOptionWidget`). | `streaming-topics` sağ `PanelDescription` sütunu boş/eksik; `topic-input` içindeki `controllerOverlay` tercihi yayın sırasında uygulanmıyor. | Sağ `PanelDescription` sütununu ekle, `controllerOverlay` tercihini uygula, DualSense WebHID ayarlarını `topic-input` altına bağla. |
| `CPanelSupport` & `CPanelVirtualHere` | Sol konu butonları + sağda sürüm, destek URL, `support_url.png` QR (`269×269`), beta/kararlı seçimi; VirtualHere USB paylaşım durumu. | `support` & `virtualhere` QSS ekranları var; ancak eski İngilizce `#helpView` ([index.html](../web/index.html)) hâlâ DOM'da. | İngilizce `#helpView` kalıntısını kaldırıp `CPanelSupport` üzerinde birleştir. |
| `CPanelDialog` | `#80000000` karartma, `dialog_background.svg` (`640×288` / `1024×288`), `40px` başlık, `30px` gövde, `Tamam` / `İptal`. | Eski `#pinModal` ve dağınık uyarı katmanları. | Tek QSS `CPanelDialog` bileşeniyle tüm onay/hata/PIN pencerelerini sunma. |
| `CControllerOverlay` (`libmain.so`) | Yayın içi sanal oyun kolu + HUD aksiyonları (`link_touch_iconpower.svg`, `srp_controlleroverlay_audiotrack.svg`, `srp_controlleroverlay_iconmovemouse*.svg`, `srp_controlleroverlay_iconmousespeed*.svg`, `diagonal_line.svg`). | `#streamView` HUD (`#btnStreamMenu` `aria-label="Menu"` İngilizce) + `#touchController` [index.html](../web/index.html) içinde kısmi simgelerle çalışıyor. | `libmain.so` içinden çıkarılan 7 `roles.touchIcons` SVG'siyle tam `CControllerOverlay` menüsü, `controllerOverlay` tercihi ve Türkçe erişilebilirlik etiketleri. |

---

## 4. QSS Tasarım Belirteçleri ve Duyarlı Ölçekleme (`shell.qss`)

`libshell_arm64-v8a.so` içinden çıkarılan `shell.qss` (`23,283` B, SHA-256 `bd0c5a7021305dd0da54ce27664d7943cfd37c772db6b1bc4b2f16092d0deb50`) doğrudan [steamlink-vendor.mjs](../server/steamlink-vendor.mjs) (`parseQssMetrics`) ve [theme.js](../web/theme.js) (`applyQssVariables`) tarafından tüketilir:

| QSS Belirteci / Seçici (`shell.qss`) | Resmi Değer (`1280×720` Referans) `[Gözlem]` | CSS / JS Karşılığı |
|---|---|---|
| Düğme Normal / Seçili / Hover / Basılı | `#80078DDB` (`rgba(7,141,219,0.5)`), `#0099E6`, `#1AB2FF`, `#33AAFF` | `--sl-qss-btn`, `--sl-qss-btn-selected`, `--sl-qss-btn-hover`, `--sl-qss-btn-pressed` ([steamlink-qss.css](../web/steamlink-qss.css), [theme.js](../web/theme.js)) |
| Devre Dışı Metin / Ayırıcı / Açıklama / Durum | `#80ffffff`, `2px #8050a0b3`, `#bbc5cd` (`max-width: 86%`), `#9dacb8` | `--sl-qss-sep`, `--sl-muted`, `--sl-status-muted` |
| Durum Hazır / Hata Kırmızısı | `#59BF40` (`status_ready.svg`), `#E02728` (`video_disabled.svg`, `close_button.svg`) | `--sl-ok`, `--sl-bad` |
| Girdi Alanı & Kaydırıcı | `QLineEdit` `#dadbdb` (`2px solid #ffffff`, `[error="true"]`: `#FF2C2C`); slider `sub:#dadbdb` / `add:#163f56` | `--sl-qss-input-bg`, `.qss-input`, `.qss-slider` ([steamlink-qss.css](../web/steamlink-qss.css)) |
| Diyalog Arka Planı | Backdrop `#80000000`, gövde `#1E2834`, üst vurgu `#0056D6 -> #1A9FFF` (`dialog_background.svg`) | `--sl-dialog-bg`, `.qss-dialog` |
| Tipografi Ölçeği | Taban `30px`, `MainPanelTitle` `80px`, `PanelTitle` `50px`, `PanelWelcomeTitle` `60px`, `MainPanelPlayButton` `40px`, `AuthorizationCode` `120px`, `DialogTitle` `40px` (`Noto Sans` 400/500/700) | `loadNotoFonts()` ([theme.js](../web/theme.js)) + `clamp()`/oranlı viewport ölçekleme (`1254×784`, `773×601`, `1920×1200`, `1280×720`) |
| Kontrol Geometrisi | `Panel` `50px` boşluk, `PanelHeader` `115px`, alt ekran yuvarlak buton `64×64`, ana yuvarlak buton `96×96`, `MainPanelPlayButton` `315×210` (`120×120` ikon), `ComputerWidget` `355×246`, `StreamingSettingsTopicButton` `530×80`, `CSettingsOptionWidget` `530×60`, `CPINButton` `100×80`, `CKeyButton` `60×80`, `CDialogContent` `640×288` (`LargePanelDialog`: `1024×288`) | `parseQssMetrics()` ([steamlink-vendor.mjs](../server/steamlink-vendor.mjs)) & [steamlink-qss.css](../web/steamlink-qss.css) / [home.css](../web/home.css) |

---

## 5. QRC Varlıkları, `CControllerOverlay` SVG'leri ve Çıkarım Hattı

### 5.1 90 Çeviri-Dışı QRC Varlığı (`libshell_arm64-v8a.so` & `package/bin/steamlink`)
- **Çekirdek (4)**: `/version.txt`, `/resources/shell.qss`, `/resources/sounds/click.flac`, `/resources/placeholder.svg`
- **Arka Planlar ve Medya (7)**: `/resources/panelmain_{960x640,1136x640,1280x720,1920x1080,2048x1536}.png`, `/resources/connecting.gif`, `/resources/support_url.png`
- **UI Çerçeve (4)**: `/resources/UI/{arrow_left,arrow_right,dialog_background,radio_button_checked}.svg`
- **Kök SVG'ler (16)**: `computer_icon.svg`, `computer_simple.svg`, `devices_icon.svg`, `game_controller.svg`, `game_controller_simple.svg`, `headset_icon.svg`, `network_icon.svg`, `status_ready.svg`, `steam_controller.svg`, `steam_controller_simple.svg`, `steam_logo.svg`, `streaming_preset_default.svg`, `streaming_preset_1080p.svg`, `streaming_preset_4K.svg`, `tv_icon.svg`, `virtualhere.svg`
- **`/resources/icons/` (59 SVG)**: 20 durumlu üst/ayar düğmesi (`{back,close,help,next,settings}_button{,_hover,_pressed,_selected}.svg`), 4 durum/ses ikonu (`{audio_disabled,input_disabled,microphone_enabled,video_disabled}.svg`), 5 konu ikonu (`settings_{audio,controller,display,network,system}.svg`), 9 kol/düğme glifi (`controller_button.svg`, `chord_{a,b,x,y}.svg`, `chord_{a,b,x,y}_PS4.svg`), 11 tuş takımı SVG'si (`digit_{0..9}.svg`, `key_backspace.svg`), 5 eksen/başparmak SVG'si (`controller_axis_{up,down,left,right}.svg`, `thumb.svg`), 4 kontrolcü harita diyagramı (`panelcontroller_map_{a_south,a_east,back,ps}.svg`), artı `play_button.svg` (`4+7+4+16+59 = 90`).
- **Çeviri ve Yazı Tipleri**: APK içinde 30 `.qm` (`shell_tr_TR.qm` 314 dize) ve `ensureNotoFonts()` aracılığıyla `NotoSans-{Regular,Medium,Bold}.ttf`.

### 5.2 `CControllerOverlay` SVG Envanteri (`libmain.so` & `package/bin/steamlink`)
Hem `libmain.so` (205 `<svg>` içinde 11 `sodipodi:docname` eşleşmesi) hem de Linux `bin/steamlink` (212 `<svg>` içinde aynı 11 eşleşme) aşağıdaki **7 benzersiz dokunmatik katman SVG'sini** içerir; [steamlink-vendor.mjs](../server/steamlink-vendor.mjs) `buildManifest()` bunların tamamını `manifest.roles.touchIcons` altına haritalar:

| `sodipodi:docname` | `manifest.roles.touchIcons` Anahtarı | Rolü (`manifest.icons[].role`) |
|---|---|---|
| `link_touch_iconpower.svg` | `power` | `touch-power` (Yayın çıkış / güç düğmesi) |
| `srp_controlleroverlay_audiotrack.svg` | `audio` | `touch-audio` (Yayın içi ses kanalı düğmesi) |
| `srp_controlleroverlay_iconmovemouse_default.svg` | `mouse` | `touch-mouse` (Fare modu açık) |
| `srp_controlleroverlay_iconmovemouseoff_default.svg` | `mouseOff` | `touch-mouse-off` (Fare modu kapalı) |
| `srp_controlleroverlay_iconmousespeed1_default.svg` | `mouseSpeed1` | `touch-mouse-speed-1` (Fare hassasiyeti düşük) |
| `srp_controlleroverlay_iconmousespeed3_default.svg` | `mouseSpeed3` | `touch-mouse-speed-3` (Fare hassasiyeti yüksek) |
| `diagonal_line.svg` | `diagonalLine` | `touch-diagonal-line` (Katman ayırıcı çizgisi) |

### 5.3 Çıkarım Hattı Dayanıklılığı (`server/steamlink-vendor.mjs` & `tools/steamlink-assets/extract.mjs`)
1. **Node `v22.14.0` Zstd + APK/XAPK Desteği**: Node `v22.14.0` içinde `zlib.zstdDecompressSync` `undefined` olduğundan Linux `steamlink-1.4.5.326.tgz` içindeki 9 `flags=4` QRC girdisi (`shell.qss`, `settings_button*.svg`, `panelcontroller_map_*.svg`, `steam_controller.svg`) daha önce ham zstd baytı olarak diske yazılıyordu. [steamlink-vendor.mjs](../server/steamlink-vendor.mjs) artık:
   - `extractQtResourcesDetailed()` içinde `qt_resource_name` başlangıcını `versionHit - eNameOff` ile hesaplayarak APK `libshell_arm64-v8a.so` (`nameOff = 0x36`, `flags=0/1` zlib) kaynaklarının tamamını (`90/90`, `shell.qss` `23,283` B) çıkarır.
   - `zlib.zstdDecompressSync` yoksa `zstd` CLI'ını dener; o da yoksa `flags=4` girdilerini bozuk yazmak yerine güvenli biçimde atlar (`skippedZstd`) ve önbellek doğrulamasında (`isValidCachedManifest`) `28 b5 2f fd` zstd başlığı taşıyan eski dosyaları geçersiz sayar.
   - Saf JS `parseZipEntries()` (`node:zlib.inflateRawSync`) ve `extractFromPackageBuffer()` ile `.xapk` -> `config.arm64_v8a.apk` -> `libshell_arm64-v8a.so` + `libmain.so` çıkarımını Windows'ta harici `unzip` gerektirmeden gerçekleştirir; Hostinger'da (Node 24, yerel `.xapk` yok) `DEFAULT_URL` `.tgz` indirme yolunu korur.

---

## 6. `QControllerEvent` Navigasyon Kuralları Eşlemesi

`flathub/com.valvesoftware.SteamLink/patches/steamlink/qtbase.patch` (`qevent.h:1239-1353`, `qevent.cpp:1165-1228`) kaynağındaki denetleyici arayüz kuralları:
- **Düğme Sabitleri**: `BUTTON_A/B/X/Y`, `BUTTON_BACK`, `BUTTON_GUIDE`, `BUTTON_START`, `BUTTON_LEFTSTICK/RIGHTSTICK`, `BUTTON_LEFTSHOULDER/RIGHTSHOULDER`, `DPAD_UP/DOWN/LEFT/RIGHT`.
- **Analog Çubuk Nicemlemesi**: `THUMBSTICK_LEFT/RIGHT` için saat yönünde `0..2π` açı ve `2π/8` dilimli 8 yönlü yönlendirme (`distance > 0` eşiğiyle); `TRIGGER_LEFT/RIGHT` analog eksenleri.
- **Web Eşlemesi**:
  - Ekran içi gezinme: `pollScreenGamepad()` ([steamlink-screens.js](../web/steamlink-screens.js)) ve mekansal odak motoru ([app.js](../web/app.js)) — `D-Pad`/sol çubuk odak hareketi, `A/✕` onay, `B/○` veya `Escape` geri, `LB/RB` sekme geçişi.
  - Glif geçişi: `syncVendorControllerGlyphs()` ([theme.js](../web/theme.js)) ve `hintFaces()` ([gamepad-map.js](../web/gamepad-map.js)) PlayStation (`dualsense`, `dualsense-edge`, `ds4`) kollarında `chord_*_PS4.svg` (`✕ / ○ / □ / △`), diğerlerinde `chord_*.svg` (`A / B / X / Y`) gösterir.

---

## 7. Sony DualSense (`054C:0CE6` & `054C:0DF2`) Uçtan Uca İzlenebilirlik Matrisi

| Katman / Özellik | Kaynak Spesifikasyon (`SDL_hidapi_ps5.c`, `hid-playstation.c`, Chromium) `[Gözlem]` | Web / Tarayıcı Karşılığı | Köprü & Steam Remote Play Karşılığı (`pc-bridge/`) |
|---|---|---|---|
| **Kimlik & Çakışma Önleme** | `054C:0CE6` (DualSense), `054C:0DF2` (DualSense Edge); `DS4` (`054C:05C4`/`09CC`) da `"Wireless Controller"` raporlayabildiğinden VID/PID öncelikli ayrım şarttır. | `detectControllerKind`, `detectDetailedControllerKind`, `isDualSenseEdge`, `extractVidPid` ([gamepad-map.js](../web/gamepad-map.js)) | `CONTROLLER_PROFILES.dualsense` (`0x054c:0x0ce6`, `hid-reports.mjs`) + [session.mjs](../pc-bridge/steam/session.mjs) `_announceVirtualGamepad` |
| **Katman 1: W3C Gamepad API (Tesla & Geri Dönüş)** | `buttons[0..15]`, `16` (PS/Guide), `17` (Touchpad click — Linux `hid-playstation` `0x8000` nedeniyle Chromium `MapperPs4Ps5` yalnızca 17 düğme verebilir), `18` (Mute slotu), `axes[0..3]`, `vibrationActuator`. | `GAMEPAD_BUTTON_COUNT = 19`, `normalizeGamepad`, `encodeGamepadBinary` (18B `0x47`), `playGamepadRumble` ([gamepad-map.js](../web/gamepad-map.js)) | `dispatchInputMessage` ([bridge.mjs](../pc-bridge/bridge.mjs)) + ikili hızlı yol |
| **Katman 2: WebHID Girdi (`0x01` USB / `0x31` BT)** | USB: `reportId=0x01` (63B, offset 0). BT: ilk `0x01` (9B) sonrası `receiveFeatureReport(0x05/0x09/0x20)` ile `0x31` (77B, offset 1, `0xA1` CRC32 doğrulaması). 2 parmak dokunmatik yüzey (`1920×1080`, ters `0x80` temas biti), 6 eksen IMU + `0.33µs` zaman damgası, Mute (`0x04` bayt 10), Edge Fn1/Fn2/paddles, pil/kulaklık. | `DualSenseHidManager`, `DUALSENSE_HID_FILTERS`, `DUALSENSE_TOUCHPAD_WIDTH/HEIGHT` ([dualsense-hid.js](../web/dualsense-hid.js)) | `packDualSenseReport(state, seq)` (Mute `0x04`, Edge bitleri, `sensor_timestamp`), slot bazlı artan `seq` (`0..255`), `device_get_feature_report` `0x05` (41B) / `0x09` (20B) / `0x20` (64B) yanıtları ([hid-reports.mjs](../pc-bridge/input/hid-reports.mjs), [session.mjs](../pc-bridge/steam/session.mjs)) |
| **Katman 2: WebHID Çıktı Geri Bildirimi (`0x02` USB / `0x31` BT)** | USB `sendReport(0x02, 47/62B)` (offset 0), BT `sendReport(0x31, 77B)` (`payload[0]=(seq<<4)`, `0x10` etiketi, offset 2, `0xA2+0x31` CRC32, BT açılış LED animasyonu için `valid_flag2=0x02` + `lightbar_setup=0x02`). `HAPTICS_SELECT` (`0x02`) + rumble, 11B L2/R2 uyarlanabilir tetik modları (`DUALSENSE_TRIGGER_MODES`), Lightbar RGB, 5 Oyuncu LED'i, Mute LED. | `DualSenseHidManager.applyFeedback()` + `DUALSENSE_TRIGGER_MODES` / `DUALSENSE_PLAYER_LED_PRESETS` / `DUALSENSE_MUTE_LED` ([dualsense-hid.js](../web/dualsense-hid.js)); WebHID yoksa `vibrationActuator` geri dönüşü | `_handleHidToRemote` ([session.mjs](../pc-bridge/steam/session.mjs)) -> `dualsense-feedback` + geriye dönük uyumlu `rumble` olayı -> DataChannel ([bridge.mjs](../pc-bridge/bridge.mjs)) |
| **Tekilleştirme ve Fail-Closed Geri Dönüş** | `navigator.hid` yoksa (Tesla Chromium), kullanıcı reddederse (`NotAllowedError`), seçim boşsa veya bağlantı koparsa hata fırlatmadan Gamepad API'ye döner; iki API aynı kolu gördüğünde çift girdiyi önler. | `isGamepadSuppressed`, `filterGamepads`, durum olayları (`unavailable` / `denied` / `disconnected`) ([dualsense-hid.js](../web/dualsense-hid.js), `gamepadMatchesHidDevice` / `filterGamepadApiPads` [gamepad-map.js](../web/gamepad-map.js)) | Katman 3 sanal kol (`#touchController` + `CControllerOverlay`) fiziksel kol olmadığında kesintisiz devralır. |

---

## 8. `web/` <-> `server/public/` Senkronizasyonu ve Önbellek Sınırı

- **Tek Yönlü Doğrulanan Ayna**: [PROJECT_PLAN_V07.md](./PROJECT_PLAN_V07.md) Sözleşme 3 uyarınca `web/` altındaki tüm paylaşılan dosyalar (`api/signal.php` ve çalışma zamanında çıkarılan gitignored `vendor-steamlink/` hariç) `server/public/` ile bayt düzeyinde özdeş olmalıdır.
- **Araç**: [sync-public.mjs](../tools/sync-public.mjs) (`--check` doğrulama ve deterministik kopyalama + artık dosya temizliği; herhangi bir SHA-256 uyuşmazlığında çıkış kodu `1` ile başarısız olur).
- **Service Worker**: `web/sw.js` içindeki `SHELL` önbelleği yeni modüller (`dualsense-hid.js`) ve `?v=0.7.0` sürüm etiketiyle uyumlu tutulur; `/api/` ve `/vendor-steamlink/` yolları önbellekten muaf kalır.

---

## 9. Kabul ve Doğrulama İzlenebilirliği (M1–M5)

| Ölçüt | Doğrulama Yöntemi | Kapsam |
|---|---|---|
| M1 Varlık & İzlenebilirlik | `node tools/steamlink-assets/extract.mjs --force --file ..\Steam+Link_1.4.9_APKPure.xapk --out <tmp>` + `ensureVendorAssets()` testi; `node tools/sync-public.mjs --check` | 90 QRC (`shell.qss` 23,283 B), 7 `roles.touchIcons` (`libmain.so` / `bin/steamlink`), Node 22.14.0 & Node 24 uyumu, SHA-256 senkron doğrulaması |
| M2 DualSense Uçtan Uca | `cd pc-bridge && node --test` | Gamepad API (`054C:0CE6`/`0DF2`, 17/18/19 düğme, DS4 ayrımı), WebHID USB/BT girdi-çıktı + CRC32, geri dönüş/tekilleştirme, `pc-bridge` RemoteHID + `0x05`/`0x09`/`0x20` + geri bildirim |
| M3 Ön Yüz 1:1 Parite | Headless Chromium/Edge ekran görüntüleri (`1254×784`, `773×601`, `1920×1200`, `1280×720`) + `node --check` + `node tools/sync-public.mjs` | Tüm 15 Qt bağlamı, QSS belirteçleri, görsel kontrolcü sihirbazı, `CControllerOverlay`, Türkçe Tesla UX |
| M4–M5 E2E & Canlı Yayın | Opaque-box E2E (Tiers 1–5), Hostinger canlı `HTTP 200` + `vendor-steamlink/manifest.json` doğrulaması ve `pc-bridge/bridge.mjs` yeniden başlatma | Uçtan uca regresyon, görsel parite yargıcı, canlı dağıtım |
