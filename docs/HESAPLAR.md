# Hesaplar ve PC bağlama

Aynı Hostinger alanı birçok kişi tarafından kullanılır. Bir hesap yalnızca kendi bağladığı köprüleri görür.

## PC tarafı

`pc-bridge` ilk çalıştırmada iki dosya üretir (git’e girmez):

- `.owner-secret` — 64 onaltılık, tahmin edilemez köprü jetonu
- `.claim-code` — 8 karakterlik bağlama kodu

Konsol şunu basar:

```
Bu PC'yi hesabınıza bağlama kodu: ABCD2345
Bağlantı adresi: https://ALANINIZ/?claim=ABCD2345
```

Aynı metin `http://127.0.0.1:47989/` durum sayfasında da vardır.

## Tarayıcı

1. Ayarlar → Hesap: kullanıcı adı ve en az 8 karakterlik parola ile **Kayıt** veya **Giriş**. Parola sunucuda scrypt ile saklanır. Üçüncü taraf yoktur.
2. **PC kodu** alanına konsoldaki kodu yazın, ya da konsoldaki bağlantıyı açın.
3. Bundan sonra bilgisayar listesi, ICE, oda SSE ve offer istekleri yalnızca bu hesabın jetonuyla gider.

Başka bir hesap bu kodu bilmeden PC’yi listeleyemez, oturum açamaz ve odaya sinyal yazamaz. Kod başka hesaba bağlandıysa ikinci deneme reddedilir.

Giriş ve bağlama istekleri IP başına dakikada sınırlıdır.

## Tek yayın

Aynı PC aynı anda tek ekrana akar. Aynı hesabın ikinci cihazı “Oynamaya Başla” derse ilki **Yayın başka bir cihaza taşındı** görür ve girdisi kesilir. Bunu hem sunucu (oda + `clientTs`) hem köprü (`stream-lease`) zorlar. İki izleyici yan yana kalmaz.
