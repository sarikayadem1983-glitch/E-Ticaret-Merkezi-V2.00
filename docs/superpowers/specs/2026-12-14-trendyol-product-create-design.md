# INT-TY-01b-2: Trendyol'da yeni ürün oluşturma — tasarım

Durum: kullanıcı 2026-12-14'te 15:00'a kadar onay beklenmeden ilerlenmesini istedi; tasarım kararları Claude'undur. Canlı çağrı yapılmaz (`SYNC_LIVE_CALLS=false`).

## Mevcut

CAT-06 kanal kategori/özellik tabloları, eşleştirme ve listeleme hazırlık kontrolü var (yalnız API). Trendyol'dan ağaç çeken kod, eşleştirme ekranı, ürün oluşturma ve kalıcı görsel adresi yok.

## Resmî API (developers.trendyol.com, 2026-12-14'te okundu)

- `GET /integration/product/product-categories` → `[{id,name,parentId,subCategories[]}]`
- `GET /integration/product/categories/{id}/attributes` → `categoryAttributes[{attribute{id,name},required,allowCustom,varianter,slicer}]`
- `GET /integration/product/categories/{id}/attributes/{attributeId}/values?page&size` (en çok 1000) → `{totalPages,content[{attributeValueId,attributeValueName}]}`
- `GET /integration/product/brands/by-name?name=` (büyük/küçük harf duyarlı) → `[{id,name}]`
- `POST /integration/product/sellers/{sellerId}/v2/products` `{items[≤1000]}` → `{batchRequestId}`; alanlar: barcode≤40, title≤100, productMainId≤40, brandId, categoryId, quantity, stockCode≤100, dimensionalWeight, description≤30000, listPrice≥salePrice, images≤8 `{url}` (https), vatRate, attributes `{attributeId, attributeValueIds[] | attributeValue}`
- `GET /integration/product/sellers/{sellerId}/products/batch-requests/{id}` → `status` COMPLETED|IN_PROGRESS, `items[{status,failureReasons}]`

## Yaklaşımlar

| Konu | Seçenekler | Karar |
|---|---|---|
| Kategori ağacı | elle yükleme (bugünkü) / Trendyol'dan çekme | çekme; özellikler yalnız istenen kategori için (binlerce kategoriye tek tek çağrı yapılmaz) |
| Marka | eşleştirme tablosu + ekran / gönderim anında adla arama | adla arama, tam eşleşme; migration yok. Bulunamazsa ürün atlanır, nedeni yazılır |
| Görsel | süresi dolan imzalı adres / süresiz belirteçli genel uç | süresiz, HMAC belirteçli genel uç; `PUBLIC_IMAGE_BASE_URL` yoksa gönderim reddedilir (dilim D, CRITICAL) |

## Dilimler (her biri ayrı PR)

- **A:** ağaç ve kategori özelliklerini senkron işiyle çekme (salt okuma).
- **B:** eşleştirme ekranı (kategori, özellik, ürün değerleri, hazırlık listesi).
- **C + D (tek PR, CRITICAL):** ürün oluşturma işi ve ucu (canlı mağazaya yazar), genel görsel ucu, "Trendyol'da oluştur" düğmesi. İş görsel adresi olmadan çalışamadığı için birlikte.

## Uygulamada değişen (2026-12-14)

- Görsel adresi panel alan adındadır (`/api/listing-images/{token}`); panel backend'e iletir. Backend'in internete açılmaması kuralı korunur.
- İş yerel ref yazmaz: onaydan önce "bağlı" saymak, reddedilen ürünün yeniden gönderilmesini engellerdi. Ürün çekme barkodla bağlar.
