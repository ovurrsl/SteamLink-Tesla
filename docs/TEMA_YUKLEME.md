# Steam Link görünümü — yerel çıkarım

Valve’ın ikon, yazı tipi ve resimleri depoya konmaz. Bilgisayarınızda bir kez çıkarılır, tarayıcı yalnızca o klasör duruyorsa kullanır. Klasör yoksa yerleşik mavi düzen kalır.

## Çalıştırma

Windows, depo kökünden:

```
tools\steamlink-assets\EXTRACT.bat
```

Bu, Valve CDN’deki resmi Linux paketini indirir (`repo.steampowered.com/steamlink/latest/…tgz`). Elinizde APK varsa:

```
tools\steamlink-assets\EXTRACT.bat C:\Yol\steamlink.apk
```

Çıktı: `web/vendor-steamlink/manifest.json` ve `images/`, `icons/`. Bu yol `.gitignore` içindedir.

Pakette bulunanlar: gömülü PNG (panel arka planları dahil), SVG’ler, `/resources/...` adları, renkler. Motiva Sans bu Linux arşivinde ayrı dosya değildir; betik bunu manifestte yazar.

## Hostinger

1. Bilgisayarınızda `web/vendor-steamlink` klasörünün tamamını seçin.
2. Hostinger dosya yöneticisinde sitenin yayın köküne yükleyin. Bu depoda kök `server/` ve dosyalar `server/public/` altından sunulur. Canlıda klasör şöyle durmalı:

`server/public/vendor-steamlink/manifest.json`

3. Adres: `https://ALANINIZ/vendor-steamlink/manifest.json` tarayıcıda JSON döndürmeli.
4. Sayfayı yenileyin. Manifest okunursa zemin, `manifest.roles` içindeki ikonlar uygulanır.

CDN önbelleği açıksa bu klasör için kapatın; yoksa eski manifest kalır.

## Eşleşme kontrolü

1. Manifest 200 dönüyor mu bakın.
2. Ana ekranı 1254×784, 773×601 ve 1920×1200 pencerede açın.
3. Start Playing, başlık, dişli, soru işareti ve üç durum satırı yerinde kalsın. Arka plan resmi geldiyse zemin resmi görünür; gelmediyse mavi zemin kalır.
4. `cd pc-bridge && node --test test/*.test.mjs` hâlâ geçmeli. Çıkarım dosyaları teste girmez.
