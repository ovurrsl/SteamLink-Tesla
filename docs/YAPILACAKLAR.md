# Yapılacaklar

30 Kasım 2026 (Europe/Istanbul) itibarıyla durulan yer ve sıradaki adımlar.

## Şu anki durum

- Taslak tarif ve betikler (`README.md`, `setup.sh`, `bench.sh`, `diag.sh`) bu deponun `main` dalındadır. İçlerinde gerçek şifre yoktur.
- Betikler **gerçek bir KVM VPS'te çalıştırılmadı.** llvmpipe üzerinde Steam Link ve veri merkezi IP'sinden PIN eşleştirme henüz doğrulanmadı.
- Kullanıcının elinde Hostinger web hosting vardır, VPS yoktur. Tesla'da henüz test yapılamaz; ilk hedef masaüstü Chrome.
- Antigravity 30 Kasım 2026'da [`AGENT_SYNC.md`](../AGENT_SYNC.md) ekledi. Mevcut betiklerin ve `README.md`'nin üzerine yazılmamalıdır.

## Kullanıcıdan beklenenler (kurulum bunun ardından yapılır)

1. Tam bir **KVM** VPS kiralamak (OpenVZ / LXC değil), tercihen **Ubuntu 24.04 x86_64**. 720p için yaklaşık 4 ayrılmış vCPU, 1080p için 4–8, 8 GB RAM.
2. İlk deneme için öneri: **Hetzner CCX23 veya CCX33**, saatlik ödeme, bir günlük maliyet yaklaşık €2–5 (saati yaklaşık €0,23). Kalıcı seçenekler: Hostinger KVM 4 (kampanya fiyatı sohbette aylık 552,99 ₺ / 24 ay peşin, 14 Aralık'a kadardı) veya İstanbul VDS (aylık yaklaşık ₺400–1.200 + KDV).
3. VPS'in **IP adresini ve SSH erişimini** paylaşmak.
4. Hostinger DNS'te `oyun` (veya seçilen) alt alanının **A kaydını** bu IP'ye yönlendirmek. Gamepad API ve Tesla tarayıcısı için gerçek alan adı + HTTPS gerekir.

Bunlar geldiğinde sıradaki iş: sunucuda `bench.sh`, ardından `setup.sh`, sonra Chrome'da eşleştirme ve test.

## İlk gerçek kurulumdan önce

- `AGENT_SYNC.md` içindeki betik uyarılarını oku; haklı olanları kurulumdan önce düzelt. Özellikle kullanıcı systemd'ini başlatma, PulseAudio, şifrenin birim dosyasında düz metin durması ve `bench.sh`'deki `-y` eksikliği not edilmişti. Bu maddeler bu turda uygulanmadı.
- Fiyatları kiralama anında yeniden kontrol et; belgelerdeki rakamlar 30 Kasım 2026 sohbetine aittir.

## Chrome test planı (`README.md`'den)

1. **Görüntü / gecikme:** Selkies yan menüde FPS ve bitrate; Steam Link performans katmanı — "Relay" mi "Direct" mi, ping, çözme süresi.
2. **Ses:** Big Picture menü sesleri, tarayıcıda ilk tıklamadan sonra (otomatik oynatma kuralı).
3. **Gamepad:** Kolu Chrome'un çalıştığı bilgisayara bağla, bir tuşa bas. Selkies kolu görmeli; VPS'te `diag.sh` "X-Box" benzeri bir cihaz göstermeli; Big Picture kolla gezilebilmeli. Olmazsa `evtest` ile `/dev/input/event*` ve Steam Link logları.
4. **Yük:** `diag.sh` — toplam CPU %80'in altında olmalı. Değilse 720p / 30 fps / bitrate düşür.
5. **Süre:** 30 dakika oyna; kopma, ses kayması, takılma not et.

Doğrulanacak iki risk: Steam Link'in llvmpipe ile çizimi ve veri merkezi IP'sinden eşleştirme.

## Daha sonra (Chrome başarılı olursa)

- Tesla'da, **yalnızca park halinde** dene (video sürüşte durur).
- Tesla'nın interneti: Premium Connectivity mi, telefon hotspot'u mu (sohbette sorulmuş, yanıt bekleniyor).
- Gerekirse Selkies `--mode=webrtc` + coturn (şu anki taslak WebSocket kullanır).
- CPU veya gecikme yetmezse yeni bir karar gerekir. Bu belgeler henüz "GPU'lu VPS" veya protokol düzeyi passthrough için bir tercih kaydetmez; Antigravity bu konuyu `AGENT_SYNC.md` içinde sormuştur.

## Yapılmayacaklar

- Windows PC'ye Steam dışında yazılım kurmak (Sunshine, Moonlight, Parsec, Gigaplay vb.).
- Evde Raspberry Pi veya başka bir ara cihaz kullanmak.
- Hostinger web hosting üzerinde Steam Link / Selkies çalıştırmayı zorlamak.
- Steam protokolünü taklit eden istemci yazmak veya Steam Link APK'sını tersine mühendislikle incelemek.
- `README.md`, `setup.sh`, `bench.sh`, `diag.sh` veya `AGENT_SYNC.md` dosyalarının üzerine körlemesine yazmak.
