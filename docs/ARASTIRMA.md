# Araştırmalar

Bu belge, 30 Kasım 2026 (Europe/Istanbul) itibarıyla Cursor'daki Tesla botunun Steam Link → tarayıcı projesinde yaptığı araştırmanın özetidir. Amaç, depoda çalışan başka bir ajanın (örneğin Google Antigravity) aynı noktadan devam edebilmesidir.

Kaynaklar: kullanıcıyla yapılan sohbet, `/workspace/steam-gateway` taslağı ve bu depodaki `README.md`, `setup.sh`, `bench.sh`, `diag.sh`. Burada yazılanlar o kaynaklarda bulunan bilgilerle sınırlıdır; kestirimler açıkça işaretlenmiştir. Kurulum betikleri henüz gerçek bir VPS'te denenmemiştir.

Antigravity'nin 30 Kasım 2026 tarihli incelemesi kökteki [`AGENT_SYNC.md`](../AGENT_SYNC.md) dosyasındadır. O dosya bu belgenin yerine geçmez; çakışma olursa önce `git pull` yapılmalı ve mevcut dosyaların üzerine yazılmamalıdır.

## Kullanıcının şartları

Kullanıcı Resul Övür. İstek: evdeki Steam oyunlarını internet üzerinden, Steam Link gibi, bir web tarayıcısından oynamak.

Kesin kısıtlar:

- Windows PC'ye **Steam istemcisinden başka uygulama kurulmayacak**. Moonlight, Sunshine ve benzeri yayın yazılımları istenmiyor.
- Evde **ek cihaz da istenmiyor** (Raspberry Pi önerisi açıkça reddedildi).
- Bağlantı **internet üzerinden** çalışacak (aynı yerel ağ şart değil). Kullanıcı, Steam Link'in farklı ağlarda da çalıştığını biliyor; bu doğru, çünkü Valve röle sunucuları kullanıyor.
- İlk aşamada **Tesla arabasında test yapılamıyor**; şu anlık **masaüstü Chrome**'da çalışacak şekilde olmalı.
- Kullanıcının Hostinger'da **web hosting paketi** var, VPS yok. Alan adını kendisi ayarlayacak.
- PC: Windows 11, RTX 5070, Core Ultra 9 285K (kullanıcının yazımı: "ultra 285k"), 48 GB DDR5-9200.
- Ev interneti: 1 Gbps indirme, 100 Mbps yükleme.

## Tesla tarayıcısı

Ayrıntılar [`TESLA_TARAYICI.md`](TESLA_TARAYICI.md) dosyasındadır. Yayın açısından kritik olanlar:

- Güncel araçlarda Chromium 148 tabanlı bir tarayıcı. Mağaza, eklenti, dosya indirme veya PWA kurulumu yok; site açılıp yer imine eklenir.
- **Video yalnızca park halinde oynar.** Sürüşte görüntü durur, ses devam edebilir. Bu yüzden oyun yayını da yalnızca park halinde kullanılabilir.
- Sayfa **gerçek bir alan adında HTTPS** ile sunulmalıdır. Gamepad API HTTPS ister.
- Bluetooth oyun kolları (özellikle PS5) Gamepad API ile çalışır.
- Tasarım ölçüleri (CSS piksel): yaklaşık 1254×784, bölünmüş ekranda 773×601, bazı eski araçlarda 1920×1200.

## Araştırma sırası ve elenen yollar

Aşağıdaki seçenekler kullanıcının şartlarına göre değerlendirildi ve elendi ya da alternatif olarak not edildi.

### 1. GeForce NOW (GAME+) — alternatif, seçilen mimari değil

PC'de hiçbir uygulama (Steam dahil) çalıştırmadan oynamanın bulunan tek yolu, Türkiye'de **GAME+** üzerinden sunulan **GeForce NOW**. Steam hesabı bağlanır; desteklenen oyunlar bulut sunucularda çalışır. Steam'in kendi tarayıcı istemcisi yoktur.

GAME+ notları (Kasım 2026 fiyatları, sohbette iletildiği haliyle):

- Destek listesinde 2000'den fazla oyun vardır, ancak bu tüm Steam kütüphanesi değildir.
- **Performance** paketi yeterli görülmüştür: 1440p/60, aylık 100 saat sınırı. Aylığı **599 TL**, yıllık alınırsa aylık **549 TL**'ye gelir.
- Kullanım: arabayı park et, tarayıcıdan `play.geforcenow.com` aç, Steam'i bağla, PS5 kolunu arabaya Bluetooth ile bağla.
- Tesla resmi destek listesinde yoktur. Bazı araçlarda çalıştığına dair raporlar, bazılarında "tarayıcı desteklenmiyor" uyarısı vardır. Ödemeden önce denenebilirse denenmelidir.
- Görüntü yine yalnızca park halinde akar.
- GAME+ Türkiye sunucularına 80 ms'den az gecikme ister; 40 ms altı önerilir (GAME+ sistem gereksinimleri sayfası).

Bu yol kullanıcının "kendi RTX 5070'inden, PC'de yalnızca Steam ile" isteğini karşılamaz. Kullanıcı araştırmanın kendi PC'si üzerinden devam etmesini istedi.

### 2. Sunshine, Moonlight ve benzeri yayın yazılımları — elendi

Kendi PC'sinden oynamak için araştırmanın erken aşamasında Sunshine + Tesla'ya uyarlanmış bir Moonlight web istemcisi (ör. alan adı, HTTPS, port yönlendirme; CGNAT'ta ek çözüm) gündeme geldi. Kullanıcı bunu açıkça reddetti: Windows'a Steam dışında uygulama (Moonlight vb.) kurulmayacak. Bu sınıfa giren Sunshine, Moonlight ve benzeri araçlar (Parsec, Gigaplay dahil) PC'ye ek yazılım kurduğu için elendi.

### 3. Gayriresmi Steam protokol istemcileri — elendi (sözleşme riski)

Steam Remote Play, tarayıcıların konuşmadığı, kendine özgü şifreli bir UDP protokolü kullanır. Valve'in resmi bir web istemcisi yoktur.

Protokolü taklit eden gayriresmi istemciler (araştırmada bakılan örnekler arasında **ihslib** ve **NSteamLink** vardı) Steam kullanıcı sözleşmesine aykırı kabul edildi ve hesap kapatılmasına kadar gidebilecek risk nedeniyle önerilmedi.

### 4. Steam Link APK'sının tersine mühendisliği — reddedildi

Kullanıcı bir Steam Link APK'sı verdi ve tersine mühendislik ile incelenmesini istedi. Bu yapılmadı. Gerekçe: Valve lisansı uygulamanın decompile edilmesini yasaklar, Steam sözleşmesi protokolün taklit edilmesini yasaklar; sonuç hesap kapatılmasına kadar gidebilir.

Herkese açık kaynaklardan (ör. SSTIC 2023 protokol belgelemesi ve Valve protobuf tanımları) bağlantının nasıl kurulduğu özetlenebilir, ama APK açılmayacaktır. Seçilen yol resmi Steam Link istemcisini kullanır.

### 5. Evde Raspberry Pi (veya benzeri ek cihaz) — reddedildi

PC'de yalnızca Steam varken tarayıcının doğrudan bağlanamaması üzerine, evde sürekli açık duran bir Raspberry Pi 4/5 üzerine resmi Steam Link kurulup görüntünün oradan HTTPS/WebRTC ile tarayıcıya aktarılması önerildi. Kullanıcı ek cihaz da istemediğini söyleyerek bu yolu reddetti.

### 6. Hostinger web hosting paketi üzerinde ağ geçidi — mümkün değil

Kullanıcının mevcut Hostinger paketi web hosting'dir (VPS değil). Araştırma sonucu nettir: yayının ağır kısmı bu pakette çalışmaz.

- Root yoktur.
- UDP ve özel port açılamaz.
- Dışarıdan WebSocket bağlantısı kabul edilmez.
- Süreçler 120 saniyede kesilir.

Steam Link, sanal ekran ve görüntü aktarımı bu şartlarda kurulamaz. Web hosting paketinde durabilecek şeyler: alan adı, DNS ve şifreli bir "Oyna" giriş sayfası. Ağır iş ayrı bir KVM VPS'te yapılmalıdır.

### 7. Oracle ücretsiz ARM sunucu — elendi

Steam Link'in ARM sürümü yalnızca Raspberry Pi'de çalışır. Oracle'ın ücretsiz ARM sunucusu bu yüzden işe yaramaz. Flatpak paket de yalnızca x86_64'tür (`setup.sh` bunu kontrol eder).

### 8. Steam Broadcasting, Remote Play Together, Windows Uzak Masaüstü — elendi

Steam'in kendi yayın özelliği, Remote Play Together ve Windows Uzak Masaüstü (RDP) elendi: bu yollar ya kumanda desteği vermiyor ya da kullanıcının şartlarından birini bozuyor.

## Seçilen yol (kısa)

Kullanıcının iki temel şartına uyan bulunan yol:

Evdeki PC'de yalnızca resmi Steam çalışır. Bulutta kiralık bir **x86_64 KVM VPS** üzerinde **resmi Steam Link (Flathub Flatpak)** çalışır. Steam Link, internet üzerinden (gerekirse Valve röle sunucuları ile, CGNAT'ta port açmaya gerek kalmadan) PC'ye bağlanır. Eşleştirme tek seferlik 4 haneli PIN ile yapılır. VPS'teki sanal ekran, ses ve tarayıcıdaki oyun kolu **Selkies** ile HTTPS üzerinden Chrome'a (sonra Tesla'ya) aktarılır.

Ayrıntılı mimari: [`MIMARI_VE_KARARLAR.md`](MIMARI_VE_KARARLAR.md). Yapılacaklar: [`YAPILACAKLAR.md`](YAPILACAKLAR.md).

## Maliyet seçenekleri (sohbette iletilen rakamlar)

Rakamlar 30 Kasım 2026 görüşmesinde kullanılan tahminlerdir; anlık fiyat listesi yeniden kontrol edilmelidir.

- **Hetzner denemesi (önerilen ilk adım):** Saatlik ücretli sunucu, saati yaklaşık **€0,23**. Bir günlük deneme yaklaşık **€2–5**. Model olarak **CCX23 veya CCX33** önerildi, maliyeti "birkaç euro".
- **Hostinger KVM 4:** Kampanyada aylık **552,99 ₺**, ancak **24 ay peşin** ödeniyor ve kampanya **14 Aralık'a kadar** geçerliydi. 30 gün iade garantisi var; aynı Hostinger hesabından yönetilebilir. "KVM 4 ya da üstü" denmiş, 6–8 çekirdek ideal görülmüştür.
- **İstanbul VDS:** 8 çekirdekli bir sunucu aylık yaklaşık **₺400–1.200 artı KDV**. Gecikmesinin daha düşük olması beklenir.

## Gecikme tahmini

Sohbette ilk tahmin **yaklaşık 80–160 ms** idi (kumandayla tek oyunculu oyunlarda rahat, rekabetçi FPS'te zorlar). Taslak `README.md` içinde toplam gecikme **80–170 ms** olarak güncellendi; çift kodlamanın eklediği süre yaklaşık **20–40 ms** ve bir miktar kalite kaybı da not edildi. Bunlar ölçüm değil, tahmindir. Gerçek değer ancak VPS denemesinde görülecektir.

Araçta veri kullanımı tahmini: saatte **5–9 GB**. Ev yükleme hızı en az **15–20 Mbps** isteniyor; kullanıcının 100 Mbps yüklemesi bu eşiğin üzerindedir. PC açık ve Steam çalışıyor olmalıdır; uyku moduna geçmemelidir.

## Henüz doğrulanmamış riskler

Bu düzeni uçtan uca çalıştıran yayımlanmış bir örnek bulunamadı. İki asıl belirsizlik ancak gerçek denemede görülebilir:

1. **Steam Link + llvmpipe (GPU'suz yazılım GL):** Doğrudan bir rapor bulunamadı. Flatpak, Mesa llvmpipe getirir; Qt/SDL arayüzünün çalışması beklenir ama her kareyi CPU ile çizmek 1–2 çekirdek yiyebilir.
2. **Veri merkezi IP'sinden eşleştirme:** 2020'de EC2 üzerinde *host* olarak Steam yayınının başlamadığı raporları vardır. Bu projedeki yön tersidir (VPS istemcidir). Kesin değildir. Forum raporlarına göre Steam Link uygulaması röleyi masaüstü Steam istemcisinden daha iyi kullanır.

Kurallar açısından risk, resmi istemci kullanıldığı için düşük görülmüştür. Steam Link ikili dosyaları yeniden dağıtılmamalı, yalnızca Flathub'dan kurulmalıdır.

## GitHub'da işe yarayan parçalar

Hazır, resmi Steam Link'i bir sunucu imajında çalıştıran bir proje bulunamadı; bu kısım bu depoda kurulacaktır. İşe yarayan parçalar:

- **Selkies** — sanal ekranı, sesi ve oyun kolunu tarayıcıya aktarır. Seçilen aktarım katmanı budur.
- Gerekirse **coturn** (Selkies'i WebRTC kipinde denemek için) ve oyun kolu tarafında **inputtino**.

`README.md` kaynak listesi:

- Steam Link Flatpak: https://github.com/flathub/com.valvesoftware.SteamLink
- İnternet üzerinden PIN eşleştirme: https://steamcommunity.com/app/353380/discussions/0/1642041886390036557/
- Röle / CGNAT: https://steamcommunity.com/app/353380/discussions/0/3806158166968486431/
- Steam Link ile Steam istemcisi röle farkı: https://steamcommunity.com/groups/homestream/discussions/0/3111403360734801210/
- Veri merkezi riski (EC2): https://www.reddit.com/r/cloudygamer/comments/flbvqw/steam_remote_play_on_aws/
- Wayland takılması (Flatseal'da Wayland kapatılır): https://steamcommunity.com/app/353380/discussions/10/762932162500636936/
- Selkies native kurulum: https://docs.selkies.io/latest/native/
- Selkies ayarlar: https://docs.selkies.io/latest/settings/
- Selkies gamepad / uinput: https://docs.selkies.io/latest/components/input-interposer/
- Yazılım çözme ölçümü: https://github.com/nicolas-riera/Quest1-SteamOS/blob/main/docs/streaming.md
