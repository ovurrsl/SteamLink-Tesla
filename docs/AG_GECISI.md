# Farklı ağdan oynama (TURN + UPnP)

Köprü, evdeki PC’de bir TURN sunucusu açar. Tarayıcı (Tesla, telefon, LTE) bu sunucuya UDP veya TCP ile bağlanır. Hostinger yalnızca ICE adreslerini taşır; görüntü oradan geçmez.

## Otomatik yol

1. PC’de `pc-bridge/BASLAT.bat` çalışsın. Konsolda `TURN udp=… tcp=…` satırı görünür.
2. Aynı pencerede UPnP olduysa `upnp=evet` yazar. Olmadıysa alttaki manuel adımlar basılır.
3. Tarayıcı oyunu açınca ICE listesini köprüden alır (`/api/ice`). Köprünün kendi WebRTC’si TURN’e `127.0.0.1` üzerinden gider; böylece ev yönlendiricisinde hairpin gerekmez.
4. Yayın HUD’unda seçilen çift görünür: `yerel`, `yansıma` veya `TURN`.

## Yönlendiricide sizin yapmanız gerekenler

UPnP kapalıysa veya yönlendirici eklemeyi reddederse, WAN’dan şu portları **PC’nin yerel IPv4 adresine** yönlendirin (konsoldaki numaralar geçerlidir; 3478 doluysa köprü başka port seçer):

- **UDP** TURN portu (çoğunlukla 3478) — asıl medya
- **TCP** TURN portu (çoğunlukla 3479) — operatör UDP’yi keserse

Windows güvenlik duvarında özel ağda Node.js için bu UDP/TCP girişine izin verin.

IPv6 açıksa ek yönlendirme gerekmez; güvenlik duvarı gelen UDP’ye izin vermelidir. Genel IPv4 yoksa (CGNAT) port yönlendirme yetmeyebilir. O zaman konsoldaki “genel IPv4 yok” uyarısı çıkar. Çift CGNAT’te bu kurulum tek başına delik açamaz; IPv6 varsa o yol denenir.

## Sinyal ve kopma

Hostinger her isteği 120 saniyede keser. Oda SSE’si 100 saniyede `rotate` deyip yeniden açılır. Yayın sırasında sinyal küçük kalır (ping). ICE `failed` olursa tarayıcı `iceRestart` teklifi yollar; köprü 15 saniye içinde toparlanmazsa oturumu kapatır.

## Deneme

1. Ev Wi-Fi’sinde Chrome: görüntü gelsin, HUD’da çift `yerel` veya `yansıma` olsun.
2. Telefonu LTE’ye alın, aynı `https://alan-adınız/?u=KOD` adresini açın. HUD’da `TURN` görünmeli.
3. Olmazsa PC konsolundaki port numaralarını yönlendiricide doğrulayın ve Windows güvenlik duvarını kontrol edin.
