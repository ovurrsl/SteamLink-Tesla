# Beyaz Şapkalı Güvenlik Mimarisi: Steam Link (`127.0.0.1`) ↔ WebRTC + Hostinger `signal.php`

Tarih: 30 Kasım 2026. Hazırlayan: Antigravity.
Kapsam: Evdeki Windows 11 PC'de çalışan `steam-webrtc-bridge.exe` + Hostinger Business `signal.php` + Tarayıcı (Chrome / iOS / Tesla) üçgeninin tehdit modellemesi ve zorunlu güvenlik kontrolleri.

---

## 1. Tehdit Modeli ve Kırmızı Çizgiler

Bir saldırganın hedef alabileceği **4 nokta** vardır:
1. **Hostinger `signal.php`:** Yetkisiz SDP/ICE okuma, sahte SDP enjeksiyonu (MITM), Path Traversal, DoS / disk doldurma, PIN kaba kuvvet (brute-force) saldırısı.
2. **WebRTC Bağlantısı (İnternet):** Paket dinleme, sahte istemcinin evdeki PC'ye bağlanıp oyun/klavye kontrolü alması.
3. **Evdeki Windows 11 PC:** Açık portlardan tarama, yerel ağdan yetkisiz erişim, Steam dışındaki masaüstüne/dosyalara sıçrama.
4. **Tarayıcı (Tesla / Chrome):** XSS, token sızıntısı, paylaşımlı araçta oturumun açık kalması.

---

## 2. Katman Katman Zorunlu Güvenlik Kontrolleri

### A. Hostinger `signal.php` Sertleştirmesi
- **Sıfır Parola / Sıfır Video:** `signal.php` yalnızca geçici WebRTC SDP/ICE metinlerini taşır; video/ses/oyun verisi Hostinger'dan **geçmez**.
- **Path Traversal Engeli:** `room_id` parametresi kesinlikle `^[a-f0-9]{32}$` (128-bit rastgele hex) olarak doğrulanır; başka hiçbir karakter kabul edilmez.
- **Web Dışı Saklama:** Geçici oda dosyaları `public_html` dışındaki bir klasörde (veya `.htaccess` ile `Require all denied` / `Deny from all` korumasında) tutulur ve **120 saniye** sonra otomatik silinir.
- **HMAC-SHA256 İmzalı İstek + `hash_equals()`:** Her `POST`/`GET` isteği `X-Timestamp` (en fazla ±30 sn sapma — Replay Attack engeli) + `X-Signature` (HMAC-SHA256) ile doğrulanır.
- **Rate-Limit:** Aynı IP'den saniyede en fazla 5 istek; 5 hatalı imzada 15 dakika geçici blok.

### B. WebRTC & Kimlik Doğrulama (Uçtan Uca Şifreleme)
- **Zorunlu DTLS-SRTP:** WebRTC standardı gereği tüm video, ses ve `DataChannel` trafiği uçtan uca şifrelidir; Hostinger dahil aracı hiçbir düğüm içeriği göremez.
- **Tek Aktif Oturum Kilidi:** PC köprüsü aynı anda **yalnızca 1 tarayıcı oturumuna** izin verir.
- **DataChannel Challenge-Response (Çift Kilit):** WebRTC bağlantısı kurulsa bile, tarayıcı PC'nin ürettiği **tek kullanımlık 6 haneli PIN** (veya Ed25519 imza) ile el sıkışmadan PC köprüsü **hiçbir `Gamepad` / HID girdisini `steam.exe`'ye iletmez.**

### C. Evdeki Windows 11 PC (`steam-webrtc-bridge.exe`) Sertleştirmesi
- **Sıfır Gelen Port:** Köprü dışarıya **hiçbir HTTP, WebSocket veya dinleyici port açmaz**. Yalnızca dışarıya giden `HTTPS` (`signal.php`) ve `127.0.0.1` üzerinde `steam.exe` bağlantısı kurar.
- **Yalnızca `127.0.0.1` Steam Link:** Köprü başka bir IP'ye değil, yalnızca kendi bilgisayarındaki `127.0.0.1` Steam Link portuna bağlanır.
- **En Az Yetki (Least Privilege) — Yalnızca Gamepad HID:** Varsayılan modda klavye/fare/masaüstü yakalama kapalı tutulup **yalnızca PS5 Gamepad HID** açık bırakılır; böylece Big Picture dışına çıkılamaz ve sistem komutları çalıştırılamaz.
- **Otomatik Kapanma (Idle Timeout):** Tarayıcı bağlantısı koptuğunda (veya 15 dk girdi gelmediğinde) oturum otomatik sonlanır.

### D. Tarayıcı & Tesla Güvenliği
- **RAM'de Oturum (Kalıcı Kayıt Yok):** PIN/oturum anahtarı `localStorage` veya çereze yazılmaz; sekme kapanınca bellekten silinir (Tesla servis/vale modunda güvenli).
- **Sıkı CSP Başlığı:** `default-src 'self'; connect-src 'self' https://oyun.alanadin.com; object-src 'none'; frame-ancestors 'none'` ile XSS ve clickjacking engellenir.
