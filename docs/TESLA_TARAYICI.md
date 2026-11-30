# Tesla tarayıcısı kısıtları

Bu notlar 30 Kasım 2026 araştırmasından ve aynı gün şarj uygulaması için yazılan tasarım özetinden derlenmiştir. Steam yayını henüz bir Tesla'da denenmemiştir. Kullanıcı ilk testlerin masaüstü Chrome'da yapılmasını istedi.

## Motor ve donanım

- Güncel araçlarda tarayıcı **Chromium 148** tabanlıdır. Site açılıp yer imine eklenir. Mağaza, kurulum, eklenti, dosya indirme veya PWA kurulumu yoktur.
- **2026.26** güncellemesinden sonra `devicePixelRatio` yaklaşık **1,53** olmuştur.
- Donanım farkı büyüktür: yeni araçlardaki AMD Ryzen (**MCU3**) akıcı çalışır; eski Intel Atom (**MCU2**) ağır 3D ve oyunlarda yavaş kalır. Steam arayüzü ve Selkies sayfası MCU2'de ağır olabilir.

## Tasarım ölçüleri (CSS piksel)

Şarj uygulaması da bu üç ölçüde doğrulanmak üzere tasarlandı:

- Model 3/Y ana ekran: yaklaşık **1254×784** (pencere içinde yaklaşık 1256×706).
- Bölünmüş ekran: yaklaşık **773×601**.
- Bazı eski araçlar: dpr 1,0 iken **1920×1200**.

Yerleşim esnek / duyarlı olmalıdır; sabit piksel yerleşiminden kaçınılmalıdır.

## Girdi

- Ana girdi dokunmatik ekrandır. Büyük basılacak alanlar, mümkün olduğunca az yazı.
- Hover'a bağlı arayüz kullanılmamalıdır. `pointer:fine` / `hover:hover` dokunmatik ekranda da rapor edilebilir; dokunmayı bu medya sorgularına bağlama.
- **Bluetooth oyun kolları** (özellikle PS5) **Gamepad API** ile çalışır. Gamepad API HTTPS ister.

## Medya, ağ, API

- **Video yalnızca park halinde oynar.** Sürüşte görüntü durur, ses devam edebilir. Oyun yayını bu yüzden park halinde kullanılmalıdır.
- Çalıştığı söylenen API'ler: WebGL, Web Audio, WebSocket, WebAssembly, konum, localStorage.
- Ses için çoğu zaman **ilk dokunuş** gerekir; otomatik oynatma sıkça engellenir.
- Kamera ve mikrofon: yalnızca park halinde ve yalnızca Ryzen'li (MCU3) araçlarda. Bu şartlarda Google Meet ve Teams kullanılabilmiştir — MCU3'te WebRTC'nin çalıştığına dair dayanak budur.
- Sayfa **gerçek bir alan adında HTTPS** ile sunulmalıdır. Yerel IP / `192.168.x.x` erişimi hakkındaki bilgiler çelişkilidir; kendi aracında denenmesi gerekir. Taslak mimari buna güvenmez, her durumda alan adı + HTTPS kullanır.
- Araç verisi (hız, şarj, klima) tarayıcıdan okunamaz. Bunun için ücretli Tesla Fleet API ve ayrı bir sunucu gerekir; bu projenin kapsamı dışındadır.

## Henüz kesin olmayanlar

WebGPU, bildirimler ve yerel ağ erişimi hakkındaki bilgiler çelişkilidir. Kullanıcı kendi aracındaki sürümü park halindeyken `how.box/tesla-browser` sayfasından görebilir.
