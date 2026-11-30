# Çerçeve Karşılaştırması (Hostinger ön yüz, sinyal sunucusu, pc-bridge)

Tarih: 30 Kasım 2026. Karar: **göç yok.** Mevcut yığın duruyor: tarayıcıda sade HTML/CSS/JS, Hostinger'da `node:http`, PC'de düz Node.js + `werift`.

Ölçütler: Tesla Chromium 148'de en düşük gecikme ve en küçük JS, Steam Link akışına yakın arayüz, gamepad ile gezinme, PWA, Hostinger Business sınırları (tek uzun süreç, gelen WebSocket yok, istek başına 120 sn, SSE/POST), GitHub'dan kolay yayın.

## Ön yüz

| Seçenek | Tarayıcıya giden JS | Gecikme | Hostinger yayını | Sonuç |
|---|---|---|---|---|
| **Sade DOM (bugün)** | Yalnızca kendi `app.js`. Çalışma zamanı çerçevesi yok. | İlk boyama = HTML + CSS. Oyun döngüsü `requestAnimationFrame` / `setInterval`; sanal DOM yok. | `server/public` dosyaları olduğu gibi sunulur. Derleme adımı yok. | **Kalır.** |
| TypeScript + Vite, çıktı yine sade DOM | Üretimde çerçeve yok; kaynak daha düzenli. | Çalışma zamanı aynı. Derleme hatası veya unutulan `build` Tesla'ya eski/bozuk dosya yollar. | Hostinger Node uygulaması `npm install` + giriş dosyasını çalıştırır. `npm run build` garanti değil. Kök dizin `server`. Vite çıktısını elle `server/public`'e kopyalamak ikinci bir artefakt. | Kaynak için ileride düşünülebilir. Bu PR'da değil: canlı yol derlemesiz ve testler bu dosyaları doğrudan içe aktarıyor. |
| Preact / Lit / Solid | Yaklaşık 3–16 KB ek runtime + hidrasyon. | MCU2'de (Atom) ekstra ayrıştırma ve sanal DOM. 60 Hz gamepad döngüsüne faydası yok. | Aynı derleme sorunu. | **Hayır.** Küçük ekran ve zayıf GPU için zarar. |
| React / Vue / SvelteKit | Onlarca–yüzlerce KB. | Aynı gerekçe, daha ağır. | SSR/WebSocket alışkanlıkları Hostinger modeline uymaz. | **Hayır.** |

Piksel düzeni, gamepad odak yönetimi ve PWA bir çerçeve gerektirmez. Bunlar CSS, odak halkası ve `manifest` ile çözülür. Ağır bir SPA, Steam Link benzeri tam ekran video üzerine ikinci bir render katmanı ekler.

## Hostinger sinyal sunucusu

| Seçenek | Ne kazandırır | Ne kaybettirir | Sonuç |
|---|---|---|---|
| **`node:http` (bugün)** | Sıfır bağımlılık, tek süreç, SSE başlıkları bizde, 120 sn için 100 sn'de dönüş zaten var. | Yönlendirici/middleware yok; az sayıda uç nokta için gerekmiyor. | **Kalır.** |
| Hono / Fastify | Daha kısa rota yazımı, biraz daha hızlı JSON. | Bağımlılık, bellek, yükseltme. Bu sunucu video taşımaz; CPU'nun neredeyse tamamı boşta. 120 sn sınırı ve gelen WebSocket yokluğu çerçeveyle kalkmaz. | **Hayır.** Darboğaz çerçeve değil. |
| PHP `signal.php` | Eski taslak. | SSE ve çok kullanıcılı oda durumu Node sürecinde daha sade. | Geri dönülmez. |

## pc-bridge

| Seçenek | Sonuç |
|---|---|
| **Düz Node + `werift`** | Saf JS, Windows'ta `.exe` yok, WebRTC yığını tarayıcıyla aynı ICE/DTLS/SRTP. **Kalır.** |
| `pion` / `webrtc-rs` (Go/Rust ikili) | Daha olgun TURN örnekleri var ama sahip `.exe` istemiyor. Derlenmiş köprü bu kısıta uymaz. |
| Hostinger'da `werift` | Giden UDP `EPERM`. Köprü evdeki PC'de kalmalı. |

## PWA notu

PWA, çerçeve değil. `manifest.webmanifest`, ikon ve ağ-öncelikli bir service worker eklendi. Worker, HTML/JS/CSS için önce ağa gider; böylece `?v=` önbellek kırma Tesla'da eski arayüze kilitlenmez.

## Bu PR'da yapılmayan göç

Göç “açıkça değer” eşiğini geçmiyor: çalışma zamanı JS büyür veya aynı kalır, Hostinger yayını kırılganlaşır, testler ve canlı PIN/WebRTC yolu yeniden yazılır. İyileştirme payı protokol, ICE ve arayüz davranışında; çerçeve değiştirmekte değil.
