# Performans notu (v0.6)

Ölçüm bu ortamda, `node --test test/perf.test.mjs`:

- 60 adet 120 KB H.264 kareyi RTP’ye bölmek: **31,3 ms** (kare başına yaklaşık 0,5 ms).
- 6000 DualSense ham eşlemesi: **14,4 ms** (çağrı başına yaklaşık 0,002 ms).

Bunlar köprüdeki paket yolunun ve gamepad eşlemesinin bütçe içinde kaldığını gösterir. Canlı RTX 5070 gecikmesi bu makinede ölçülemedi.

## Bu turda yapılanlar

- Gamepad durumu değişmediyse en fazla 10 rapor/sn (değişince hemen).
- Sinyal kuyruğu en yeni ICE’i tutar, son offer/answer düşmez.
- Tesla’ya yakın ölçülerde `backdrop-filter` kapatıldı (MCU2’de bulanıklık pahalı).
- İstatistik metni tek satır; ayrı canvas yok.
- Service worker ağ-öncelikli; `?v=0.6.0` ile kabuk güncellenir.

## Bilinçli olarak yapılmayanlar

- RTP tampon havuzu: FU-A zaten zorunlu kopya. 0,5 ms/kare kazancı ölçmeden havuz eklemek risk.
- WebCodecs çözümleyici: daha düşük gecikme vaadi var, Tesla’da profil uyumu doğrulanmadı.
- Hostinger’da medya yok; sinyal CPU’su çerçeve değiştirerek azalmaz (`docs/CERCEVE_KARSILASTIRMA.md`).
