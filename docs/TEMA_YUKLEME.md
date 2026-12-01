# Steam Link görünümü — yerel ve sunucu çıkarımı

Valve’ın ikon, yazı tipi ve resimleri depoya konmaz. Hem bilgisayarda `EXTRACT.bat` ile hem de Hostinger’daki canlı sunucu açılışında Valve CDN’den otomatik çıkarılır; klasör yoksa yerleşik mavi düzen kalır.

## Yerel Çalıştırma (Windows)

Depo kökünden:

```
tools\steamlink-assets\EXTRACT.bat
```

Bu betik Valve CDN’deki resmi paketi (`repo.steampowered.com/steamlink/latest/…tgz`) indirir, gömülü QRC varlıklarını (zstd sıkıştırmalı `shell.qss` ve SVG’ler dahil), tüm 212 SVG / 12 PNG’yi ve `Noto Sans` yazı tipini hem:
- `web/vendor-steamlink/`
- `server/public/vendor-steamlink/`

klasörlerine çıkarır (her ikisi de `.gitignore` altındadır). Elinizde APK varsa:

```
tools\steamlink-assets\EXTRACT.bat C:\Yol\steamlink.apk
```

## Hostinger Otomatik Kurulum (`main` auto-deploy)

Hostinger Business deploy’undan sonra `server/index.mjs` başlarken `public/vendor-steamlink/manifest.json` yoksa (veya şema eskiyse) arka planda bir kez `ensureVendorAssets()` çalışarak Valve CDN paketini + `Noto Sans` yazı tiplerini indirip çıkarır (ayrıca `server/package.json` içinde `extract-theme` ve `postinstall` betikleri vardır).

Canlı doğrulama:
- `https://ALANINIZ/vendor-steamlink/manifest.json` HTTP 200 ve `"schemaVersion": 2` döndürmelidir.
- `cd pc-bridge && node --test test/*.test.mjs` testleri geçmelidir.
