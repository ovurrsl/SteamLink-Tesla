# Steam Link özellik envanteri

Valve’ın Linux, Raspberry Pi ve Android istemcilerindeki davranış, bu depodaki önceki tersine mühendislik notları ve kamuya açık istemci akışından çıkarıldı. Telifli ikili dosya, yazı tipi, doku veya dize tablosu depoya konmadı. Arayüz, projedeki lacivert düzenin Tesla ölçülerine ölçeklenmiş hali; resmi istemcinin piksel kopyası değildir.

| Özellik | Durum | Gerekçe |
|---|---|---|
| Bilgisayar listesi, yenile, seç | Yapıldı | Köprü nabzı `/api/hosts`. |
| 4 haneli PIN eşleştirme | Yapıldı | PIN Steam penceresinde, tarayıcıda girilir. |
| Yayın / durdur | Yapıldı | Tek aktif yayın; yeni cihaz eskisini devralır. |
| Başka cihaza taşındı iletisi | Yapıldı | Eski ekran durur, girdi kesilir. |
| Çözünürlük ve bit hızı | Yapıldı | Görünür alan (1254×784, 772×600, 1920×1200) oturum açılışında ve boy değişince. |
| Hızlı / dengeli / güzel bit hızı | Yapıldı | Mevcut kaydırıcı. HEVC/AV1 kapalı, yalnız H.264. |
| Ağ testi ve ICE çifti | Yapıldı | Ayarlar → Ağ ve yayın şeridi. |
| Ses aç/kapat, ilk dokunuş | Yapıldı | Ayrı `<audio>`. Mikrofon istenmez. |
| Gamepad: Xbox, DualShock 4, DualSense | Yapıldı | `standard` ve Tesla ham dizini. Çift titreşim. |
| Yüz düğmesi yazısı (A/B veya ✕/○) | Yapıldı | Unicode işaret, Valve çizimi değil. |
| Dokunmatik sanal kol | Yapıldı | Fiziksel kol yokken. |
| Ayar sekmeleri, gamepad ile gezinme | Yapıldı | LB/RB ve çapraz. |
| Kurulu oyun listesi ve masaüstü | Yapıldı | `appmanifest` okunur, `gameId` ile açılır. Kapak resmi yok. |
| Cihaz onayı (bir kez PIN) | Yapıldı | PIN PC konsolunda ve `127.0.0.1:47989`. |
| PWA / tam ekran manifest | Yapıldı | Telefonda ana ekran. Tesla mağaza kurmaz; yer imi + tam ekran hilesi dokümante. |
| Klavye ve fare | Yapılmadı | İstek: Tesla kullanamıyor, yol silindi. |
| Big Picture zorunlu kabuk | Kısmen | `gameId` yoksa masaüstü akışı. Big Picture’ı Steam’in kendi ayarı açar. |
| Steam Input şablon düzenleyici | Yapılmadı | Resmi istemcinin iç düzenleyicisi. Steam masaüstünde kalır. |
| Çoklu monitör seçici | Yapılmadı | Protokol alanı yok. Steam → Remote Play → hangi ekran. |
| HDR / 10-bit | Yapılmadı | Tarayıcı H.264 8-bit. Ana makinede HDR ve HEVC kapalı olmalı. |
| 120 Hz | Kısmen | İstek 60’a kadar ayarlı; yüksek Hz Steam ayarı + H.264 sınırı. |
| 5.1 ses | Yapılmadı | Opus stereo. |
| Bant genişliği önceliği / DSCP | Yapılmadı | Windows QoS politikası, köprü işaretlemiyor. |
| Denetleyici yapılandırma içe aktarma | Yapılmadı | Steam Input PC’de. |
| Yayın içi klavye üst katmanı | Yapılmadı | Klavye yok. |
| Birden fazla eşzamanlı yayın | Yapılmadı | Bilerek tek yayın. |
| Valve bulut eşleştirme / SDR | Yapılmadı | Köprü `127.0.0.1` Steam’e konuşur; internet bacağı WebRTC. |

Resmi istemcideki diğer maddeler (uyku, çoklu PC, ağ testi, çözünürlük) yukarıdaki satırlara dağıtıldı. Atlananlar ya Tesla’da giriş aygıtı olmadığı için ya da Steam’in PC ayarında kaldığı için.
