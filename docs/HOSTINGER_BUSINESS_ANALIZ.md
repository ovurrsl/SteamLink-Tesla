# Hostinger Business Web Hosting — Tam Teknik ve Politika Analizi

Tarih: 30 Kasım 2026. Hazırlayan: Antigravity.
Kapsam: Kullanıcının elindeki mevcut **Hostinger Business Web Hosting** paketi + özel alan adı (domain) için Hostinger'ın tüm güncel (Ekim–Kasım 2026) resmi teknik belgeleri ve Hosting Agreement (Ağustos 2026) metni incelendi.

İşaretler: **[Kaynak]** = resmi Hostinger belgesinde doğrudan yazıyor. **[Gözlem]** = canlı saha/proje verisi. **[Tahmin]** = teknik çıkarım / test edilmeli.

---

## 1. Hostinger Business Web Hosting Kesin Kaynak ve Limit Tablosu

> **Not:** Hostinger Eylül 2026 (`v6`) itibarıyla yeni satışlarda `Web Business` planını çoğu sayfada `Unlimited` adıyla sunuyor; mevcut Business müşterileri kendi paket parametrelerini koruyor. **[Kaynak]** [Parameters and limits of hosting plans in Hostinger](https://www.hostinger.com/support/6976044-parameters-and-limits-of-hosting-plans-in-hostinger/) (güncelleme: 30 Kasım 2026)

| Özellik | Business / Unlimited Web Hosting Değeri | Proje İçin Anlamı |
|---|---|---|
| **CPU** | **2 çekirdek** | Ham paket aktarımı (Node.js) için fazlasıyla yeterli; video kodlama (`x264`/FFmpeg) için zaten yasak/yok. |
| **RAM** | **3 GB** (PHP bellek sınırı `2048 MB`) | Node.js tek süreç + oturum belleği için bol. |
| **Disk / Inode / I/O** | **50 GB NVMe** / `600.000` inode / `20.480 KB/s` | Statik WASM + Node.js için rahat. |
| **Bant Genişliği** | **Unlimited** *(Fair Usage Policy'ye tabi)* | Tek kişi ara sıra oyun için küçük hacim, ama sürekli yüksek GB/saat trafikte Adil Kullanım riski var (§4). |
| **Web sitesi / Subdomain** | **Sınırsız** (100 parked domain, ücretsiz SSL) | `oyun.alanadin.com` için ayrı bir **Node.js Web App** sitesi açılabilir (Tesla HTTPS şartını karşılar!). |
| **Node.js Web App** | **✅ Destekleniyor** (`18.x`, `20.x`, `22.x`, `24.x`) | `Other` preset ile düz `http.createServer` Node.js sunucusu GitHub'dan 1 tıkla deploy edilebilir. **[Kaynak]** [How to add a Node.js web app](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) |
| **Node.js Süreç Modeli** | **Tek uzun ömürlü Node.js süreci** (*"one long-running Node.js process"*) | İstekler arasında süreç RAM'de kalır; dashboard'da `Restart` düğmesi vardır. **[Kaynak]** [Hostinger Node.js limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) |
| **Süreç Sınırları (Plan Geneli)** | **`NPROC = 120`**, **`Entry Processes = 60`**, `PHP Workers = 60` | Tüm sitelerle paylaşılır; eşzamanlı HTTP istekleri 60'ı geçmemeli (1 oyuncu için 2–3 istek → sorunsuz). |
| **İstek Zaman Aşımı** | **Node.js: 120 sn** (sert sınır) / PHP: `360 sn` | Tek bir HTTP isteği 120 sn'de kesilir; **ancak Node.js sürecinin kendisi ölmez!** **[Kaynak]** [Hostinger Node.js limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) |
| **Gelen WebSocket** | **❌ Kapalı** | Tarayıcıdan Hostinger'a `wss://` açılamaz. **[Kaynak]** [Connectivity features](https://www.hostinger.com/support/which-web-standards-and-connectivity-features-are-supported-at-hostinger/) |
| **Giden WebSocket** | **✅ Açık** | Hostinger'dan `wss://<steam-cm>/remoteplay/` açılabilir. **[Kaynak]** [Connectivity features](https://www.hostinger.com/support/which-web-standards-and-connectivity-features-are-supported-at-hostinger/) |
| **Gelen Portlar** | Sabit: `80`, `443`, `21`, `3306`, `65002` (SSH) | Özel port açılamaz; WebRTC/TURN sunucusu kurulamaz. **[Kaynak]** [Connectivity features](https://www.hostinger.com/support/which-web-standards-and-connectivity-features-are-supported-at-hostinger/) |
| **Giden Portlar** | **"0 ve 25 hariç tüm giden portlar açık"** | TCP kesin açık; **giden ham UDP (`dgram`) paylaşımlı güvenlik duvarında fiilen açık mı yoksa düşürülüyor mu → `probe_node.mjs` ile 30 sn'de ölçülmeli!** **[Kaynak]** [Connectivity features](https://www.hostinger.com/support/which-web-standards-and-connectivity-features-are-supported-at-hostinger/) |
| **Derleyici / İkili Program / FFmpeg** | **❌ Yasak / Yok** (`gcc`, `FFmpeg`, `Docker`, `Python`, `Redis`, derlenmiş binary yok) | Hostinger'da Steam Link, Selkies, `node-gyp` C++ eklentisi veya FFmpeg çalıştırılamaz; yalnızca **saf JS/TS + WASM**. **[Kaynak]** [Server capabilities](https://www.hostinger.com/support/which-server-capabilities-are-supported-at-hostinger/), [Media & compression](https://www.hostinger.com/support/which-media-compression-and-web-applications-are-supported-at-hostinger/) |
| **SSH / SFTP / Cron / Hostinger CDN** | **✅ Tümü var** (`npm` SSH'tan değil deploy sırasında çalışır) | Canlı akış subdomain'inde **Hostinger CDN kapatılmalı** (tamponlama/önbellekleme riski). **[Kaynak]** [Hostinger CDN](https://www.hostinger.com/support/hostinger-cdn-and-your-dns-records/) |

---

## 2. Hostinger'ın Yeni Geliştirici Araçları İşe Yarar mı?

Hostinger 2026 belgelerindeki ek geliştirici araçları da tarandı:
- **Hostinger Preview (`hostinger preview`):** Yerel `localhost` web uygulamasını 24 saatlik geçici URL'ye açar **[Kaynak]** [Hostinger Preview](https://www.hostinger.com/support/how-to-share-a-local-website-with-hostinger-preview/). **İşimize yaramaz:** Evdeki PC'de CLI aracı çalıştırmayı gerektirir (PC'de yalnız Steam kuralına aykırı) ve zaten yalnızca HTTP tüneller (UDP yok).
- **Hostinger Headless:** AI ile üretilen ön yüzler için yönetilen backend/hosting **[Kaynak]** [Hostinger Headless](https://www.hostinger.com/support/how-to-create-a-hostinger-headless-project-with-your-ai-coding-tool/). Yine HTTP/REST tabanlı, ham UDP veya gelen WebSocket sağlamaz.
- **Node.js `Other` Preset + GitHub Otomatik Deploy:** **En yararlı özellik bu!** Özel bir framework olmadan `node probe_node.mjs` gibi saf Node.js 22/24 sunucusu `oyun.alanadin.com` subdomain'ine 1 dakikada bağlanabiliyor.

---

## 3. Business Web Hosting + Domain ile Mümkün Olan Tek 2 Mimari (Sıfır VPS, Sıfır PC Kurulumu, Sıfır Cloudflare, Sıfır Telefon)

### Mimari 1 — %100 Saf Hostinger Business Node.js Köprüsü (`Tesla + Chrome`)
**Yalnızca `probe_node.mjs` testinde giden ham UDP = AÇIK ve SSE = TAMPONSIZ çıkarsa mümkündür!**

```
[Tesla Chromium 148 / Chrome]
  │  Sayfa + WASM (NSteamLink/ihslib) + WebCodecs H.264 + Gamepad API
  │  Alan adı: https://oyun.alanadin.com (Hostinger Business SSL, CDN KAPALI)
  │
  ├─ Aşağı akış (Video/Ses/Steam UDP): GET /stream (SSE / Chunked)
  │    • 105. sn'de (120 sn dolmadan) 2. GET /stream açılır → sıfır paket kaybıyla devir!
  ├─ Yukarı akış (Gamepad + Steam ACK): POST /up (HTTP/2 keep-alive, 16–33 ms batch)
  ▼
[Hostinger Business Node.js 22/24 — Tek Uzun Ömürlü Süreç, 2 Core / 3 GB RAM]
  │  • Saf JS (derleyici/native binary/FFmpeg YOK!)
  │  • RAM'de kalıcı dgram (udp4) soketi + giden wss://<cm>/remoteplay/
  │  • Video/şifre çözme YAPMAZ, yalnızca şifreli Steam paketlerini aktarır
  ▼  (Gerçek giden ham UDP — Hostinger firewall izin veriyorsa!)
[Valve SDR Rölesi / Evdeki PC steam.exe]
```

**Kritik başarı koşulları:**
1. **`probe_node.mjs` → `udp_stun_19302.ok: true`** (Hostinger Business sunucusunun güvenlik duvarı giden ham UDP'yi geçiriyor olmalı).
2. **`probe_node.mjs` → SSE testi `GERCEK ZAMANLI SSE ACIK`** (LiteSpeed tamponlama yapmadan anında flush ediyor olmalı; **Hostinger CDN bu subdomain için kapalı olmalı**).
3. **`probe_node.mjs` → 2 ardışık tıklamada aynı `boot_id` ve `persistent_udp_port`** (Node.js süreci RAM'de kalıcı olmalı).

### Mimari 2 — Yalnızca Hostinger Statik Dosya + Chrome IWA Direct Sockets (`Yalnızca Masaüstü Chrome`)
- Eğer `probe_node.mjs` testinde Hostinger **giden ham UDP'yi blokluyorsa** (veya LiteSpeed SSE'yi tamponluyorsa):
  - **Tesla tarayıcısı için** VPS/Cloudflare/PC yazılımı/telefon olmadan **teknik çözüm kalmaz** (hem Tesla hem Hostinger ham UDP gönderemez; Steam ise `libmain.so` ikili kanıtına göre ham UDP dışında hiçbir medya taşımayı kabul etmez).
  - **Masaüstü Chrome için** Hostinger Business yalnızca statik `.swbn` / HTML dosyalarını barındırır; Chrome IWA `Direct Sockets` doğrudan evdeki `steam.exe` / Valve SDR ile ham UDP konuşur (`docs/ALTERNATIF_YONTEMLER.md` §6).

---

## 4. Hostinger Kullanım Koşulları / Adil Kullanım (Dürüst Risk Notu)

- **Resmi destek belgesi (`Is streaming supported at Hostinger?`):** *"At Hostinger, audio and video streaming is supported exclusively on our Virtual Private Servers (VPS)."* **[Kaynak]** [Which server capabilities are supported](https://www.hostinger.com/support/which-server-capabilities-are-supported-at-hostinger/)
- **Hosting Agreement (`Website/server content`, Ağustos 2026):** Ticari çoklu akış (`commercial audio streaming (more than one or two streams)`) ve sunucu/ağ performansını bozan betikler (`any script that causes a degradation in the performance of our server or network environment`) yasaklanmıştır; sınırsız bant genişliği küçük işletme sitesi kullanımına yönelik Adil Kullanım Politikası'na tabidir. **[Kaynak]** [Hosting Agreement](https://www.hostinger.com/legal/hosting-agreement)
- **Pratik yorum:** Tek kişilik, ara sıra oynanan kişisel bir oturum ticari yayın değildir; ancak günde saatlerce 15–20 Mbps sürekli trafik geçirilirse Hostinger'ın otomatik kaynak kısıtlamasına (`503` / hız limitleme / uyarı) takılma riski vardır.

---

## 5. Business Web Hosting'de 2 Dakikalık Kesin Test Kurulumu (`tools/hostinger_probe/`)

Hostinger'ın resmi Node.js kurulum kılavuzuna göre **[Kaynak]** [How to add a Node.js web app](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/):

1. Hostinger panel → **Websites → Create site → Web App**.
2. Alan adı olarak mevcut domaininin bir **subdomain**'ini ayrı site olarak gir (ör. `probe.domainin.com`) — ana sitene dokunma!
3. **Import your Git repository** → `ovurrsl/SteamLink-Tesla` deposunu seç (veya `tools/hostinger_probe/` klasörünü `.zip` olarak yükle).
4. Build ayarları:
   - **Framework preset:** `Other`
   - **Node version:** `22.x` (veya `24.x`)
   - **Root directory:** `tools/hostinger_probe`
   - **Build command:** *(boş / None)*
   - **Entry file:** `probe_node.mjs`
5. Deploy bitince bu subdomain için **Hostinger CDN'in kapalı** olduğundan emin ol, tarayıcıdan `https://probe.domainin.com` adresini aç:
   - **1. butona 2 kez bas**, JSON çıktısını kopyala.
   - **2. butona bas**, SSE sonucunu kopyala.
