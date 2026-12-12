# IMG-02 — Görsel türevi ve Trendyol uygunluk kontrolü (kısa tasarım)

## Amaç
Görsel kuralı ihlalleri listelemeden önce ürün sayfasında görünsün; Trendyol boyutunda türev üretilebilsin.

## Kurallar (Trendyol)
Kaynak: https://developers.trendyol.com/tr/v3.0/docs/product-create-v2 — barkod başına en çok 8 görsel, HTTPS URL, 1200x1800 px, 96 dpi.

| Kod | Önem | Koşul |
|---|---|---|
| `IMAGE_MISSING` | error | Varyanta uygulanan (varyanta bağlı + ürün geneli) görsel yok |
| `IMAGE_LOW_RESOLUTION` | warning | 1200x1800 içine sığdırmak için büyütme gerekiyor (`min(1200/w, 1800/h) > 1`) |
| `IMAGE_COUNT_EXCEEDED` | warning | Varyanta 8'den fazla görsel uygulanıyor; yalnızca ilk 8 gönderilir |

`ready` = `error` yok.

## Yaklaşımlar
1. **İstek üzerine üretim, deterministik nesne anahtarı (seçildi):** migration yok, kuyruk yok, eski görseller için de çalışır. Bedeli: her istekte yeniden üretilir.
2. Yüklemede üretim: eski görseller için backfill ister, yükleme yavaşlar.
3. Kuyruk işi + türev tablosu: migration ve dev DB onayı ister; tüketicisi (`INT-TY-01b-2`) henüz yok.

Seçimi ajan yaptı (kullanıcı "sıradaki ile devam et" dedi; soru turu atlandı).

## Parçalar
- `backend/src/catalog/image-rules.ts`: saf kural fonksiyonu + `toTrendyolDerivative` (1200x1800 JPEG, `contain`, beyaz zemin, 96 dpi).
- `GET /products/:id/images/compliance` (`products:read`).
- `POST /products/:id/images/:imageId/derivative` (`products:write`): türevi üretir, `…/trendyol/<aynı-uuid>.jpg` anahtarına yazar, imzalı URL döner.
- Görsel silinince türev de silinir.
- Ürün sayfası Görseller bölümü: uygunluk listesi + görsel başına "Trendyol sürümü" düğmesi.

## Kapsam dışı
Trendyol'a gönderim (`INT-TY-01b-2`), diğer pazaryerleri, arka plan temizleme (`IMG-03`).
