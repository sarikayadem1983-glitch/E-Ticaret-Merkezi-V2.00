# Görev: Trendyol Buybox durumunu okuma (Buybox ekranı gerçek API)

Mod: CRITICAL (migration + tenant verisi). Çalışma dizini bu worktree'dir.

## Yasaklar

- Kabuk komutu çalıştırma (bu oturumda reddedilir ve turu bitirir). Yalnız dosya okuma, arama, oluşturma, düzenleme araçları. Derleme ve testleri Claude koşar.
- Git işlemi yok. `.env`, sır, prod, canlı pazaryeri yok. Migration'ı uygulama.
- Pazaryerine fiyat YAZMA kodu yok. Otomatik fiyat koruması bu görevde yok.
- Kapsam dışı dosyaları değiştirme.

## Resmi API (developers.trendyol.com, "Ürün Buybox Kontrol Servisi")

`POST /integration/product/sellers/{sellerId}/products/buybox-information` (POST olsa da salt okuma)

- Gövde: `{ "barcodes": ["..."] }`, istek başına en çok 10 barkod. Limit 1000 istek/dk.
- Yanıt: `{ "buyboxInfo": [{ "barcode": string, "buyboxOrder": integer, "buyboxPrice": number, "hasMultipleSeller": boolean, "secondBuyboxPrice"?: number, "thirdBuyboxPrice"?: number }] }`.
- `secondBuyboxPrice` / `thirdBuyboxPrice` yalnız rehber örneğinde var, OpenAPI şemasında yok: isteğe bağlı say.
- Bulunamayan barkodda ne döndüğü ve `buyboxOrder`'ın boş/0 olup olmadığı belgelenmemiş: varsayım yapma, eksik veya geçersiz alanı `null` sakla.

## Desen

Bir önceki dilimle aynı yapı: `backend/src/channel-questions/`, `backend/src/trendyol/trendyol-questions.sync.ts` + spec, `backend/test/channel-questions.e2e-spec.ts`, `backend/test/trendyol-questions-pull.e2e-spec.ts`, migration `20261222110000_channel_questions`, `frontend/src/services/channel-questions.ts`, `qa-reviews/page.tsx`. Önce bunları oku.

## Backend

1. **Migration** `20261222140000_channel_buybox` (`migration.sql`, `down.sql`, `verify.sql`, `rehearsal-seed.sql`), yalnız ekleme. Tablo `channel_buybox`: `id`, `tenant_id`, `company_id`, `channel_account_id`, `channel` VARCHAR(50), `variant_id` UUID, `barcode` VARCHAR(100), `buybox_order` INTEGER NULL (CHECK NULL veya > 0), `buybox_price`, `second_price`, `third_price` DECIMAL(12,2) NULL (CHECK NULL veya > 0), `has_multiple_seller` BOOLEAN NULL, `checked_at` TIMESTAMPTZ, `created_at`, `updated_at` (DEFAULT CURRENT_TIMESTAMP; Prisma'da `@default(now()) @updatedAt`).
   - UNIQUE (`tenant_id`, `channel_account_id`, `variant_id`); index (`tenant_id`, `company_id`, `buybox_order`).
   - FK: tenant, (tenant, company), (tenant, company, channel_account), varyant için mevcut bileşik unique'e göre. ON DELETE RESTRICT. `tm_app`: SELECT, INSERT, UPDATE.
2. **Adapter**: `listBuybox(credentials, barcodes)` + dışa açık `parseBuyboxInfo(body, requestedBarcodes)`. 1–10 barkod dışında `SYNC_INVALID_PAYLOAD`. İstenmeyen barkodlu, bozuk veya tekrar eden kayıt `invalid` sayılır ve atılır. Fiyat > 0 ve kolon sınırında; sıra pozitif tam sayı; aksi `null`.
3. **ExternalRefsRepository**: hesabın bağlı varyantlarını sayfalı veren metot `linkedPage(channelAccountId, entityType, afterId, limit)` (`localId` dolu, `id` artan).
4. **Modül** `backend/src/channel-buybox/` (tablonun tek sahibi): `upsertMany(owner, items)`; `GET /channel-buybox?status=&page=&per_page=&company_id=`, izin `products:read`, `companyScope`, yalnız aktif ve silinmemiş hesap ile silinmemiş varyant/ürün.
   - Durum (`status`), yalnız `buybox_order` üzerinden: `WON` (= 1), `LOST` (> 1), `UNKNOWN` (null).
   - Satır: `id, channel, companyId, variantId, sku, productName, barcode, status, order, buyboxPrice, secondPrice, thirdPrice, hasMultipleSeller, ourPrice, checkedAt`. `ourPrice` = varyantın `trendyol` kanal fiyatı, yoksa `null`; `ProductsService.channelPrices` ve ürün modülünün mevcut okuma metotlarıyla (başka modülün tablosuna doğrudan erişme; metot yoksa ürün modülüne küçük bir okuma metodu ekle).
   - Para alanları string (iki ondalık). `meta`: `{ page, per_page, total, won, lost, unknown, lastCheckedAt }`; sayılar süzgeçten ve sayfadan bağımsız.
   - Sıra: LOST, UNKNOWN, WON; sonra `checkedAt` desc, `id`.
5. **Sync** `trendyol.buybox.pull`: yükü yok (`{}`), bağlı varyantları 10'arlı gönderir, her çağrıdan önce `ctx.takeRate()` (transaction dışında), `usesLiveApi: true`, canlı çağrı kapalıysa hiç istek yok. En çok 5000 varyant; aşılırsa işlenenleri yazdıktan sonra `CHANNEL_PAGE_LIMIT`. Yanıtta dönmeyen barkod `skipped`; eski satırı değiştirilmez.
6. **Uç** `POST .../trendyol/buybox-pull` (`MANAGE` + firmada `products:write`, dakikalık idempotency anahtarı).
7. `test/helpers.ts` silme listesi (`channel_accounts` ve `product_variants` satırlarından önce) ve `db-privileges.e2e-spec.ts` listesi.
8. Yorum düzeltmesi: `frontend/src/server/bff-routes.ts` ve `frontend/src/services/channel-questions.ts` içindeki soru çekme yorumlarında "1–30 / varsayılan 14" → "1–60 / varsayılan 30".

## Frontend

1. BFF izin listesi + testi: `GET channel-buybox` (`status`, `page`, `per_page`, `company_id`), `POST .../trendyol/buybox-pull`.
2. `services/channel-buybox.ts` + testi. `services/storefront.ts` ve testi SİLİNMEZ; içindeki tüm mock ve kullanılmayan dışa aktarımlar kaldırılır; dosya boş kalıyorsa raporda belirt.
3. `buybox/page.tsx`: "Örnek veri" notu, uydurma sağlık skoru kartları ve koruma düğmesi kalkar. Yerine gerçek sayılar (Kazanan, Kaybedilen, Bilinmiyor, Son kontrol), durum süzgeci, sayfalama (sayfa kırpma soru ekranındaki gibi), yükleniyor/hata/boş durum. Bizim fiyat, Buybox fiyatı ve ikisi de varsa farkı. Boş durum: verinin Entegrasyonlar sayfasından çekildiğini söyle. Not: "Fiyat otomatik değiştirilmez." Başlık "Buybox Takibi".
4. Entegrasyonlar'da "Buybox'ı oku" düğmesi ve `trendyol.buybox.pull` etiketi.

## Testler

- Parser: geçerli, eksik alan, sıfır/negatif/dev sayı, istenmeyen ve tekrar eden barkod, boş yanıt, bozuk gövde.
- Sync: 10'arlı bölme, hız sınırı, canlı kapalı, yanlış kanal, üst sınır, dönmeyen barkod.
- e2e: tenant ve firma izolasyonu, 401/403, sayılar, süzgeç, sıra, pasif/silinmiş hesap, tekrar upsert; sahte Trendyol sunucusuyla uçtan uca çekme (gövde ≤ 10 barkod, kimlik bilgisi yanıtta yok, 403).

## Doküman

`docs/API_DOCUMENTATION.md`, `docs/DATABASE.md` kısa bölüm. Bitince değişen dosyaları Türkçe listele.
