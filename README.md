# Steam Link → Selkies bulut ağ geçidi (TASLAK, test edilmedi)

Amaç: Evdeki Windows PC'de **yalnızca resmi Steam** çalışır. Buluttaki bir VPS'te **resmi Steam Link (Flatpak)**
PC'ye internetten (Valve relay) bağlanır; ekranı + sesi **Selkies** ile tarayıcıya (önce masaüstü Chrome, sonra Tesla) aktarılır,
tarayıcıdaki gamepad VPS'te sanal Xbox kolu olur ve Steam Link onu PC'ye iletir.

```
[PC: Steam] ──Remote Play (UDP, Valve relay/direct)──> [VPS: Steam Link (Flatpak) on Xvfb :20]
                                                         │ X11 ekran + PulseAudio
                                                         ▼
                                       [Selkies: x264 + Opus, WebSocket] ─ Caddy HTTPS ─> Chrome / Tesla
            gamepad <── uinput sanal Xbox kolu <── Selkies <── Chrome Gamepad API
```

## Dosyalar
- `bench.sh` – Sunucuyu almadan/kurmadan önce CPU yeterli mi ölçer (H.264 çözme + x264 kodlama, uinput kontrolü).
- `setup.sh` – Ubuntu 24.04 KVM üzerinde her şeyi kurar (root): paketler, uinput, `gamer` kullanıcısı, Selkies .deb,
  Steam Link Flatpak + override, kullanıcı systemd servisleri, Caddy HTTPS, ufw.
- `diag.sh` – Çalışırken teşhis (GL, ses, gamepad cihazı, CPU).

## Gereksinimler
- **Tam KVM VPS** (LXC/OpenVZ/Docker değil; `/dev/uinput` ve Flatpak/bubblewrap gerek). Ubuntu **generic** çekirdek (uinput modülü).
- x86_64 (Steam Link Flatpak yalnızca x86_64; ARM yok).
- 720p60: ~4 ayrılmış vCPU; 1080p60: 4–8 ayrılmış vCPU (tahmin, `bench.sh` ile doğrula). RAM 8 GB yeter.
  Referans ölçüm (8 vCPU Xeon, sentetik testsrc2): 1080p H.264 çözme ≈ 6 ms CPU/kare (~0,4 çekirdek @60fps),
  x264 ultrafast zerolatency 1080p 429 fps (~1,1 çekirdek @60fps), 720p 817 fps. Gerçek oyun görüntüsü 2–3 kat ağır olabilir;
  asıl bilinmeyen llvmpipe çizim maliyeti.
- Bir alan adı/alt alan (ör. Hostinger DNS'te `oyun` A kaydı → VPS IP). Gamepad API HTTPS ister.
- PC: Steam açık, Ayarlar → Remote Play → **Remote Play'i etkinleştir**. Gelişmiş host: donanım kodlama (NVENC) açık,
  **HEVC kapalı** (VPS'te yazılım çözme H.264'te daha ucuz), "Allow Direct Connection" açık (relay'e yalnız gerekirse düşsün).
  Ev upload ≥ 15–20 Mbps. PC uykuya geçmesin.

## Kurulum
```bash
# 1) Ölç
bash bench.sh            # x264 1080p ultrafast speed >= 1.5x değilse 720p kullan
# 2) Kur
sudo DOMAIN=oyun.alanadin.com PASS='uzun-rastgele-sifre' RES=1280x720 bash setup.sh
```

## Eşleştirme (tek sefer, PC'ye uygulama kurmadan)
1. Chrome'da `https://oyun.alanadin.com` → kullanıcı `gamer` + şifre. Steam Link ekranı görünür (fare/klavye Selkies'ten).
2. Steam Link'te bilgisayar listede yoksa **"Other Computer"** → ekranda **4 haneli PIN**.
3. Evdeki PC'de: **Steam → Ayarlar → Remote Play → "Pair Steam Link"** → PIN'i gir. (Aynı ağ gerekmez; 2019'dan beri internet üzerinden çalışır.)
4. Steam Link → Ayarlar: **Hardware decoding KAPALI**, çözünürlük = `RES`, bant genişliği 10–15 Mbps, (varsa) HEVC kapalı.
5. "Start Playing" → Big Picture gelir.

## Chrome test planı
1. **Görüntü/gecikme:** Selkies yan menüde FPS/bitrate; Steam Link performans overlay'i (Steam Link ayarlarından) → "Relay" mi "Direct" mi, ping, decode süresi.
2. **Ses:** Big Picture menü sesleri duyulmalı (ilk tıklamadan sonra; tarayıcı autoplay kuralı).
3. **Gamepad:** Kolu PC'ye (Chrome çalışan) bağla, bir tuşa bas → Selkies gamepad'i görür → VPS'te `diag.sh` "X-Box" cihazı göstermeli →
   Big Picture kolla gezilebilmeli. Olmazsa: `evtest` ile `/dev/input/event*` olayları geliyor mu; Steam Link loglarına bak.
4. **Yük:** `diag.sh` → toplam CPU < %80 olmalı. Değilse 720p / 30fps / bitrate düşür.
5. **Süre testi:** 30 dk oyna; kopma, ses kayması, takılma not et.

## Ayar ipuçları
- Selkies: `--encoder=h264enc --use-cpu=true --framerate=60 --video-bitrate=10000 --rate-control-mode=cbr --video-streaming-mode=true`.
  Varsayılan taşıma WebSocket (tek TCP portu, TURN gerekmez). WebRTC denemek için `--mode=webrtc` + TURN (coturn) gerekir.
- Steam Link ekranı `RES` ile aynı olmalı, Selkies'te `--enable-resize=false` (Steam Link pencere boyutu sabit kalsın).
- Takılma olursa `flatpak override --user --env=LP_NUM_THREADS=1..4` ile llvmpipe iş parçacığı sayısını dene.

## Bilinen riskler / doğrulanmamışlar
1. **Steam Link + llvmpipe (GPU'suz GL):** Doğrudan rapor bulunamadı. Flatpak, Freedesktop GL uzantısıyla Mesa llvmpipe getirir; Qt/SDL arayüzü çalışmalı ama
   her kareyi CPU ile çizmek 1–2 çekirdek yiyebilir. İlk test bu.
2. **Yazılım çözme:** 720p H.264/HEVC ~100 fps çözülüyor; 1080p60 H.264 "olmalı", 4K/120 fps olmaz.
3. **Datacenter IP:** 2020'de EC2'de *host* olarak Steam stream'in başlamadığı raporları var (bizim yön tersi: VPS istemci). Kesin değil — ilk testte görülecek.
   Steam Link uygulaması relay'i masaüstü Steam istemcisinden daha iyi kullanıyor (forum raporu).
4. **Gamepad Flatpak içinde:** Selkies `SELKIES_UINPUT_GAMEPAD=true` ile çekirdek cihazı açar; Steam Link `--device=all` ile `/dev/input/event*` görür,
   HID yoksa evdev'e düşer. LD_PRELOAD interposer Flatpak sandbox'ına girmez → kullanmıyoruz. uinput yoksa (konteyner VPS) gamepad çalışmaz.
5. **Çift kodlama:** Ek ~20–40 ms ve kalite kaybı. Toplam gecikme tahmini 80–170 ms.
6. **Ses:** Steam Link Pulse soketine (`/run/user/UID/pulse/native`) bağlanmalı; Selkies aynı sunucudan yakalar.
7. **Güvenlik:** Selkies sadece 127.0.0.1'de; dışarı yalnız Caddy (443). Güçlü şifre kullan. Şifre systemd unit dosyasında düz metin (taslak) → EnvironmentFile'a taşı.
8. **ToS:** Resmi Steam Link, kişisel kullanım, protokol taklidi yok. Steam Link ikili dosyalarını yeniden dağıtma (yalnız Flathub'dan kur).

## Kaynaklar
- Steam Link Flatpak: https://github.com/flathub/com.valvesoftware.SteamLink
- İnternet üzerinden PIN eşleştirme: https://steamcommunity.com/app/353380/discussions/0/1642041886390036557/
- Relay/CGNAT: https://steamcommunity.com/app/353380/discussions/0/3806158166968486431/
- Steam Link vs Steam istemcisi relay farkı: https://steamcommunity.com/groups/homestream/discussions/0/3111403360734801210/
- Datacenter riski (EC2): https://www.reddit.com/r/cloudygamer/comments/flbvqw/steam_remote_play_on_aws/
- Wayland takılması (Flatseal'da wayland kapat): https://steamcommunity.com/app/353380/discussions/10/762932162500636936/
- Selkies native kurulum: https://docs.selkies.io/latest/native/
- Selkies ayarlar: https://docs.selkies.io/latest/settings/
- Selkies gamepad/uinput: https://docs.selkies.io/latest/components/input-interposer/
- Yazılım çözme ölçümü: https://github.com/nicolas-riera/Quest1-SteamOS/blob/main/docs/streaming.md
