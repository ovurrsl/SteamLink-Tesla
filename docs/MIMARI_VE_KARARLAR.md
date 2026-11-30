# Mimari ve kararlar

Durum: **taslak, gerçek bir VPS'te test edilmedi.** Kökteki `README.md`, `setup.sh`, `bench.sh` ve `diag.sh` bu kararların uygulamasıdır; bu belge onları silmez veya değiştirmez.

## Neden bu düzen seçildi

Kullanıcı Windows'a Steam dışında bir şey kurdurmak ve evde ek cihaz (Raspberry Pi vb.) istemiyor. Yayın internet üzerinden çalışacak. Hostinger web hosting bu işi taşıyamıyor (bkz. [`ARASTIRMA.md`](ARASTIRMA.md)).

Bulunan uyan yol: resmi **Steam Link** istemcisini buluttaki bir VPS'te çalıştırıp, onun ekranını resmi olmayan bir protokol taklidi olmadan tarayıcıya aktarmak. Aktarım katmanı **Selkies**, dışarıya bakan HTTPS sonu **Caddy**.

ToS açısından resmi istemci + kişisel kullanım hedeflenmiştir. Steam Link ikili dosyaları yeniden dağıtılmaz; kurulum Flathub'dan yapılır.

## Akış

```
[PC: yalnızca resmi Steam]
        │  Remote Play (UDP, doğrudan veya Valve rölesi)
        ▼
[VPS: resmi Steam Link Flatpak, Xvfb :20 üzerinde]
        │  X11 ekran + PulseAudio
        ▼
[Selkies: CPU x264 + Opus, WebSocket, 127.0.0.1:8080]
        │
[Caddy HTTPS :443] ──► Chrome (şimdilik) / sonra Tesla
        ▲
Chrome Gamepad API ──► Selkies ──► uinput sanal Xbox kolu ──► Steam Link ──► PC
```

Eşleştirme aynı ağı gerektirmez (2019'dan beri internet üzerinden PIN ile çalışır). Evde CGNAT olsa bile Valve aktarma sunucuları sayesinde port açmaya gerek kalmaması beklenir. Steam tarafında "Allow Direct Connection" açık tutulur; röleye yalnız gerekirse düşülür.

## VPS ve yazılım yığını

- **Tam KVM VPS**, x86_64, Ubuntu 24.04. LXC / OpenVZ / Docker değil: `/dev/uinput` ve Flatpak/bubblewrap gerekir. Çekirdek **generic** olmalı (`uinput` modülü). Konteyner VPS'te uinput yoksa oyun kolu çalışmaz.
- GPU şart değil; yazılım GL (**llvmpipe**) kullanılacak. Bunun yeterliliği henüz doğrulanmadı.
- Kullanıcı: `gamer` (öntanımlı). `loginctl enable-linger` ile kullanıcı systemd'i oturumsuz çalışır.
- Ekran: **Xvfb :20**, çözünürlük `RES` (öntanımlı `1280x720`; 1080p için en az 8 ayrılmış vCPU önerilir). Pencere yöneticisi: **Openbox**.
- Steam Link: `flatpak` ile `com.valvesoftware.SteamLink`. Override: Wayland kapalı, X11 zorunlu (`SDL_VIDEODRIVER=x11`, `QT_QPA_PLATFORM=xcb`), `LIBGL_ALWAYS_SOFTWARE=1`, `GALLIUM_DRIVER=llvmpipe`, `LP_NUM_THREADS=2`, `--device=all`, PulseAudio soketi açık. Wayland'ın kapatılma gerekçesi: takılma raporu.
- Ses: PulseAudio. Steam Link Pulse soketine (`/run/user/UID/pulse/native`) bağlanmalı; Selkies aynı sunucudan yakalar.
- Selkies: `127.0.0.1:8080`, HTTPS kapalı (dışarıda Caddy sonlandırır). CPU kodlayıcı: `--encoder=h264enc --use-cpu=true --framerate=60 --video-bitrate=10000 --rate-control-mode=cbr --video-streaming-mode=true --audio-bitrate=128000 --enable-resize=false`. Oyun kolu: `SELKIES_UINPUT_GAMEPAD=true`, `SELKIES_GAMEPAD_ENABLED=true`. Temel kimlik doğrulama kullanıcısı `gamer`.
- Taşıma öntanımlısı **WebSocket** (tek TCP portu, TURN gerekmez). WebRTC denemek için `--mode=webrtc` ve coturn gerekir; şu anki taslakta açılmamıştı.
- Caddy: alan adına Let's Encrypt, `reverse_proxy 127.0.0.1:8080`.
- ufw: yalnızca **22, 80, 443/tcp**. Giden Steam Link UDP'si serbest kalır. Konteyner kullanılmaz.

## Eşleştirme (tek sefer, PC'ye ek uygulama kurmadan)

1. Chrome'da `https://oyun.alanadin.com` — kullanıcı `gamer` + kurulumda verilen şifre. Steam Link ekranı görünür (fare/klavye Selkies'ten).
2. Liste boşsa Steam Link'te **"Other Computer"** — ekranda 4 haneli PIN.
3. Evdeki PC'de: **Steam → Ayarlar → Remote Play → "Pair Steam Link"** → PIN.
4. Steam Link ayarları: **donanım çözme KAPALI**, çözünürlük = `RES`, bant genişliği 10–15 Mbps, varsa HEVC kapalı.
5. "Start Playing" → Big Picture.

PC tarafı (yalnızca Steam ayarları): Remote Play açık. Gelişmiş host: donanım kodlama (NVENC) açık, **HEVC kapalı** (VPS'te yazılım çözme H.264'te daha ucuz), "Allow Direct Connection" açık. Ev yükleme ≥ 15–20 Mbps. PC uykuya geçmesin.

## Kapasite ve ölçümler

Bunlar taslak `README.md` ve kurulum öncesi `bench.sh` için yazılmış tahmin / sentetik ölçümlerdir, gerçek oyun yayını değildir.

- 720p60: yaklaşık 4 ayrılmış vCPU. 1080p60: 4–8 ayrılmış vCPU (`bench.sh` ile doğrulanacak). 8 GB RAM yeter.
- Referans (8 vCPU Xeon, sentetik `testsrc2`): 1080p H.264 çözme ≈ 6 ms CPU/kare (~0,4 çekirdek @60 fps); x264 ultrafast zerolatency 1080p 429 fps (~1,1 çekirdek @60 fps), 720p 817 fps.
- Gerçek oyun görüntüsü 2–3 kat ağır olabilir. Asıl bilinmeyen **llvmpipe çizim maliyeti**.
- `bench.sh`: x264 1080p ultrafast hızı ≥ 1,5x değilse 720p kullanılması önerilir.
- Gecikme tahmini: **80–170 ms** (çift kodlama ek ~20–40 ms). Daha erken sohbet tahmini 80–160 ms idi.

720p H.264/HEVC yazılım çözme için taslak not: ~100 fps çözülüyor; 1080p60 H.264 "olmalı", 4K/120 fps olmaz.

Takılma olursa `flatpak override --user --env=LP_NUM_THREADS=1..4` ile llvmpipe iş parçacığı sayısı denenebilir.

## Depodaki betikler

Kök dizindeki dosyalar (üzerlerine yazılmamalı):

- `setup.sh` — root olarak: `sudo DOMAIN=oyun.alanadin.com PASS='uzun-rastgele-sifre' RES=1280x720 bash setup.sh`
- `bench.sh` — kurulumdan önce CPU ve `/dev/uinput` kontrolü
- `diag.sh` — çalışırken servisler, GL (llvmpipe beklenir), ses, gamepad, CPU, Steam Link log yolları
- `README.md` — eşleştirme, Chrome test planı, riskler, kaynaklar

Bilinen taslak zayıflıkları (`README.md` risk listesi):

- Selkies şifresi systemd birim dosyasında düz metin duruyor; EnvironmentFile'a (veya benzeri daha sıkı bir yönteme) taşınması planlanmıştı.
- `setup.sh` / `bench.sh` / `diag.sh` için Antigravity'nin ek uyarıları [`AGENT_SYNC.md`](../AGENT_SYNC.md) içindedir. İlk gerçek kurulumdan önce o notlar okunup değerlendirilmelidir. Bu belge o dosyanın üzerine yazmaz.

## Güvenlik notları

- Selkies yalnızca 127.0.0.1'de dinler; dışarı yalnız Caddy (443).
- Güçlü şifre kullanılmalıdır.
- ufw ile 22/80/443 dışında gelen bağlantı kapatılır.
