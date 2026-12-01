# Eksik kontrol listesi

Durum: **düzeltildi** (kodda), **sahip yapacak** (sizin PC/yönlendirici/araç), **risk** (bilinen sınır).

## Ses

| Madde | Durum | Not |
|---|---|---|
| Tesla otomatik ses | Düzeltildi | İlk dokunuşta “Sesi aç”. `<video>` sessiz, ses ayrı. |
| Sürüşte görüntü, parkta ses | Sahip yapacak | Tarayıcı sürüşü söylemez. Tesla görüntüyü kendisi keser; sayfa sesi durdurmaz. Park halinde oynayın. |
| Mikrofon | Düzeltildi | `getUserMedia` yok. |

## Görüntü

| Madde | Durum | Not |
|---|---|---|
| HDR / 10-bit | Risk | Yalnız H.264 8-bit. Steam’de HEVC, AV1, HDR kapalı olsun. |
| Yüksek tazeleme | Risk | İstek 60 fps civarı. 120 Hz sözü verilmez. |
| Çoklu monitör | Sahip yapacak | Akış, Steam Remote Play’in seçtiği ekrandır. Köprüde monitör numarası yok. |
| UAC / kilit ekranı | Risk | Güvenli masaüstünü Remote Play çoğunlukla göstermez. Oyunu kilitsiz oturumda açın. |
| Uyku / ekran kapalı | Sahip yapacak | Yayın sırasında uyku, akışı keser. Windows güç planında uyku “hiçbir zaman”; ekran kapanması NVENC’i durdurabilir. |
| GPU oturum sınırı | Risk | RTX 5070 NVENC oyunla birlikte genelde yeter. İkinci kayıt yazılımı oturumu doldurursa Steam “meşgul” der. |

## Steam

| Madde | Durum | Not |
|---|---|---|
| İstemci güncellemesi protokolü bozarsa | Risk | Sürüm bayrağı yok. `result=1` yetkisiz, `4` meşgul konsola yazılır. Köprüyü `git pull` ile güncelleyin; protokol kırılırsa eşleştirmeyi silip yeniden PIN gerekir. |
| Big Picture ve masaüstü | Düzeltildi | Oyun seçilmezse masaüstü. Big Picture’ı Steam açar. |
| Steam Input | Risk | Sanal kol Xbox 360 XInput veya DualSense/DS4 HID olarak duyurulur. Çakışan Steam Input şablonu tuşları kaydırabilir. |

## Ağ

| Madde | Durum | Not |
|---|---|---|
| IPv6 adayı | Düzeltildi | Küresel IPv6 varsa TURN adresine eklenir. |
| MTU | Düzeltildi | RTP MTU 1200; parçalanmayı azaltır. |
| DSCP | Risk | İşaretlenmiyor. |
| UPnP olmazsa | Sahip yapacak | `docs/AG_GECISI.md`. Konsoldaki UDP ve TCP portunu yönlendirin. |
| Çift CGNAT | Risk | Genel IPv4 yoksa yönlendirme yetmez. IPv6 deneyin. |
| Mobil veri | Risk | 12 Mbps yaklaşık 5,4 GB/saat, 20 Mbps yaklaşık 9 GB/saat. LTE kotanızı buna göre tutun. |

## Tesla

| Madde | Durum | Not |
|---|---|---|
| Yalnızca park | Sahip yapacak | Sürüşte video durur. |
| Tam ekran API | Risk | `requestFullscreen` her araçta yok. Bilinen yol: YouTube yönlendirmesi `https://www.youtube.com/redirect?q=https://ALAN`. |
| Tiyatro / video kısıtı | Risk | Bazı sürümler gömülü videoyu kısıtlar. Park + yer imi ile doğrulayın. |
| Bluetooth kol | Sahip yapacak | Kolu aracın Bluetooth listesine bir kez ekleyin. DS4, DualSense, Xbox desteklenir. |
| MCU2 ve MCU3 | Risk | MCU3 akıcıdır. MCU2’de bulanıklık kapatıldı; 1080p60 hâlâ ağır olabilir, bit hızını düşürün. |

## Web

| Madde | Durum | Not |
|---|---|---|
| HTTPS | Sahip yapacak | Hostinger sertifikası alan adında yeşil olmalı. Ham IP Tesla’da açılmayabilir. |
| Önbellek | Düzeltildi | `?v=0.6.0` ve `Cache-Control: no-cache`. Hostinger CDN’i bu alt alan adında kapatın. |
| Service worker | Düzeltildi | Ağ önce, eski kabuk silinir. Takılırsa site verisini temizleyin. |
| CSP | Düzeltildi | `script-src 'self'`. COOP/COEP yok; SharedArrayBuffer gerekmiyor, COEP videoyu bozabilir. |

## Dayanıklılık

| Madde | Durum | Not |
|---|---|---|
| Köprü çökünce | Düzeltildi | `BASLAT.bat` 3 saniye sonra yeniden çalıştırır. |
| Günlük | Düzeltildi | `pc-bridge/logs/bridge.log`, 512 KB sonra `.1` dosyasına döner. |
| Otomatik açılış | Sahip yapacak | Bir kez `OTOSTART-KUR.bat`. |
| Uzaktan uyandırma | Risk | Uyuyan PC sihirli paketi kendi gönderemez. Hostinger UDP gönderemez. Ayrıntı `docs/AG_GECISI.md` içinde değil; aşağıdaki uyandırma notu. |

## Uyandırma

| Madde | Durum | Not |
|---|---|---|
| BIOS / NIC WoL | Sahip yapacak | BIOS’ta Wake-on-LAN, Windows bağdaştırıcıda “Magic Packet”, hızlı başlatma kapalı. |
| İnternetten uyandırma | Risk | Uyuyan makinede köprü çalışmaz. Sihirli paketi eve sokacak sürekli açık bir uç yok. Yönlendiricinin kendi WoL sayfası varsa onu kullanın. `wol.mjs` yalnızca paket biçimini üretir. |

## Sahip deneme listesi

1. PC’de Steam açık, Remote Play açık, HEVC kapalı, donanım kodlama açık. `BASLAT.bat`.
2. Konsoldaki kullanıcı koduyla ev Wi-Fi Chrome: PIN bir kez, sonra görüntü ve ses.
3. Aynı hesapla ikinci tarayıcı “Oynamaya Başla” desin. Birincide “Yayın başka bir cihaza taşındı” yazsın, kol oradan oyunu oynatmasın.
4. Telefonu LTE’ye alıp aynı adresi açın. HUD’da TURN veya IPv6 görünsün. Görüntü yoksa konsoldaki portları yönlendirin.
5. Tesla park halinde, kol Bluetooth’ta. 1254×784 yer imi. İsterseniz YouTube yönlendirmesiyle tam ekran.
6. Ayarlar → Ağ. Kopunca 15 saniye içinde kendiliğinden toparlanmayı izleyin.
7. Oyun listesinden bir oyun seçip yayını başlatın; masaüstü düğmesi oyunsuz akıştır.
