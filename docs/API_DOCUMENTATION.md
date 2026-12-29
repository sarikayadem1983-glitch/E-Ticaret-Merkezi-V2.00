# API Dokümantasyonu

> Bu doküman API standartlarını tanımlar; endpoint'ler geliştirildikçe eklenir.

## Temel

- Taban yol: `/api/v1`
- Biçim: JSON, UTF-8
- Kimlik doğrulama: `Authorization: Bearer <token>`

## Yanıt Biçimi

Başarılı:

```json
{
  "data": {},
  "meta": {}
}
```

Hata:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Açıklama",
    "details": []
  }
}
```

## HTTP Durum Kodları

| Kod | Anlam |
|---|---|
| 200 | Başarılı |
| 201 | Oluşturuldu |
| 204 | İçerik yok |
| 400 | Geçersiz istek |
| 401 | Kimlik doğrulanmadı |
| 403 | Yetki yok |
| 404 | Bulunamadı |
| 409 | Çakışma (tekil alan, kullanımda olan kayıt, eşzamanlı değişiklik) |
| 422 | Doğrulama hatası |
| 500 | Sunucu hatası |

## Sayfalama

Sorgu: `?page=1&per_page=20`

```json
"meta": { "page": 1, "per_page": 20, "total": 135 }
```

## Planlanan Endpoint Grupları

| Grup | Yol |
|---|---|
| Kimlik | `/api/v1/auth` |
| Ürünler | `/api/v1/products` |
| Stok | `/api/v1/inventory` |
| Siparişler | `/api/v1/orders` |
| Kanallar | `/api/v1/channels` |
| Müşteriler | `/api/v1/customers` |
| Raporlar | `/api/v1/reports` |

## Endpoint Şablonu

```
### METHOD /api/v1/<yol>
Açıklama:
Yetki:
İstek:
Yanıt:
Hatalar:
```

## Endpoint'ler

### GET /api/v1/health
Açıklama: Uygulamanın, veritabanı bağlantısının ve kuyruk Redis'inin durumunu döner.
Yetki: Yok (herkese açık)
İstek: —
Yanıt: `200` `{ "data": { "status": "ok", "database": "up", "queue": "up" } }`. `queue` Redis'e ulaşılamıyorsa `"down"` olur; bu durumda yanıt yine `200`'dür (API çalışmaya devam eder, arka plan işleri bekler). İzleme `queue: "down"` için ayrıca alarm vermelidir.
Hatalar: `503` veritabanına ulaşılamıyor

### POST /api/v1/auth/register
Açıklama: Yeni tenant (mağaza) ve sahibini oluşturur. Sahibe `owner` rolü (`*` izni) verilir.
Yetki: Yok (herkese açık)
İstek: `{ "tenantName": "Örnek Mağaza", "tenantSlug": "ornek-magaza", "name": "Ad Soyad", "email": "a@b.com", "password": "en az 8 karakter" }`
Yanıt: `201` `{ "data": { "accessToken": "...", "refreshToken": "...", "expiresIn": 900 } }`
Hatalar: `409` email veya slug kullanımda, `422` doğrulama hatası, `429` `TOO_MANY_REQUESTS` (+ `Retry-After`), `503` hız sınırı servisi erişilemiyor (bkz. SECURITY.md §3)

### POST /api/v1/auth/login
Açıklama: Email + şifre ile giriş.
Yetki: Yok (herkese açık)
İstek: `{ "email": "a@b.com", "password": "..." }`
Yanıt: `200` register ile aynı
Hatalar: `401` `INVALID_CREDENTIALS` (kullanıcı yok, şifre yanlış, kullanıcı pasif veya silinmiş, üyelik veya tenant pasif — gövde birebir aynı, ayrım yapılmaz), `422`, `429` `TOO_MANY_REQUESTS` (+ `Retry-After`), `503` hız sınırı servisi erişilemiyor (bkz. SECURITY.md §3)

### POST /api/v1/auth/refresh
Açıklama: Refresh token'ı döndürür (rotation). Eski token geçersiz olur.
Yetki: Yok (refresh token gövdede)
İstek: `{ "refreshToken": "..." }`
Yanıt: `200` register ile aynı
Hatalar: `401` `INVALID_REFRESH_TOKEN` (yok, süresi dolmuş, iptal edilmiş — iptal edilmiş token kullanılırsa kullanıcının tüm mağazalardaki refresh token'ları iptal edilir ve açık access token'ları hemen `TOKEN_STALE` olur, etkilenen her mağazaya `TOKEN_REUSE_DETECTED` audit kaydı yazılır; kullanıcı pasif veya silinmişse gönderilen token iptal edilir, aynı gövde döner ve tekrar kullanım alarmı tetiklenmez), `422`, `429` `TOO_MANY_REQUESTS` (+ `Retry-After`), `500` tekrar kullanımda oturumlar iptal edilemezse (token üretilmez), `503` hız sınırı servisi erişilemiyor (bkz. SECURITY.md §3)

### POST /api/v1/auth/logout
Açıklama: Verilen refresh token'ı iptal eder.
Yetki: Bearer token
İstek: `{ "refreshToken": "..." }`
Yanıt: `204`
Hatalar: `401`, `422`

### GET /api/v1/auth/me
Açıklama: Oturumdaki kullanıcı.
Yetki: Bearer token
Yanıt: `200` `{ "data": { "id": "...", "tenantId": "...", "name": "...", "email": "...", "tenant": { "id": "...", "name": "...", "slug": "..." }, "permissions": ["*"] } }`
Hatalar: `401`

### GET /api/v1/auth/memberships
Açıklama: Kullanıcının aktif üyeliği olan aktif mağazaları (mağaza adına göre sıralı). `current`, token'ın ait olduğu mağazadır. Pasif üyelik ve pasif mağaza listelenmez.
Yetki: Bearer token (izin gerekmez)
Yanıt: `200` `{ "data": [ { "tenantId": "...", "name": "...", "slug": "...", "current": true } ] }`
Hatalar: `401`
BFF: `GET /api/bff/auth/memberships`

### POST /api/v1/auth/switch-tenant
Açıklama: Oturumu başka bir mağazaya taşır. Gönderilen refresh token çağıranın, mevcut mağazadaki aktif token'ı olmalıdır; iptal edilir ve hedef üyelik için yeni token çifti üretilir. `tid`, `perms`, `ver` yalnızca hedef üyelikten hesaplanır. `last_tenant_id` hedef mağaza olur. Eski mağazadaki üyeliğin `auth_version`'ı artırılır: eski mağazanın access token'ı sonraki istekte `401 TOKEN_STALE` alır. Her iki mağazaya `TENANT_SWITCH` audit kaydı yazılır (`after: { fromTenantId, toTenantId }`, token içermez).
Yetki: Bearer token
İstek: `{ "tenantId": "<uuid>", "refreshToken": "..." }`
Yanıt: `200` register ile aynı (`TokenPair`)
Hatalar: `401` `INVALID_REFRESH_TOKEN` (token yok, iptal edilmiş, süresi dolmuş, başka kullanıcının/mağazanın), `404` `TENANT_NOT_FOUND` (hedefte aktif üyelik yok, üyelik pasif, mağaza pasif veya yok — ayrım yapılmaz; token üretilmez, mevcut oturum geçerli kalır; üyelik satırı işlem içinde `FOR SHARE` ile yeniden okunur, eş zamanlı pasife alma da `404` verir), `422` (geçersiz gövde veya hedef zaten mevcut mağaza; token döndürülmez, audit yazılmaz)

### POST /api/v1/auth/switch-tenant/abort
Açıklama: Yalnızca BFF kullanır. `switch-tenant` başarılı olduktan sonra BFF yeni oturumu saklayamazsa (ör. Redis hatası) değişikliği geri alır, böylece eski oturum çalışmaya devam eder ve tekrar kullanım alarmı (`TOKEN_REUSE_DETECTED`) tetiklenmez (INF-18). Tek transaction'da: yeni (hedef mağaza) refresh token halefsiz iptal edilir, eski token'ın iptali ve `replaced_by_id`'si temizlenir. `last_tenant_id` eski mağazaya döner. Eski mağazadaki `auth_version` artışı geri alınmaz: eski access token bir kez `TOKEN_STALE` alır, eski refresh token ile yenilenir. Her iki mağazaya `TENANT_SWITCH` audit kaydı yazılır (`after: { fromTenantId, toTenantId, aborted: true }`).
Koşullar (hepsi): iki token da var ve aynı kullanıcının; eski token'ın halefi tam olarak yeni token; yeni token hiç kullanılmamış (iptal edilmemiş, halefi yok) ve en fazla 60 sn önce üretilmiş; iki token'ın da süresi dolmamış.
Yetki: Yok (`@Public`). İki refresh token'a birden sahip olmak gerekir. Redis kullanmaz ve rate limit uygulanmaz: geri alma tam Redis kesintisinde gerekir; token'lar 384 bit rastgeledir.
İstek: `{ "refreshToken": "<yeni>", "previousRefreshToken": "<eski>" }`
Yanıt: `204`
Hatalar: `401` `INVALID_REFRESH_TOKEN` (koşullardan biri sağlanmıyor; hiçbir şey değişmez, tekrar kullanım alarmı verilmez), `422` (geçersiz gövde)

### BFF: POST /api/session/tenant
Açıklama: Tarayıcının mağaza değiştirme çağrısı. CSRF kontrolü (§5 SECURITY.md) uygulanır. Backend `switch-tenant` başarılıysa yeni token'lar her zaman yeni oturum kimliğiyle saklanır (kimlik `auth/me`'den, o başarısızsa access token'ın `sub`/`tid` claim'lerinden), eski oturum kimliği silinir (eski refresh token backend'de iptal edildiği için asla kullanımda kalmaz; silme başarısız olursa kayıt TTL ile düşer), yeni oturum kimliği cookie olarak verilir, seçili firma sıfırlanır; mutlak oturum süresi ilk girişten saymaya devam eder.
İstek: `{ "tenantId": "<uuid>" }`
Yanıt: `204` (gövde yok, token dönmez)
Hatalar: `401` (oturum yok; veya yeni oturum kurulamadı — eski oturum silinir), `403` (CSRF), `404` (backend'den aynen; oturum değişmez), `415`, `422`, `503` (aynı oturumda token yenileme sürüyor, `Retry-After: 1`; veya oturum deposu (Redis) hatası. Hata backend değişikliğinden sonra yeni oturum yazılmadan olursa BFF `switch-tenant/abort` ile değişikliği geri alır: eski oturum ve cookie aynen kalır, tekrar kullanım alarmı oluşmaz; geri alma da başarısızsa cookie silinir ve kullanıcı yeniden giriş yapar)

### GET /api/v1/plan (SUB-01)

Yetki: `users:manage` (kiracı geneli kullanım sayıları içerir)
İstek: —
Yanıt: `200` `{ "data": { "plan": "free", "name": "Deneme", "limits": { "companies": 1, "channelAccounts": 1, "products": 100, "users": 2 }, "usage": { "companies": 1, "channelAccounts": 0, "products": 12, "users": 1 } } }`. Limit `null` = sınırsız. Kullanım: aktif firmalar, aktif ve silinmemiş kanal hesapları, silinmemiş ürünler, aktif üyelikler. Plan kataloğu kodda (`backend/src/plans/plans.catalog.ts`); `tenants.plan` kataloğta yoksa `free` limitleri uygulanır. Limitler SUB-04 ile uygulanır: firma oluşturma/aktifleştirme, pazaryeri hesabı oluşturma/aktifleştirme, ürün oluşturma (elle, CSV içe aktarma, Trendyol'dan içe aktarma) ve kullanıcı koltuğu (davet oluşturma, süresi dolmuş daveti yeniden gönderme, üyeyi aktifleştirme; koltuk = aktif üye + bekleyen süresi dolmamış davet) limiti aşarsa `403` `{ "error": { "code": "PLAN_LIMIT_REACHED", "message": "...", "details": [{ "resource": "products", "limit": 100, "current": 100, "adding": 1 }] } }`. Limit mevcut kayıtları silmez; yalnız eklemeyi durdurur. Sayım ve ekleme aynı işlemdedir ama kilitsizdir: eşzamanlı iki ekleme limiti 1 aşabilir (yumuşak limit).
Plan değişikliği: API yok (ödeme SUB-02 ile gelecek). Operatör: `QUEUE_WORKERS=false node dist/plans/set-plan.cli.js <tenantId> <plan> "<neden>"`; değişiklik `UPDATE` audit kaydıyla (modül `plans`, varlık `Tenant`, önce/sonra plan, neden, kaynak `operator-cli`) aynı işlemde yazılır.

### GET /api/v1/companies
Açıklama: Firmalar, unvana göre sıralı. `companies:all` izni olmayan kullanıcı yalnızca atandığı firmaları görür.
Yetki: Bearer token + `companies:read`
İstek (sorgu): `page` (varsayılan 1), `per_page` (varsayılan 20, en çok 100), `search` (unvan içinde veya vergi numarası başında), `status` (`active` | `inactive` | `all`, varsayılan `all`)
Yanıt: `200` `{ "data": [Company], "meta": { "page": 1, "per_page": 20, "total": 3 } }`
Hatalar: `401`, `403`, `422`

`Company`: `{ "id", "legalName", "taxNumber", "taxOffice", "addressLine", "district", "city", "postalCode", "country", "phone", "email", "eInvoiceEnabled", "eInvoiceAlias", "isActive", "createdAt", "updatedAt" }`

### GET /api/v1/companies/summary
Açıklama: Erişilebilen firma sayıları (dashboard).
Yetki: Bearer token + `companies:read`
Yanıt: `200` `{ "data": { "total": 3, "active": 2, "inactive": 1 } }`

### GET /api/v1/companies/:id
Yetki: Bearer token + `companies:read`
Yanıt: `200` `{ "data": Company }`
Hatalar: `404` firma yok, başka tenant'a ait veya kullanıcının erişimi yok (ayrım yapılmaz)

### POST /api/v1/companies
Açıklama: Firma oluşturur. Audit Log'a `CREATE` yazılır.
Yetki: Bearer token + `companies:write` + `companies:all`
İstek: `{ "legalName", "taxNumber", "taxOffice", "addressLine", "district", "city", "postalCode"?, "phone"?, "email"?, "eInvoiceEnabled"?, "eInvoiceAlias"? }`. `taxNumber`: kontrol hanesi doğru 10 haneli VKN veya 11 haneli TCKN. Boş metin `null` sayılır.
Yanıt: `201` `{ "data": Company }`
Hatalar: `409` `CONFLICT` vergi numarası bu tenant'ta kayıtlı, `422`

### PATCH /api/v1/companies/:id
Açıklama: Firmayı günceller (yalnızca gönderilen alanlar). Vergi numarası değiştirilemez. Audit Log'a değişen alanlarla `UPDATE` yazılır.
Yetki: Bearer token + `companies:write`
Yanıt: `200` `{ "data": Company }`
Hatalar: `404`, `422`

### POST /api/v1/companies/:id/deactivate · POST /api/v1/companies/:id/activate
Açıklama: Firmayı pasife alır / yeniden aktifleştirir. Firma silinmez. Audit Log'a `UPDATE` (`isActive`) yazılır.
Yetki: Bearer token + `companies:write`
Yanıt: `200` `{ "data": Company }`
Hatalar: `404`

### Katalog (CAT-02)
Kategori ve marka tenant geneli, ürün ve varyant bir firmaya aittir. Silme her zaman soft-delete'tir (`deleted_at`); silinen kayıt listelenmez ve `404` döner. Tüm yazmalar Audit Log'a `module: "catalog"` ile yazılır (`entityType`: `Category`, `Brand`, `Product`, `ProductVariant`; `CREATE` / `UPDATE` (değişen alanlar) / `DELETE`). Yazmalar `SERIALIZABLE` transaction'da çalışır; eşzamanlı çakışan bir yazma `409 CONCURRENT_UPDATE` alır, istemci tekrar dener.

Yetki kararı: kategori ve marka **okuma** `products:read` (Owner, Admin, Operasyon, Muhasebe, Görüntüleyici). **Yazma** `products:write` + `companies:all` (yalnızca mağaza rolü: Owner, Admin), çünkü tüm firmalar bu listeyi paylaşır; firma rolü (Operasyon) kategori/marka değiştiremez (`403`). Bu izin servis tarafında veritabanından da yeniden okunur. Ürün işlemlerinde guard JWT'deki modül iznini (`products:read` / `products:write`) kontrol eder; servis kullanıcının **ürünün firmasındaki** rolünü veritabanından okur: rol yoksa `404` (ürünün varlığı açığa çıkmaz), rol iznin dışındaysa `403`. `companies:all` olan mağaza rolü tüm firmaların ürünlerini görür; diğerleri yalnızca `products:read` veren rolün olduğu firmaları.

`Category`: `{ "id", "parentId", "name", "slug", "createdAt", "updatedAt" }`
`Brand`: `{ "id", "name", "createdAt", "updatedAt" }`
`Variant`: `{ "id", "productId", "sku", "barcode", "createdAt", "updatedAt" }`
`Product`: `{ "id", "companyId", "categoryId", "brandId", "name", "titleSuffix" (string | null, kural motoru geri alınabilir başlık eki; elle ürün güncellemesinden etkilenmez), "description", "status" ("draft" | "active" | "archived"), "createdAt", "updatedAt", "variants": [Variant] }` (yalnızca silinmemiş varyantlar, oluşturulma sırasına göre)

### GET /api/v1/categories · GET /api/v1/brands
Açıklama: Silinmemiş kategoriler / markalar, ada göre sıralı.
Yetki: Bearer token + `products:read`
İstek (sorgu): `page` (varsayılan 1), `per_page` (varsayılan 20, en çok 100), `search` (kategori: ad içinde veya slug başında; marka: ad içinde, büyük/küçük harf duyarsız)
Yanıt: `200` `{ "data": [Category | Brand], "meta": { "page", "per_page", "total" } }`
Hatalar: `401`, `403`, `422`

### GET /api/v1/categories/:id · GET /api/v1/brands/:id
Yetki: Bearer token + `products:read`
Yanıt: `200` `{ "data": Category | Brand }`
Hatalar: `404` yok, silinmiş veya başka tenant'a ait (ayrım yapılmaz)

### POST /api/v1/categories
Açıklama: Kategori oluşturur. Audit `CREATE`.
Yetki: Bearer token + `products:write` + `companies:all`
İstek: `{ "name" (1–150), "slug" (en çok 160, `^[a-z0-9]+(-[a-z0-9]+)*$`), "parentId"? (UUID veya `null` = kök) }`
Yanıt: `201` `{ "data": Category }`
Hatalar: `403`, `409 CATEGORY_SLUG_TAKEN` (slug silinmemiş bir kategoride kullanılıyor; silinen kategorinin slug'ı yeniden kullanılabilir), `422 CATEGORY_UNAVAILABLE` (üst kategori yok veya silinmiş), `422`

### PATCH /api/v1/categories/:id
Açıklama: Ad, slug veya üst kategoriyi değiştirir (yalnızca gönderilen alanlar; `parentId: null` köke taşır). Audit `UPDATE`.
Yetki: Bearer token + `products:write` + `companies:all`
Yanıt: `200` `{ "data": Category }`
Hatalar: `403`, `404`, `409 CATEGORY_SLUG_TAKEN`, `422 CATEGORY_CYCLE` (kategori kendisinin veya bir alt kategorisinin altına taşınamaz; A→B→A dahil), `422 CATEGORY_UNAVAILABLE`, `422`

### DELETE /api/v1/categories/:id
Açıklama: Soft-delete. Audit `DELETE`.
Yetki: Bearer token + `products:write` + `companies:all`
Yanıt: `204`
Hatalar: `403`, `404`, `409 CATEGORY_IN_USE` (silinmemiş alt kategori veya ürün var)

### POST /api/v1/brands · PATCH /api/v1/brands/:id
Açıklama: Marka oluşturur / adını değiştirir. Audit `CREATE` / `UPDATE`.
Yetki: Bearer token + `products:write` + `companies:all`
İstek: `{ "name" (1–150, baş/son boşluk kırpılır) }`
Yanıt: `201` / `200` `{ "data": Brand }`
Hatalar: `403`, `404` (PATCH), `409 BRAND_NAME_TAKEN` (aynı ad büyük/küçük harf duyarsız silinmemiş bir markada var), `422`

### DELETE /api/v1/brands/:id
Açıklama: Soft-delete. Audit `DELETE`.
Yetki: Bearer token + `products:write` + `companies:all`
Yanıt: `204`
Hatalar: `403`, `404`, `409 BRAND_IN_USE` (silinmemiş ürün bağlı)

### GET /api/v1/products
Açıklama: Erişilebilen firmaların silinmemiş ürünleri, yeniden eskiye.
Yetki: Bearer token + `products:read`
İstek (sorgu): `page` (varsayılan 1), `per_page` (varsayılan 20, en çok 100), `company_id`, `status` (`draft` | `active` | `archived`; yoksa hepsi), `category_id`, `brand_id`, `search` (ürün adı içinde (büyük/küçük harf duyarsız) veya silinmemiş bir varyantın SKU'su / barkodu başında (duyarlı))
Yanıt: `200` `{ "data": [Product], "meta": { "page", "per_page", "total" } }`. Erişimi olmayan bir `company_id` boş liste döner.
Hatalar: `401`, `403`, `422`

### GET /api/v1/products/:id
Yetki: Bearer token + `products:read` + ürünün firmasında `products:read` veren rol
Yanıt: `200` `{ "data": Product }`
Hatalar: `404` yok, silinmiş, başka tenant'a ait veya firmada rol yok (ayrım yapılmaz)

### POST /api/v1/products
Açıklama: Ürünü en az bir varyantla oluşturur. Audit: ürün ve her varyant için `CREATE`.
Yetki: Bearer token + `products:write` + firmada `products:write` veren rol
İstek: `{ "companyId", "name" (1–250), "description"?, "status"? (varsayılan `draft`), "categoryId"?, "brandId"?, "variants": [ { "sku" (1–100), "barcode"? (en çok 50) } ] (1–100 adet) }`. Baş/son boşluk kırpılır; boş barkod `null` sayılır.
Yanıt: `201` `{ "data": Product }`
Hatalar: `403`, `404` (firma yok veya firmada rol yok), `409 COMPANY_INACTIVE` (firma pasif), `409 SKU_TAKEN` / `409 BARCODE_TAKEN` (tenant içinde, tüm firmalarda ve **silinen varyantlar dahil** kullanılmış; aynı istekte tekrar eden SKU/barkod da), `422 CATEGORY_UNAVAILABLE` / `422 BRAND_UNAVAILABLE` (yok veya silinmiş), `422`

### PATCH /api/v1/products/:id
Açıklama: `name`, `description`, `status`, `categoryId`, `brandId` (yalnızca gönderilenler; `null` bağlantıyı kaldırır). Firma değiştirilemez. Arşivleme: `{ "status": "archived" }`. Audit `UPDATE`.
Yetki: Bearer token + `products:write` + firmada `products:write`
Yanıt: `200` `{ "data": Product }`
Hatalar: `403`, `404`, `409 COMPANY_INACTIVE` (firma pasif), `422 CATEGORY_UNAVAILABLE` / `BRAND_UNAVAILABLE`, `422`

### DELETE /api/v1/products/:id
Açıklama: Ürünü ve silinmemiş varyantlarını soft-delete eder. SKU ve barkodlar yeniden kullanılamaz. Audit: her varyant ve ürün için `DELETE`.
Yetki: Bearer token + `products:write` + firmada `products:write`
Yanıt: `204`
Hatalar: `403`, `404`, `409 COMPANY_INACTIVE` (firma pasif)

### POST /api/v1/products/:id/variants
Açıklama: Varyant ekler. Audit `CREATE`.
Yetki: Bearer token + `products:write` + firmada `products:write`
İstek: `{ "sku", "barcode"? }`
Yanıt: `201` `{ "data": Variant }`
Hatalar: `403`, `404`, `409 COMPANY_INACTIVE` (firma pasif), `409 SKU_TAKEN` / `BARCODE_TAKEN`, `422`

### PATCH /api/v1/products/:id/variants/:variantId
Açıklama: SKU veya barkodu değiştirir (`barcode: null` kaldırır). Eski değer silinen varyantlarınki gibi rezerve kalmaz. Audit `UPDATE`.
Yetki: Bearer token + `products:write` + firmada `products:write`
Yanıt: `200` `{ "data": Variant }`
Hatalar: `403`, `404` (ürün veya varyant), `409 COMPANY_INACTIVE` (firma pasif), `409 SKU_TAKEN` / `BARCODE_TAKEN`, `422`

### DELETE /api/v1/products/:id/variants/:variantId
Açıklama: Varyantı soft-delete eder. Audit `DELETE`.
Yetki: Bearer token + `products:write` + firmada `products:write`
Yanıt: `204`
Hatalar: `403`, `404`, `409 COMPANY_INACTIVE` (firma pasif), `409 LAST_VARIANT` (ürünün son varyantı; ürünü silin veya arşivleyin)

### Varyant özellikleri (CAT-03)
Özellik (`Attribute`: renk, beden…) ve değerleri tenant genelidir; okuma `products:read`, yazma kategori/marka gibi `products:write` + `companies:all` (Owner, Admin). Audit `entityType`: `Attribute`, `AttributeValue`; varyantın özellik değişikliği `ProductVariant` `UPDATE` kaydında `attributes` alanıyla görünür.

`Attribute`: `{ "id", "name", "values": [ { "id", "value", "sortOrder" } ], "createdAt", "updatedAt" }` (değerler `sortOrder`, sonra `value` sırasıyla; silinenler yok).
`Variant` ek alanı: `"attributes": [ { "attributeId", "attributeName", "valueId", "value" } ]` (özellik adına göre sıralı).

### GET /api/v1/attributes · GET /api/v1/attributes/:id
Yetki: Bearer token + `products:read`
İstek (sorgu, liste): `page`, `per_page` (en çok 100), `search` (ad içinde, büyük/küçük harf duyarsız)
Yanıt: `200` `{ "data": [Attribute], "meta" }` · `{ "data": Attribute }`
Hatalar: `401`, `403`, `404`

### POST /api/v1/attributes · PATCH /api/v1/attributes/:id
İstek: `{ "name" (1–100), "values"? (yalnızca POST; en çok 100 metin, 1–100 karakter) }` · PATCH `{ "name" }`
Yetki: Bearer token + `products:write` + `companies:all`
Yanıt: `201`/`200` `{ "data": Attribute }`
Hatalar: `403`, `404`, `409 ATTRIBUTE_NAME_TAKEN` (büyük/küçük harf duyarsız), `409 ATTRIBUTE_VALUE_TAKEN` (istekte tekrar eden değer), `422`

### DELETE /api/v1/attributes/:id
Açıklama: Soft-delete; değerleri de silinir. Yanıt `204`.
Hatalar: `403`, `404`, `409 ATTRIBUTE_IN_USE` (silinmemiş bir varyant bu özelliği taşıyor)

### POST /api/v1/attributes/:id/values · PATCH /api/v1/attributes/:id/values/:valueId · DELETE …/values/:valueId
İstek: `{ "value" (1–100), "sortOrder"? (0–10000) }` (PATCH'te ikisi de isteğe bağlı)
Yanıt: `201`/`200` `{ "data": Attribute }` (güncel özellik) · DELETE `204`
Hatalar: `403`, `404` (özellik veya değer), `409 ATTRIBUTE_VALUE_TAKEN`, `409 ATTRIBUTE_VALUE_IN_USE` (silme; silinmemiş varyant kullanıyor), `422`

### Varyantlarda özellik
`POST /products` (her varyantta) ve `POST /products/:id/variants` isteğine `"attributes"?: [ { "attributeId", "valueId" } ]` (en çok 5, her özellik bir kez) eklenir. `PATCH …/variants/:variantId` aynı alanı alır: listelenen eksenlerin değeri eklenir veya değiştirilir, listelenmeyen eksenler aynen kalır (eksen kaldırma yok; yeni varyant oluşturup eskisini silin).
Ek hatalar: `422 ATTRIBUTE_UNAVAILABLE` (özellik/değer yok, silinmiş veya değer o özelliğe ait değil), `422 ATTRIBUTE_DUPLICATE` (aynı özellik iki kez), `409 VARIANT_COMBINATION_TAKEN` (ürünün silinmemiş başka bir varyantı aynı özellik-değer kümesini taşıyor; aynı istekteki varyantlar dahil).

### POST /api/v1/products/:id/variants/generate
Açıklama: Eksen değerlerinin kartezyen çarpımından varyant üretir. Ürünün silinmemiş varyantlarında zaten olan kombinasyonlar atlanır. SKU: `<skuPrefix>-<KOD1>-<KOD2>…`; kod değerin büyük harfe çevrilmiş, Türkçe karakterleri ASCII'ye indirgenmiş (`Ç→C, Ğ→G, İ/ı→I, Ö→O, Ş→S, Ü→U`), harf/rakam dışı karakterleri `-` olan ilk 20 karakteridir (ör. `TSHIRT-KIRMIZI-XL`). Barkod boş kalır. Tek transaction: bir SKU çakışırsa hiçbir varyant oluşmaz. Audit: her varyant için `CREATE`.
Yetki: Bearer token + `products:write` + firmada `products:write`
İstek: `{ "skuPrefix" (1–60), "axes": [ { "attributeId", "valueIds": [uuid] (1–50, tekrarsız) } ] (1–3 eksen, tekrarsız; çarpım en çok 100) }`
Yanıt: `201` `{ "data": { "created": [Variant], "skipped": <sayı> } }`
Hatalar: `403`, `404`, `409 COMPANY_INACTIVE`, `409 SKU_TAKEN` (üretilen bir SKU kullanılmış), `422 ATTRIBUTE_UNAVAILABLE`, `422 ATTRIBUTE_DUPLICATE`, `422 TOO_MANY_COMBINATIONS` (çarpım 100'den büyük), `422`

### Fiyat ve KDV (CAT-05)
Tutarlar ondalık **metin** olarak gönderilir ve döner (`"199.90"`); en çok 2 ondalık basamak, nokta ayırıcı; fazlası `422`. Fiyatlar KDV dahildir. Yuvarlama ve kurallar: `docs/DATABASE.md` "fiyat ve KDV".

`Product` ek alanı: `"vatRate": "20.00" | null`. `Variant` ek alanı: `"prices": [Price]` (kanal koduna göre, `list` önce).
`Price`: `{ "channel": "list" | "<kanal>", "amount": "199.90", "currency": "TRY", "netAmount": "166.58" | null, "vatAmount": "33.32" | null, "updatedAt" }` (`netAmount`/`vatAmount` ürünün `vatRate`'i yoksa `null`).

`POST /products` ve `PATCH /products/:id` isteğine `"vatRate"?: "0" | "1" | "10" | "20" | null` eklenir (başka değer `422`). `POST /products` içindeki her varyant ve `POST /products/:id/variants` isteği `"prices"?: [ { "channel", "amount", "currency" } ]` (en çok 20, kanal başına bir) alabilir.

### GET /api/v1/products/:id/variants/:variantId/cost

`products:write` ve firmada güncel yetki gerekir. `{ data: { amount: "12.50", currency: "TRY", updatedAt: "..." } }`; maliyet yoksa `data: null`. Genel ürün/varyant yanıtları maliyet alanlarını içermez. Elle girilen güncel KDV hariç birim alış maliyetidir; FIFO/tarihsel maliyet değildir.

### PUT /api/v1/products/:id/variants/:variantId/cost

Aynı yetki. `{ "amount": "12.50", "currency": "TRY" | "USD" | "EUR" }`. Amount ondalık string; 0–9999999999.99, en çok 2 ondalık. Hatalı veya ek alan 422. Pasif firma 409; erişilemeyen kaynak 404; firma rolünde yazma izni yoksa 403. Audit ve maliyet tek transaction, satış fiyatları değişmez. 200 → GET biçimi.

Audit maliyet tutarını/para birimini içermez; yalnızca işlemi yapan, zaman, varyant, kaydın varlığı ve değişen alan adlarını kaydeder. Tarihsel maliyet defteri değildir.

### PUT /api/v1/products/:id/variants/:variantId/prices/:channel
Açıklama: Varyantın o kanaldaki fiyatını yazar (yoksa oluşturur). `channel`: `list` (liste fiyatı) veya kanal kodu (`^[a-z0-9]+(-[a-z0-9]+)*$`, en çok 50). Audit: `entityType: "VariantPrice"`, `CREATE` veya `UPDATE` (`before`/`after` tutar ve para birimi).
Yetki: Bearer token + `products:write` + firmada `products:write`
İstek: `{ "amount": "199.90", "currency": "TRY" | "USD" | "EUR" }`
Yanıt: `200` `{ "data": Variant }`
Hatalar: `403`, `404` (ürün/varyant yok veya geçersiz kanal kodu), `409 COMPANY_INACTIVE`, `409 CONCURRENT_UPDATE`, `422` (tutar biçimi, para birimi)

### DELETE /api/v1/products/:id/variants/:variantId/prices/:channel
Açıklama: Fiyatı soft-delete eder. Audit `DELETE`. Yanıt `204`.
Hatalar: `403`, `404` (fiyat yok), `409 COMPANY_INACTIVE`

### GET /api/v1/audit-logs
Açıklama: Tenant'ın işlem geçmişi, yeniden eskiye.
Yetki: Bearer token + `audit:read`
İstek (sorgu): `page` (varsayılan 1), `per_page` (varsayılan 20, en çok 100), `action`, `module`, `entity_type`, `entity_id`, `actor_user_id`, `from`, `to` (ISO 8601)
Yanıt: `200` `{ "data": [ { "id", "action", "module", "entityType", "entityId", "actorUserId", "before", "after", "ipAddress", "userAgent", "createdAt" } ], "meta": { "page", "per_page", "total" } }`
Hatalar: `401`, `403`, `422`

### GET /api/v1/audit-logs/:id
Açıklama: Tek kayıt.
Yetki: Bearer token + `audit:read`
Yanıt: `200` `{ "data": { ... } }`
Hatalar: `401`, `403`, `404` (yok veya başka tenant'a ait — ayrım yapılmaz), `422` (geçersiz UUID)

Audit log kayıtlarını değiştiren veya silen endpoint yoktur.

### BFF: POST /api/invitations/lookup, POST /api/invitations/accept
Açıklama: Oturumsuz; `invitations/lookup` ve `invitations/accept`'i backend'e iletir (yalnızca `token` / `token`, `name`, `password`). Oturum başlatmaz; kabulden sonra kullanıcı giriş yapar. Kullanıcı yönetimi uç noktaları (`users`, `invitations`, `invitations/:id/revoke`) oturumlu `/api/bff/*` üzerinden çağrılır.
Hatalar: `400` (gövde JSON nesnesi değil), `403` `CSRF_REJECTED`, `413`, `415`; diğerleri backend'den aynen (`404 INVITATION_INVALID`, `429` + `Retry-After` vb.)

### GET /api/v1/users
Açıklama: Mevcut tenant'ın üyeleri (aktif ve pasif). Başka tenant'ın üyeleri hiç görünmez. Parola, hash veya token dönmez. `lastLoginAt` mevcut global hesabın son başarılı giriş zamanıdır (ISO 8601); hiç giriş yoksa `null`. Kaynak mağaza, IP ve oturum bilgisi içermez.
Yetki: Bearer token + `users:read`
Yanıt: `200` `{ "data": [ { "userId", "name", "email", "status": "active" | "inactive", "lastLoginAt": "<ISO 8601>" | null, "access": { "tenantRole": "owner" | "admin" } | { "companyRoles": [ { "companyId", "companyName", "roleKey" } ] } } ] }`
Hatalar: `401`, `403`

### GET /api/v1/users/:userId
Açıklama: Mevcut tenant'ın aktif veya pasif bir üyesinin detayı. Listeyle aynı sınırlı profil alanlarını ve yalnız mevcut tenant'taki erişimlerini döndürür. Global kullanıcı ID'sini bilmek başka tenant'ın profilini okumaya yetmez. BFF/UI bu backend diliminin kapsamında değildir.
Yetki: Bearer token + `users:read`; yetki hedef aranmadan önce kontrol edilir.
Yanıt: `200` `{ "data": { "userId", "name", "email", "status", "lastLoginAt", "access" } }` (alan biçimleri listeyle aynı).
Hatalar: `401`; `403 FORBIDDEN`; `404 NOT_FOUND` (olmayan veya başka tenant'ın kullanıcısı: aynı hata gövdesi); `422 VALIDATION_ERROR` (geçersiz UUID).

### PUT /api/v1/users/:userId/access
Açıklama: Üyenin erişiminin **tamamını** değiştirir. Tam olarak biri: `tenantRole: "admin"` (yalnızca Owner verir) veya `companyRoles` (Owner/Admin; en az bir firma, her firma bir kez, bu tenant'ın aktif firmaları). Owner'ın rolü ve erişimi değiştirilemez (sahiplik devri `POST /users/:userId/transfer-ownership`). Admin, Owner'a veya başka bir Admin'e dokunamaz; kimse kendi erişimini değiştiremez. İşlemi yapanın rolü veritabanından okunur. Değişiklik tek transaction'dadır; üyenin açık access token'ları bir sonraki istekte `TOKEN_STALE` alır. Audit: `ROLE_CHANGED` (tenant rolü önce/sonra), `COMPANY_ACCESS_CHANGED` (firma rolleri önce/sonra, eklenen/çıkarılan).
Yetki: Bearer token + `users:manage`
İstek: `{ "tenantRole": "admin" }` veya `{ "companyRoles": [ { "companyId": "<uuid>", "roleKey": "operations" | "accounting" | "viewer" } ] }`
Yanıt: `200` `{ "data": { "userId", "access": { ... } } }`
Hatalar: `400` `ROLE_REQUIRED` (ikisi birden veya hiçbiri), `COMPANY_REQUIRED`, `DUPLICATE_COMPANY`; `403` `FORBIDDEN`, `SELF_CHANGE`, `OWNER_IMMUTABLE` (hedef Owner), `ROLE_NOT_GRANTABLE` (Admin → Owner/Admin hedefi veya Admin rolü verme); `404` `NOT_FOUND` (üye yok veya başka tenant'ın — ayrım yapılmaz; firma yok, pasif veya başka tenant'ın); `422` (geçersiz UUID, `roleKey`)

### Sahiplik devri (USR-21)

`POST /api/v1/users/:userId/transfer-ownership` — yalnız Owner (`users:manage` + veritabanındaki rol). Gövde: `password` (zorunlu), `code` (2FA açıksa zorunlu; TOTP veya kurtarma kodu). Hedef bu mağazanın aktif üyesi olmalı. Tek transaction: hedef `owner`, devreden `admin` olur; ikisinin bu mağazadaki oturumları kapanır; iki `ROLE_CHANGED` audit kaydı. Hatalar: 403 `REAUTH_FAILED` / `TWO_FACTOR_CODE_REQUIRED` / `ROLE_NOT_GRANTABLE` / `SELF_CHANGE`, 404 üye yok, 409 `TARGET_NOT_ACTIVE`, 429 deneme sınırı. Başarılı yanıt: `{ userId, previousOwnerId }`.

### POST /api/v1/users/:userId/deactivate
### POST /api/v1/users/:userId/activate
Açıklama: Üyeliği bu tenant'ta pasife alır / aktifleştirir. Pasife alma rol ve firma atamalarını **korur**; üyenin bu tenant'taki oturumlarını bitirir (sonraki istek `401 SESSION_REVOKED`, bu tenant'taki refresh token'lar iptal). Kullanıcının diğer mağazalarına ve global hesabına dokunulmaz. Aktifleştirme atamaları geri getirir; eski refresh token'lar iptal kaldığından yeniden giriş gerekir. Aynı durumu tekrar istemek bir şey değiştirmez (`200`). Owner'ı yalnızca başka bir Owner pasife alır ve en az bir Owner aktif kalmalıdır; kontrol, Owner üyeliklerinin satır kilidinden sonra yapılır (eş zamanlı istekler de geçemez). Audit: `MEMBERSHIP_DEACTIVATED` / `MEMBERSHIP_ACTIVATED`.
Yetki: Bearer token + `users:manage`
Yanıt: `200` `{ "data": { "userId", "status": "inactive" | "active" } }`
Hatalar: `403` `FORBIDDEN` (izin yok veya aktör pasif; hedefin üyeliği açıklanmaz), `SELF_CHANGE`, `ROLE_NOT_GRANTABLE` (Admin → Owner/Admin); `404` `NOT_FOUND`; `409` `LAST_OWNER` (ek savunma; normalde oluşmaz — eş zamanlı istekte kaybeden `403` alır); `422` (geçersiz UUID)

### POST /api/v1/invitations
Açıklama: E-posta daveti oluşturur ve bağlantıyı gönderir. Tam olarak biri: `tenantRole: "admin"` (yalnızca Owner verebilir) veya `companyRoles` (Owner/Admin; en az bir firma, her firma bir kez, firmalar bu tenant'ın aktif firmaları). Davet edenin rolü veritabanından okunur (`canGrant`); Owner'a davet yoktur. Davet transaction'da kaydedilir (audit `INVITATION_CREATED`), e-posta commit'ten sonra gönderilir; gönderim başarısızsa davet `pending` kalır, `delivery: "failed"` döner (`send_attempts`, `last_send_error` güncellenir). Yanıt, e-postanın başka bir tenant'ta hesabı olup olmadığına göre değişmez.
Yetki: Bearer token + `users:invite`
İstek: `{ "email": "...", "tenantRole": "admin" }` veya `{ "email": "...", "companyRoles": [ { "companyId": "<uuid>", "roleKey": "operations" | "accounting" | "viewer" } ] }`
Yanıt: `201` `{ "data": { "id", "status": "pending", "delivery": "sent" | "failed", "replacesInactiveMembership": boolean } }` — `true`: kişinin bu mağazada pasif üyeliği var; kabulde üyelik yeniden açılır, eski rol ve firma erişimleri davettekilerle değiştirilir (USR-T10b)
Hatalar: `400` `ROLE_REQUIRED` (ikisi birden veya hiçbiri), `COMPANY_REQUIRED`, `DUPLICATE_COMPANY`; `403` `FORBIDDEN` (izin yok), `ROLE_NOT_GRANTABLE` (rolü veremez, ör. Admin → Admin); `404` `NOT_FOUND` (firma yok, pasif veya başka tenant'ın); `409` `ALREADY_MEMBER` (bu tenant'ta aktif üye), `INVITATION_PENDING` (bekleyen davet var, süresi dolmuş olsa da; yeniden gönder kullanılır); `422`

### GET /api/v1/invitations
Açıklama: Tenant'ın bekleyen davetleri (en yeni önce, en çok 500). Süresi dolmuşlar `status: "expired"` ile döner. Token veya hash dönmez. `?status=pending|expired|accepted|revoked` ile süzülür (USR-T10b); parametresiz istek bekleyen tüm davetleri döner, geçersiz değer `422`.
Yetki: Bearer token + `users:read`
Yanıt: `200` `{ "data": [ { "id", "email", "status": "pending" | "expired", "tenantRole", "companyRoles": [ { "companyId", "roleKey" } ], "invitedByUserId", "expiresAt", "lastSentAt", "sendAttempts", "lastSendError", "createdAt" } ] }`

### POST /api/v1/invitations/:id/resend
Açıklama: Yeni token üretir (eski bağlantı geçersiz olur), süreyi yeniden başlatır, e-postayı yeniden gönderir. Süresi dolmuş bekleyen bir daveti de canlandırır: yeni token ve şimdiden itibaren yeni `expiresAt` (`INVITATION_TTL_HOURS`). Audit `INVITATION_RESENT`. Çağıranın davetteki rolleri verebilmesi gerekir. Hız sınırları: aynı davet dakikada 1 kez; mağaza başına davet e-postası (oluşturma + yeniden gönderme) saatte 50; aşılınca `429`.
Yetki: Bearer token + `users:invite`
Yanıt: `200` `{ "data": { "id", "status": "pending", "delivery": "sent" | "failed" } }`
Hatalar: `403` `ROLE_NOT_GRANTABLE`, `404` `NOT_FOUND` (yok veya başka tenant'ın), `409` `INVITATION_NOT_PENDING`, `422` (geçersiz UUID), `429` (hız sınırı)

### POST /api/v1/invitations/:id/revoke
Açıklama: Daveti `revoked` yapar; bağlantı geçersiz olur. Audit `INVITATION_REVOKED`.
Yetki: Bearer token + `users:invite`
Yanıt: `200` `{ "data": { "id", "status": "revoked" } }`
Hatalar: `403` `ROLE_NOT_GRANTABLE`, `404` `NOT_FOUND`, `409` `INVITATION_NOT_PENDING`, `422`

### POST /api/v1/invitations/lookup
Açıklama: Herkese açık. Davet bağlantısının bilgileri. Token yalnızca gövdede gelir (`/invite/<token>` sayfası BFF üzerinden gönderir). `accountExists` yalnızca geçerli token sahibine (davet edilen e-posta kutusuna) gösterilir. Pasif firmalar özetten çıkar; hiç aktif firma kalmadıysa, davet eden artık aktif üye değilse veya mağaza pasifse davet geçersizdir (accept ile aynı karar).
Yetki: yok; IP başına 10/dk
İstek: `{ "token": "<43 karakter base64url>" }`
Yanıt: `200` `{ "data": { "tenantName", "inviterName", "roleSummary", "maskedEmail": "a***@ornek.com", "accountExists": false, "replacesInactiveMembership": false } }` (`replacesInactiveMembership` `true` ise kabul sayfası eski erişimin değişeceği uyarısını gösterir)
Hatalar: `404` `INVITATION_INVALID` (bilinmeyen, iptal, süresi dolmuş, kullanılmış; ayrım yapılmaz), `422`, `429`, `503` (hız sınırı Redis'i yok)

### POST /api/v1/invitations/accept
Açıklama: Herkese açık. Daveti kabul eder. Hesap yoksa `name` (2–100) ve `password` (8–128) ile global hesap açılır; hesap varsa `password` o hesabın şifresidir (yalnızca token yetmez). Tek transaction: davet koşullu olarak `accepted` yapılır (eş zamanlı ikinci kabul `404`), mağaza aktif mi, davet eden hâlâ aktif üye ve rolü verebiliyor mu, firmalar aktif mi (pasifler atlanır) yeniden kontrol edilir, üyelik ve rol/firma atamaları yazılır, `email_verified_at` doldurulur. Pasif üyelik varsa yeniden açılır, eski rol ve firma erişimleri silinip davettekiler yazılır, `auth_version` artırılır (audit `MEMBERSHIP_ACTIVATED`, USR-T10b). Bir adım başarısız olursa hiçbiri yazılmaz ve davet `pending` kalır. Audit: `INVITATION_ACCEPTED`, `MEMBERSHIP_CREATED`, `ROLE_CHANGED` (Admin) veya `COMPANY_ACCESS_CHANGED` (firma rolleri). **Token çifti dönmez, mağaza değiştirilmez**; kullanıcı normal login/switch-tenant akışını kullanır.
Yetki: yok; IP başına 10/dk
İstek: `{ "token": "...", "name"?: "...", "password": "..." }`
Yanıt: `200` `{ "data": { "tenantId", "tenantName" } }`
Hatalar: `401` `INVALID_CREDENTIALS` (mevcut hesabın şifresi yanlış veya hesap pasif; davet `pending` kalır; `/auth/login` ile aynı hesap/IP kilidine sayılır), `404` `INVITATION_INVALID`, `409` `ALREADY_MEMBER` / `ACCOUNT_EXISTS` (bu e-postayla az önce hesap açıldı; davet `pending`, mevcut hesap şifresiyle tekrar deneyin), `422`, `429` (IP sınırı veya login kilidi), `503`

### POST /api/v1/invitations/accept-as-current
Açıklama: USR-T10b. Oturum açık kullanıcı, kendi e-postasına gelen daveti şifre girmeden kabul eder (oturum hesabı kanıtlar). Kabul adımları ve audit `accept` ile aynıdır. Davet başka bir hesaba aitse reddedilir ve davet `pending` kalır. **Token çifti dönmez, mağaza değiştirilmez.** BFF: `POST /api/bff/invitations/accept-as-current`.
Yetki: Bearer token; IP başına 10/dk
İstek: `{ "token": "..." }`
Yanıt: `200` `{ "data": { "tenantId", "tenantName" } }`
Hatalar: `401` (oturum yok), `403` `INVITATION_OTHER_ACCOUNT`, `404` `INVITATION_INVALID`, `409` `ALREADY_MEMBER`, `422`, `429`, `503`

### Genel hata kodları
| Kod | HTTP | Anlam |
|---|---|---|
| `VALIDATION_ERROR` | 422 | Girdi doğrulanamadı; `details` alan hatalarını içerir |
| `UNAUTHORIZED` | 401 | Token yok veya geçersiz |
| `SESSION_REVOKED` | 401 | Token geçerli ama üyelik pasif/yok, mağaza pasif veya kullanıcı pasif/silinmiş; yeniden giriş gerekir |
| `TOKEN_STALE` | 401 | Token'ın `ver`'i üyeliğin `auth_version`'ından farklı (rol/mağaza değişti); refresh yapıp isteği tekrarlayın |
| `FORBIDDEN` | 403 | İzin yok |
| `CONFLICT` | 409 | Tekil alan çakışması |
| `SKU_TAKEN`, `BARCODE_TAKEN`, `CATEGORY_SLUG_TAKEN`, `BRAND_NAME_TAKEN` | 409 | Katalogda tekil alan çakışması (bkz. Katalog) |
| `COMPANY_INACTIVE` | 409 | Pasif firmanın ürün/varyantları yazılamaz; okuma çalışır. Rol/izin kontrolü önce yapılır (rol yok `404`, izin yok `403`) |
| `CATEGORY_IN_USE`, `BRAND_IN_USE`, `LAST_VARIANT`, `CONCURRENT_UPDATE` | 409 | Katalog kaydı silinemez veya aynı anda değiştirildi |
| `CATEGORY_CYCLE`, `CATEGORY_UNAVAILABLE`, `BRAND_UNAVAILABLE` | 422 | Kategori döngüsü; bağlanan kategori/marka yok veya silinmiş |
| `ATTRIBUTE_NAME_TAKEN`, `ATTRIBUTE_VALUE_TAKEN`, `ATTRIBUTE_IN_USE`, `ATTRIBUTE_VALUE_IN_USE`, `VARIANT_COMBINATION_TAKEN` | 409 | Varyant özelliği çakışması veya kullanımda (bkz. Varyant özellikleri) |
| `ATTRIBUTE_UNAVAILABLE`, `ATTRIBUTE_DUPLICATE`, `TOO_MANY_COMBINATIONS` | 422 | Özellik/değer yok veya silinmiş; aynı eksen iki kez; varyant üretiminde 100'den fazla kombinasyon |
| `TENANT_CONTEXT_MISSING` | 500 | Sorgu tenant bağlamı olmadan çalıştırıldı (geliştirici hatası) |
| `TENANT_VIOLATION` | 500 | Sorgu başka tenant'ın verisine dokunmaya çalıştı (geliştirici hatası) |

### Senkron logu (INT-02)

Yetki: `channels:manage` (kanal hesabıyla aynı). Başka tenant ya da firmanın hesabı/işi → 404.

#### GET /api/v1/companies/:companyId/channel-accounts/:accountId/sync-jobs

Sorgu: `status` (`queued|running|succeeded|failed`), `limit` (1–100, varsayılan 20), `cursor` (önceki yanıttaki `nextCursor`; başka hesaba ait imleç → 422 `INVALID_CURSOR`). Yeniden eskiye sıralı.

Yanıt `{ data: [{ id, kind, status, attempts, errorCode, errorMessage, stats, queuedAt, startedAt, finishedAt }], nextCursor }`. `payload` dönmez; `errorMessage` koddan üretilen Türkçe metindir.

#### POST /api/v1/companies/:companyId/channel-accounts/:accountId/sync-jobs/:syncJobId/retry

`failed` işler ile kuyruk işi artık var olmayan `queued`/`running` işler için 202. Kuyrukta bekleyen veya çalışan iş → 409 `SYNC_JOB_ACTIVE`. Durum değişimi tek koşullu UPDATE ile yapılır; eşzamanlı iki istekten biri 409 alır. Başarıyla bitmiş iş → 409 `SYNC_JOB_NOT_FAILED`; kuyruk erişilemezse 503 `SYNC_QUEUE_UNAVAILABLE`.

İş başlatma ucu yok: işler INT-TY-* modüllerinden `SyncService.start` ile başlatılır.

### Entegrasyon yönetimi (INT-03)

Yetki: `channels:manage` (mağaza sahibi, Admin).

#### GET /api/v1/channel-definitions

Kanal başına kimlik bilgisi alanları: `{ data: [{ code, name, credentialFields: [{ key, label, secret, maxLength }], connectionTest }] }`. Doğrulama desenleri ve sırlar dönmez.

#### POST /api/v1/companies/:companyId/channel-accounts/:id/test-connection

Kayıtlı kimlik bilgileriyle pazaryerine tek bir salt-okuma isteği gönderir (Trendyol: 1 ürünlük liste). Yanıt her zaman 200: `{ data: { ok, code, message } }`.

Kodlar: `OK`, `INVALID_CREDENTIALS`, `FORBIDDEN`, `UNAVAILABLE`, `UNKNOWN`, `ACCOUNT_INACTIVE`, `SYNC_LIVE_CALLS_DISABLED` (canlı çağrılar kapalıyken istek gönderilmez), `CHANNEL_RATE_LIMITED`, `NOT_SUPPORTED`.

Hesap başına dakikada en fazla 5 test yapılabilir (aşılırsa 429). Pazaryeri yanıt gövdesi okunmaz ve dönmez.

### Siparişler (ORD-02)

Yetki: `orders:read` (Owner, Admin, Operasyon, Muhasebe, Görüntüleyici), `orders:write` (Owner, Admin, Operasyon). Erişim, siparişin firmasındaki role göre her istekte veritabanından okunur: firmada rol yoksa 404, izin yoksa 403. Tutarlar her zaman ondalık metindir (`"199.90"`).

#### GET /api/v1/orders

Sorgu: `page`, `per_page` (≤ 100), `company_id`, `status`, `channel`, `search` (pazaryeri sipariş no, başından eşleşir). Yanıt `{ data: [order], meta: { page, per_page, total } }`; en yeni sipariş önce; kalemler listede dönmez.

`order`: `{ id, companyId, channel, channelAccountId, externalOrderNo, status, currency, subtotal, discountTotal, channelDiscountTotal, shippingTotal, total, orderedAt, cargoProvider, trackingNo, trackingUrl, invoiceHoldAt, invoiceHoldNote, suggestedCarrier, suggestedCarrierNote, createdAt, updatedAt }`. Kargo alanları (SHP-02) pazaryeri atayana kadar `null`; `trackingUrl` yalnızca `https://`. `invoiceHoldAt` / `invoiceHoldNote` kural motoru tarafından yerel fatura durdurması konulduğunda dolar (birlikte `null` veya birlikte dolu). `suggestedCarrier` / `suggestedCarrierNote` kural motoru tarafından yerel Trendyol kargo önerisi kaydedildiğinde dolar (birlikte `null` veya birlikte dolu; Trendyol'a otomatik yazılmaz).

#### GET /api/v1/orders/:id

`order` + `items: [{ id, variantId, externalLineId, sku, barcode, name, quantity, unitPrice, discount, vatRate, lineTotal }]` + `statusHistory: [{ id, fromStatus, toStatus, source, changedBy, changedAt }]`. `barcode`, kanalın bildirdiği fiziksel ürün barkodunun sipariş anı kopyasıdır (yoksa `null`). Müşteri kişisel verisi yok (CRM-01).

#### POST /api/v1/orders

Elle sipariş (`channel = "manual"`). Gövde: `{ companyId, currency (TRY|USD|EUR), orderedAt?, discountTotal?, shippingTotal?, items: [{ variantId, quantity (1–100000), unitPrice, discount? }] (1–100) }`. Kalemler firmanın etkin varyantlarının o anki kopyasıdır (sku, ürün adı, KDV oranı). `lineTotal = quantity × unitPrice − discount`, `subtotal = Σ lineTotal`, `total = subtotal − discountTotal + shippingTotal` (decimal, yuvarlama yok). 201 → detay.

Hatalar: 404 `NOT_FOUND` (firma yok/erişim yok), 409 `COMPANY_INACTIVE`, 422 `VARIANT_NOT_FOUND` (yok, silinmiş veya başka firmanın), 422 `ORDER_ITEM_DUPLICATE`, 422 `VALIDATION_ERROR` (indirim tutarı aşıyor, sayı olarak tutar, 2'den fazla ondalık).

#### POST /api/v1/orders/:id/status

Gövde `{ status }`. Geçişler `backend/src/orders/order-status.ts` tablosuna göre (13 × 13 tablonun tamamı testli). Durum yalnızca okunan durum hâlâ geçerliyse değişir; her geçiş `order_status_history`'e (source `user`) ve Audit Log'a yazılır. 200 → detay.

Hatalar: 409 `ORDER_TRANSITION_INVALID`, 409 `CONCURRENT_UPDATE` (eşzamanlı değişiklik), 409 `CHANNEL_MANAGED` (pazaryeri siparişi: durum pazaryerinden gelir, INT-TY-03), 422 bilinmeyen durum, 404.

#### POST /api/v1/orders/:id/clear-suggested-carrier

Yetki `orders:write` (siparişin firması). Sipariş üzerindeki yerel kargo önerisini (`suggestedCarrier`, `suggestedCarrierNote`) temizler ve Audit Log'a `UPDATE` yazar. Pazaryerine çağrı yapmaz. Yanıt: `200 { data: { id, cleared: true } }`. Hatalar: `404 NOT_FOUND` (sipariş yok, erişim yok veya kaldırılacak kargo önerisi yok), `403`. BFF: `POST /api/bff/orders/:id/clear-suggested-carrier`.

#### POST /api/v1/orders/:id/items/:itemId/link

Yetki `orders:write` (siparişin firması; firmada rol yok `404`, yazma izni yok `403`). Gövde `{ variantId }` (UUID). Bağsız (`variantId = null`) bir sipariş kalemini aynı firmanın silinmemiş bir varyantına koşullu güncelleme (`variantId IS NULL`) ile bağlar. Yalnız kapanmış durumlarda (`delivered`, `returned`, `cancelled`, `unsupplied`) çalışır; diğerlerinde `409 ORDER_NOT_LINKABLE` döner. Neden: kargolanabilir siparişte bağlanan kalem kargolanınca yerel stoktan bir kez daha düşer veya stok yetmezse durum güncellemesini engeller. Stoğa dokunmaz. Aynı işlemde Audit Log (`UPDATE`) yazar ve siparişin saklı `netProfit`/`profitMargin` değerlerini `null` yaparak mevcut kâr yeniden hesaplama akışına (`POST /profit/economics/backfill`) dahil eder. Yanıt: `200` sipariş detayı. Hatalar: `404 NOT_FOUND` (sipariş/kalem yok veya erişim yok), `404 VARIANT_NOT_FOUND` (varyant yok, silinmiş veya başka firmada), `409 ORDER_ITEM_ALREADY_LINKED`, `409 ORDER_NOT_LINKABLE`, `409 CONCURRENT_UPDATE`, `422`.

#### POST /api/v1/orders/items/auto-link

Yetki `orders:write` (hedef firmada). Gövde `{ company_id, dry_run? }` (`dry_run` varsayılan `true`). Firmanın kapanmış siparişlerindeki bağsız kalemleri tarar (çağrı başına en çok 20.000 kalem okur, 1000 kalem bağlar; kalan varsa `truncated: true`) ve satırın `barcode` (birebir) veya `sku` (büyük/küçük harf duyarsız) değeriyle aynı firmanın silinmemiş tek bir varyantına bağlar; belirsiz eşleşmeler ve `"merchantSku"` yer tutucusu atlanır. `dry_run: false` iken her eşleşen kalem için tekli bağlama akışını kullanır (denetim kaydı + kâr sıfırlama, stok ayırmaz). Yanıt: `200 { data: { matched, linked, ambiguous, unmatched, truncated } }`. Hatalar: `403`, `404`, `422`.

### İadeler (SHP-01)

Elle iade akışı: talep → onay (stoğa dönüşlü/dönüşsüz) veya ret. Erişim siparişin firmasına göre (rol yok → 404, yetki yok → 403). Bağlı pazaryeri hesabı olan siparişlerin iadesi pazaryerinden gelir (INT-TY-03b). Kanal bildirimi (Trendyol'a onay/ret gönderme) INT-TY-03c'dedir, burada yapılmaz.

İade gövdesi (yanıt): `{ id, companyId, orderId, channel, externalOrderNo, status, reason, note, restock, decisionNote, createdBy, decidedBy, decidedAt, createdAt, updatedAt, items: [{ id, orderItemId, sku, name, quantity, restockedQuantity }] }`.

#### POST /api/v1/orders/:id/returns

Yetki `orders:write`. Gövde `{ reason, note?, items: [{ orderItemId, quantity }] }` (1–100 kalem, her kalem bir kez). Sipariş `shipped | at_collection_point | delivered | undelivered | returned` durumunda olmalı. Stoğa dokunmaz. 201 → iade.

Hatalar: 409 `ORDER_NOT_RETURNABLE`, 409 `RETURN_QUANTITY_EXCEEDS` (açık + onaylı iade adedi sipariş adedini aşar), 409 `CHANNEL_MANAGED`, 409 `CONCURRENT_UPDATE`, 422 (başka siparişin kalemi, tekrarlanan kalem, adet < 1), 404.

#### POST /api/v1/returns/:id/approve

Yetki `orders:write`; `restock: true` ise firmada ayrıca `inventory:write`. Gövde `{ restock, note? }`. `restock: true` → her kalem `stock_return` ile kargolandığı depoya döner (hepsi ya da hiçbiri); `false` → stok hareketi yok (imha/hasarlı). Elle girilmiş siparişin tüm kalemleri tamamen iade edildiyse sipariş `returned` olur (history source `user`). 200 → iade.

Hatalar: 409 `RETURN_ALREADY_DECIDED`, 409 `STOCK_RETURN_EXCEEDS`, 403, 404.

#### POST /api/v1/returns/:id/reject

Yetki `orders:write`. Gövde `{ note? }`. Reddedilen talebin adedi yeniden iade edilebilir. 200 → iade. Hatalar: 409 `RETURN_ALREADY_DECIDED`, 404.

#### GET /api/v1/returns · GET /api/v1/returns/:id · GET /api/v1/orders/:id/returns

Yetki `orders:read`. Liste: `page`, `per_page` (≤ 100), `company_id`, `status`; en yeni önce; `meta.total`. Üye yalnızca okuyabildiği firmaların iadelerini görür.

#### GET /api/v1/orders/:id/cargo-label (SHP-02)

Yetki `orders:read`. Trendyol siparişinin ortak kargo etiketi Trendyol'dan **salt okuma** ile alınır (`getCommonLabel`) ve saklanmaz. Yanıt dosya: `application/pdf` (`kargo-<takipNo>.pdf`) veya ZPL `text/plain`; `Cache-Control: no-store`. BFF: `GET /api/bff/orders/:id/cargo-label` yalnızca PDF/text geçirir, dosya adını yeniden kurar, `nosniff` ekler. Kullanıcı başına ve hesap başına hız limiti.

Hatalar: 409 `CARGO_LABEL_NOT_SUPPORTED` (Trendyol siparişi değil), 409 `CARGO_TRACKING_MISSING`, 409 `SYNC_LIVE_CALLS_DISABLED`, 409 `CARGO_LABEL_NOT_FOUND` (etiket Trendyol'da oluşturulmamış; `createCommonLabel` canlı yazmadır, yapılmaz), 429 `CHANNEL_RATE_LIMITED`, 502 pazaryeri hatası.

#### POST .../trendyol/categories-pull ve .../category-attributes-pull (INT-TY-01b-2)

Salt okuma. `categories-pull` gövdesiz: Trendyol kategori ağacını `channel_categories` tablosuna alır (tutulan kategorilerin özellikleri korunur). `category-attributes-pull` gövdesi `{ externalId }` (yaprak kategori): özellikleri ve değerleri alır. Yetki: entegrasyon yönetimi + mağaza katalog yazarı. 202 `{ data: { syncJobId, duplicate } }`; bilinmeyen kategori 404, sayı olmayan kimlik 422. `SYNC_LIVE_CALLS` kapalıyken iş `SYNC_LIVE_CALLS_DISABLED` ile düşer.

#### POST .../trendyol/products-create (INT-TY-01b-2, canlı mağazaya YAZAR)

Gövde `{ productIds: uuid[] }` (1–20, benzersiz). Yetki: entegrasyon yönetimi + `products:write`. 202 `{ data: { syncJobId, duplicate } }`; aynı seçim aynı dakikada aynı işi döner. İş tek kez çalışır: yeniden denenemez (409 `SYNC_JOB_NOT_RETRYABLE`), yarıda kalıp yeniden teslim edilirse `SYNC_OUTCOME_UNKNOWN` ile düşer. Gönderilen barkodlar 4 saat kilitlenir (`stats.recentlySent`). Her varyanta kendi görselleri + ortak görseller gider; görseller gönderimden önce hazırlanır. Eksik verili (barkod, başlık ≤100, açıklama, KDV, desi, Trendyol fiyatı, stok satırı, görsel, marka, kategori, zorunlu özellik) veya zaten Trendyol'a bağlı ürün atlanır (`stats.skipped`, `stats.incomplete`); bir varyantı eksik ürünün hiçbir varyantı gönderilmez. `PUBLIC_IMAGE_BASE_URL` (https) + `LISTING_IMAGE_SECRET` (≥32) yoksa iş `SYNC_PUBLIC_IMAGES_NOT_CONFIGURED` ile düşer, hiçbir şey gönderilmez. Yerel bağlantı (ref) yazılmaz: Trendyol onayından sonra ürün çekme barkodla bağlar.

#### GET /api/listing-images/{token} (panel adresi, oturumsuz)

Trendyol'un indirdiği 1200×1800 JPEG. Token tenant + görsel kimliğinin HMAC imzasıdır; süresizdir, yalnızca o görseli verir. Panel, backend `GET /api/v1/public/listing-images/{token}` ucuna iletir (backend internete açılmaz). Geçersiz token, silinmiş görsel veya ayar yoksa 404; Askıdaki mağazada 404. IP başına dakikada 3000 (geçersiz imzada 30).

#### POST /api/v1/companies/:companyId/channel-accounts/:accountId/trendyol/content-push (INT-TY-01b)

Gövde `{ productIds: [1–20 benzersiz uuid] }`. Yetki: entegrasyon yönetimi + firmada `products:write`. 202 `{ data: { syncJobId, duplicate } }`; aynı dakika + aynı seçim aynı işi döner. İş Trendyol'a **canlı yazar** (V2 `content-bulk-update`, kısmi): ürünün Trendyol barkoduna bağlı ilk varyantıyla onaylı içerik (`products/approved?barcode=`) bulunur; yalnızca farklı olan başlık (≤ 100) ve açıklama (≤ 30000, boşsa gönderilmez) gönderilir. Üründe kural motorunun koyduğu `titleSuffix` varsa gönderilen ve karşılaştırılan başlık `name + " " + titleSuffix` olur (ek kaldırıldığında sonraki gönderim eski `name` değerini geri yazar; 100 karakteri aşarsa `tooLong` ile atlanır). Yeni ürün oluşturma (`products-create`) başlık ekini kullanmaz. Marka, kategori, özellik, görsel değişmez. Tek koşu, tekrar yok; batch sonucu `pushSucceeded/pushFailed/pushPending`, uzunluk aşımı `tooLong`. `SYNC_LIVE_CALLS` kapalıyken iş `SYNC_LIVE_CALLS_DISABLED` ile biter.

#### POST /api/v1/orders/:id/channel-status (INT-TY-03c)

Yetki `orders:write`. Trendyol paketinin durumunu Trendyol'a **canlı yazar** (elle, sipariş başına bir istek). Gövde (fazla alan reddedilir):

- `{ "status": "picking" }` → `updatePackage` `Picking`
- `{ "status": "invoiced", "invoiceNumber": "ABC2026000000001" }` → `updatePackage` `Invoiced` (16 karakter: 3 harf/rakam + yıl + 9 hane)
- `{ "status": "unsupplied", "reasonId": 500 }` → `items/unsupplied`, paketin **tüm** kalemleri tam adetle (kısmi iptal yok; Trendyol kısmi iptalde paketi böler). `reasonId` 500 stok yok, 501 kusurlu, 502 hatalı fiyat, 503 hatalı görsel/barkod/adet, 504 entegrasyon hatası, 505 toplu alım, 506 mücbir sebep.

Yerel durum değişmez; Trendyol'un yeni durumu sonraki `orders-pull` ile gelir (iptalde stok serbest bırakma da o zaman). Başarı 200 `{ data: { sent, localStatus } }`, audit kaydı `UPDATE` (`channelStatusSent`). Hatalar: 422 `VALIDATION_ERROR`, 422 `CHANNEL_STATUS_NOT_SUPPORTED` (Trendyol paketi değil / paket ya da satır numarası yok), 422 `CHANNEL_STATUS_NOT_ALLOWED` (yerel durumdan bu geçiş ORD-02 tablosunda yok; `unsupplied` yalnızca `created`/`picking`), 422 `SYNC_LIVE_CALLS_DISABLED`, 429 (kullanıcı başına 20/dk, aynı sipariş + aynı durum dakikada 1, hesap limiti `CHANNEL_RATE_LIMITED`), 504 `CHANNEL_RESULT_UNKNOWN` (zaman aşımı; yazma gerçekleşmiş olabilir, yeniden göndermeden önce siparişleri çekin), 502 Trendyol reddi (pazaryeri metni döndürülmez).

#### POST /api/v1/orders/:id/channel-carrier

Yetki `orders:write` (siparişin firması) + `@RequireModule('trendyol')`. Tek bir Trendyol paketinin kargo firmasını Trendyol'a **canlı yazar** (`PUT /integration/order/sellers/{supplierId}/shipment-packages/{packageId}/cargo-providers`, elle ve kullanıcı onayıyla; otomatik kargo değişikliği yapılmaz). Gövde kesin olarak `{ "carrier": "<kod>" }` (fazla alan reddedilir):

- Geçerli kodlar: `YKMP` (Yurtiçi Kargo), `ARASMP` (Aras Kargo), `SURATMP` (Sürat Kargo), `HOROZMP` (Horoz Lojistik), `DHLECOMMP` (DHL eCommerce), `PTTMP` (PTT Kargo), `CEVAMP` (CEVA), `TEXMP` (Trendyol Express), `KOLAYGELSINMP` (Kolay Gelsin).

Gönderilen değişiklik bir sonraki çekmeye kadar (en çok 1 saat) beklemede sayılır: aynı firma yeniden gönderilemez (422 `CHANNEL_CARRIER_PENDING`), eski firmaya dönmek ise mümkündür. Zaman aşımı, 5xx ve beklenmeyen yanıt `504 CHANNEL_RESULT_UNKNOWN` döner ve audit'e `outcome: "unknown"` yazılır. Sipariş çekmede kargo önerilen firmaya dönmüşse veya durum `created`/`picking` dışına çıkmışsa öneri temizlenir. Yerel `cargoProvider` ve `trackingNo` **değiştirilmez**; yeni kargo firması ve takip numarası sonraki `orders-pull` ile gelir (eski etiket kullanılmamalıdır). Başarıda varsa yerel `suggestedCarrier` / `suggestedCarrierNote` önerisi temizlenir ve Audit Log'a `UPDATE` (`channelCarrierSent`) yazılır; audit/temizleme hatası yanıtı hataya çevirmez. Başarı: `200 { data: { sent, localCarrier } }`. BFF: `POST /api/bff/orders/:id/channel-carrier`.

Hatalar: `422 VALIDATION_ERROR`, `422 CHANNEL_CARRIER_NOT_SUPPORTED` (Trendyol paketi değil / paket numarası yok), `422 CHANNEL_CARRIER_NOT_ALLOWED` (yerel durum `created` veya `picking` değil), `422 CHANNEL_CARRIER_SAME` (mevcut `cargoProvider` zaten aynı kargo firması), `422 CHANNEL_CARRIER_PENDING` (aynı değişiklik gönderildi, sipariş çekme bekleniyor; en çok 1 saat), `422 SYNC_LIVE_CALLS_DISABLED`, `429` (kullanıcı başına 20/dk, sipariş başına 5 dakikada 1 — Trendyol sınırı, hesap limiti `CHANNEL_RATE_LIMITED`), `504 CHANNEL_RESULT_UNKNOWN` (zaman aşımı, 5xx veya beklenmeyen yanıt; sonuç belirsiz, siparişleri yeniden çekin), `502` Trendyol reddi (pazaryeri yanıt gövdesi okunmaz ve döndürülmez).

#### Trendyol iade talepleri: bekleyenler, onay, ret (INT-TY-03c-2)

Taban: `/api/v1/companies/:companyId/channel-accounts/:accountId/trendyol/claims`. Yetki: entegrasyon yönetimi (`channels:manage`) + firmada `orders:write`; hesap Trendyol olmalı (`CHANNEL_NOT_SUPPORTED`). `SYNC_LIVE_CALLS` kapalıyken 422 `SYNC_LIVE_CALLS_DISABLED`. Her Trendyol çağrısı hesabın ortak limitinden düşer (429 `CHANNEL_RATE_LIMITED`).

- `GET /waiting?days=1–60` (varsayılan 30): Trendyol'dan **canlı okuma**, `WaitingInAction` iade kalemleri `{ claimId, claimItemId, orderNumber, orderLineId }`; saklanmaz. 14 günlük pencerelerde, pencere başına en çok 3 sayfa (`meta.truncated`). Hesap başına 3/dk.
- `POST /:claimId/approve` `{ claimItemIds: [1–50] }` → `approveClaimLineItems` (**canlı yazma**). 200 `{ data: { claimId, approved } }`.
- `POST /:claimId/reject` `{ claimItemIds, reasonId: 451 | 1651, description: 1–500 }` → `createClaimIssue` multipart, dosyasız (**canlı yazma**). Yalnız dosya gerektirmeyen nedenler: 451 ürün analize gönderilecek, 1651 iade paketi ulaşmadı (iadeden sonraki 24 saat içinde seçilemez). Dosyalı ret sonraki adım.

Yazmalar: kullanıcı başına 20/dk, aynı iade dakikada 1 (hesap limiti aşılırsa kilitlenmez); başarılı yazma audit'e `UPDATE` / `TrendyolClaim` olarak yazılır. 504 `CHANNEL_RESULT_UNKNOWN` (zaman aşımı, sonuç belirsiz), 502 Trendyol reddi (pazaryeri metni dönmez). Onaylanan kalemin yerel stok girişi `claims-pull` ile bir kez yapılır.

#### POST /api/v1/companies/:companyId/channel-accounts/:accountId/trendyol/(orders|claims)-pull (INT-TY-03a/b)

Gövde `{ days? }` (`orders-pull` 1–14, varsayılan 3). Yetki: entegrasyon yönetimi + firmada `orders:write` ve `inventory:write`. 202 `{ data: { syncJobId, duplicate } }`; aynı dakika + `days` için tekrar aynı işi döner. Trendyol'a **yazmaz** (`SYNC_LIVE_CALLS` kapalıyken iş `SYNC_LIVE_CALLS_DISABLED` ile biter).

- `orders-pull`: paketler sipariş olarak alınır, durum ORD-02 tablosuyla ilerler (stok ayrılır/düşülür/serbest kalır), kargo bilgisi işlenir. Kapanmış siparişlerin bağsız satırları, ürün sonradan bağlandıysa Trendyol satır kimliğiyle bağlanır; stok hareketi olmaz, sayaç `linesLinked` ile bildirilir ve yalnız çekme penceresindeki (en çok 14 gün) siparişler kapsanır.
- `claims-pull`: `days` 1–60 (varsayılan 30); Trendyol iadeleri **açılış tarihine** göre filtrelediği için 14 günlük dilimlerle geriye bakılır. Yalnız `Accepted` claim item'lar, her biri satırın 1 adedi olarak **bir kez** stoğa döner (`return` hareketi, satırın kargolandığı depo). Sayaçlar: `returnsRestocked`, `returnsNotStocked`, `returnsPending`, `returnsOrderMissing`, `returnsRejected`. Claim onay/ret (`approveClaimLineItems`, `createClaimIssue`) yapılmaz (INT-TY-03c, canlı yazma).

### Stok (INV-02)

Yetki: `inventory:read` (tüm roller), `inventory:write` (Owner, Admin, Operasyon); firma rolü her istekte veritabanından okunur (rol yok → 404, izin yok → 403). Stok yalnızca hareketlerle değişir; pazaryerine hiçbir şey gönderilmez.

- `GET /api/v1/warehouses?company_id` → `{ data: [{ id, companyId, name, isDefault, isActive, createdAt, updatedAt }] }`
- `POST /api/v1/warehouses` `{ companyId, name, isDefault? }` → 201. 409 `WAREHOUSE_NAME_TAKEN` (büyük/küçük harf duyarsız), 409 `WAREHOUSE_DEFAULT_TAKEN`, 409 `COMPANY_INACTIVE`.
- `GET /api/v1/stock-levels?company_id&warehouse_id&variant_id&page&per_page` → `{ data: [{ id, companyId, warehouseId, warehouseName, variantId, sku, productName, onHand, reserved, available, updatedAt }], meta }`. `available = onHand − reserved`.
- `POST /api/v1/stock-movements` `{ warehouseId, variantId, quantity (≠ 0), reason: opening | adjustment | count | purchase }` → 201. Açılış/satın alma pozitif olmalı (422). Stok eksiye düşecekse 409 `STOCK_INSUFFICIENT`; ayrılmış stoğa dokunacaksa 409 `STOCK_RESERVED`. `order` hareketleri yalnızca sevkiyatta otomatik yazılır.
- `GET /api/v1/stock-movements?warehouse_id&variant_id&limit` → en yeni önce.
- `POST /api/v1/orders/:id/reserve` `{ warehouseId? }` (varsayılan: firmanın varsayılan deposu) → 200 sipariş detayı. Eşleşmiş tüm kalemler ayrılır ya da hiçbiri. 409 `STOCK_INSUFFICIENT`, 409 `STOCK_ALREADY_RESERVED`, 409 `ORDER_NOT_RESERVABLE` (sevk edilmiş/son durum), 409 `WAREHOUSE_REQUIRED`, 404 (depo yok/pasif/başka firma). Aynı istek tekrarlanırsa değişiklik olmaz.
- Durum geçişi `shipped` rezervasyonu stok düşümüne çevirir; `cancelled`/`unsupplied` serbest bırakır.
- `POST /api/v1/stock-transfers` `{ fromWarehouseId, toWarehouseId, variantId, quantity (1–1000000) }` (`inventory:write`, INV-04) → 201 `{ data: { transferId, quantity } }`. Aynı işlemde iki hareket: kaynakta `transfer_out`, hedefte `transfer_in`, ikisi de `reference_type = transfer`, aynı `reference_id`. Aynı depo veya farklı firmanın deposu 422; yetersiz (ayrılmış dahil) stok 409 `STOCK_INSUFFICIENT` / `STOCK_RESERVED`, hiçbir şey yazılmaz.
- `POST /api/v1/stock-counts` `{ warehouseId, variantId, counted (0–1000000) }` (`inventory:write`, INV-04) → 201 `{ data: { counted, difference } }`. Sayılan ile eldeki arasındaki fark tek `count` hareketi olarak yazılır (fark 0 ise yazılmaz). SERIALIZABLE; eşzamanlı satışla çakışırsa 409 `CONCURRENT_UPDATE`. Ayrılmış stoğun altına sayım 409 `STOCK_RESERVED`. Arayüz: Stok sayfası → "Transfer / sayım".
- `PUT /api/v1/stock-thresholds/:variantId` `{ threshold: 0–1000000 | null }` (`inventory:write`) → `{ data: { variantId, threshold } }`; `null` eşiği kaldırır. Varyant yok/başka firma → 404.
- `GET /api/v1/stock-levels/low?company_id` (`inventory:read`) → `{ data: [{ variantId, companyId, sku, productName, threshold, available }], meta: { outOfStock } }`: `data` tüm depolarda kullanılabilir toplamı eşiğe eşit veya altında olanlar, en acil olan önce; `meta.outOfStock` okunabilir firmalardaki silinmemiş ve arşivlenmemiş ürünlerin tüm depolarda toplam `(on_hand − reserved) <= 0` olan varyant sayısıdır (stok satırı olmayan 0 sayılır). `GET /stock-levels` satırları `threshold` alanını da taşır.

### Raporlar (RPT-01)

#### GET /api/v1/reports/sales

Yetki: `orders:read`; yalnızca üyenin rolü olan firmaların siparişleri (firma rolü veritabanından okunur). Sorgu: `from`, `to` (`YYYY-AA-GG`, İstanbul takvim günü, ikisi dahil; en çok 366 gün), `group_by` (`day` | `channel` | `product`, varsayılan `day`), `company_id?`, `channel?`.

Yanıt `{ data: [{ key, label, currency, orders, quantity, revenue, returned }], meta: { from, to, groupBy, totals: [{ currency, orders, revenue, returned }], excludedStatuses } }`.

- `cancelled` ve `unsupplied` siparişler satış sayılmaz. `returned` siparişler ciroya girmez, `returned` sütununda sayılır.
- Ciro: `day`/`channel` için sipariş toplamı, `product` için satır toplamı. Para birimleri asla toplanmaz (satır ve toplamlar para birimi başına). Tutarlar decimal metin; yuvarlama yok.
- Gün, siparişin İstanbul saatine göre tarihidir.
- Dönemde 20 000'den fazla sipariş varsa 422 `REPORT_TOO_LARGE`; geçersiz aralık 422 `VALIDATION_ERROR`.

#### GET /api/v1/reports/stock (RPT-02)

Yetki: `inventory:read`; yalnızca üyenin stok okuma rolü olan firmaları. Sorgu: `days?` (1–366, varsayılan 30; satış dönemi), `company_id?`.

Yanıt `{ data: [{ variantId, companyId, sku, name, onHand, available, soldUnits, turnover, daysOfCover, outOfStock, unitCost, value, currency }], meta: { days, totals: { variants, outOfStock, onHand, soldUnits, value: [{ currency, amount }], missingCost } } }`. Silinmiş varyant/ürün yoktur; stoksuz satırlar önce, sonra SKU sırası.

- `onHand` depolar toplamı; `available = max(0, onHand − reserved)`; `outOfStock` = `available` 0.
- `soldUnits`: son `days` gündeki `order` hareketleri eksi `order_cancel` ve `return` (negatifse 0). `turnover = soldUnits / onHand` (stok yoksa null); `daysOfCover = ⌊onHand × days / soldUnits⌋` (satış yoksa null).
- `unitCost`/`value`/`currency`: güncel KDV hariç alış maliyeti × `onHand`; FIFO veya ağırlıklı ortalama değildir. **Yalnızca üyenin `products:write` yetkisi olan firmalarda** doldurulur, diğerlerinde null ve `missingCost`'a sayılmaz. Maliyeti girilmemiş varyant `missingCost`'ta sayılır; 0 geçerli maliyettir. Değer toplamları para birimi başınadır.
- 20 000'den fazla varyant varsa 422 `REPORT_TOO_LARGE`; geçersiz parametre 422.

### Toplu ürün içe aktarma (IMP-01)

Yetki: `products:write` ve firmada ürün yazma rolü. Senkron, satır sınırlı (asenkron iş: IMP-02).

#### GET /api/v1/imports/products/template

`text/csv` şablon (UTF-8 BOM, `;` ayraç): `urun_adi;sku;barkod;kdv_orani;liste_fiyati;para_birimi`. Her satır bir varyant; aynı ürün adlı satırlar (büyük/küçük harf duyarsız) tek ürünün varyantları olur. Arayüz şablonu kendisi üretir (aynı kolonlar, testli).

#### POST /api/v1/imports/products

Gövde `{ companyId, csv (en çok 95 000 karakter; genel 100 KB gövde sınırı yükseltilmedi), dryRun? (varsayılan true) }`. En çok 1000 satır; ayraç `;` veya `,` otomatik.

Yanıt 200 `{ data: { rows, products, variants, errors: [{ row, column, message }], dryRun, created, productIds? } }`. `row` dosyadaki satır numarasıdır (başlık = 1).

- Doğrulama: zorunlu ad/SKU, uzunluklar, KDV (0/1/10/20), fiyat (virgül veya nokta, en çok 2 ondalık), para birimi, dosya içinde tekrar eden SKU (büyük/küçük harf duyarsız) ve barkod, aynı ürünün satırlarında farklı KDV, veritabanında zaten olan SKU/barkod (silinmiş varyantlar dahil).
- **CSV/formül enjeksiyonu:** `=`, `+`, `-`, `@`, sekme veya satır başı ile başlayan her hücre reddedilir (hiçbir kolonun işaretli değere ihtiyacı yok).
- `dryRun: false` yalnızca hata yoksa yazar; ürünler `ProductsService.create` ile tek tek oluşturulur (aynı kurallar ve Audit Log). Arada bir ürün başarısız olursa 422 `IMPORT_STOPPED` (kaç ürün oluşturulduğu mesajda).
- 404 firma yok / erişim yok.

### Dashboard (DSH-02)

#### GET /api/v1/dashboard/kpis?company_id

Tek bir izin istemez; her KPI kendi iznine bakar, görülemiyorsa `null` döner (kısmi sayı asla). Yanıt `{ data: { day, todaySales, pendingShipment, lowStock, outOfStock, integrationErrors, lastOrderSyncAt } }`:
- `day`: İstanbul tarihi (`YYYY-AA-GG`).
- `todaySales` (`orders:read`): `GET /reports/sales?from=day&to=day` ile **aynı** `meta.totals` (para birimi başına; iptal/tedarik edilemeyen hariç, iade ayrı).
- `pendingShipment` (`orders:read`): `awaiting, created, picking, invoiced, unpacked, repack` durumundaki siparişler.
- `lowStock` (`inventory:read`): `GET /stock-levels/low` satır sayısı.
- `outOfStock` (`inventory:read`): `GET /stock-levels/low` `meta.outOfStock` değeri (okunabilir firmalarda silinmemiş, arşiv olmayan ürünlerde tüm depolarda toplam satılabilir stoğu `<= 0` olan varyant sayısı).
- `integrationErrors` (`channels:manage`): son 7 günde başarısız senkron işleri.
- `lastOrderSyncAt` (`orders:read`): firmanın/erişilebilir firmaların tamamlanmış (`succeeded`) sipariş çekme işlerinin en son bitiş zamanı (ISO 8601) veya `null`.
Hepsi üyenin firma rollerine göre süzülür.

#### GET /api/v1/dashboard/sla-radar?company_id

Yetki: `orders:read`; üyenin firma rollerine göre süzülür. Kargolanmamış (`awaiting, created, picking, invoiced, unpacked, repack`) siparişleri etkin kargo son tarihine (`slaDeadline ?? shipByDeadline(orderedAt)`) kalan süreye göre kümülatif sayar (veritabanına yazmaz). Yanıt `{ data: { under1h, under4h, under8h, overdue, noDeadline } }`: `noDeadline`, etkin kargo son tarihi türetilemeyen (hem `slaDeadline` hem `orderedAt` boş) sipariş sayısıdır (normalde `0`). Elle ve pazaryerinden gelen yeni siparişlerde `slaDeadline`, sipariş zamanı + 24 saat olarak yazılır; pazar günü (İstanbul) sayılmaz.

İstisna kuyruğu (`GET /api/v1/orders/exceptions`) ve paketleme kuyruğu da etkin kargo son tarihini (`slaDeadline ?? shipByDeadline(orderedAt)`) okuma anında değerlendirir; `slaDeadline` alanı `null` olan gecikmiş kargolanmamış siparişler de kuyruğa girer ve bellekte etkin son tarihe göre sıralanır, kargolananların bayat `SLA_CRITICAL` işareti listelenmez.

### Dışa aktarma (IMP-04)

`GET /api/v1/exports/products?company_id` (`products:read`) ve `GET /api/v1/exports/stock?company_id` (`inventory:read`) → `{ data: { filename, rows, csv } }`. Yalnızca üyenin okuyabildiği firmalar (firma rolleri veritabanından).

- CSV: UTF-8 BOM, `;` ayraç, tutarlar `249,90` biçiminde. Ürün dosyası içe aktarma şablonuyla **aynı kolonlardadır** (düzenlenip yeniden içe aktarılabilir); stok dosyası: `urun_adi;sku;depo;eldeki;ayrilmis;kullanilabilir;esik`.
- `=`, `+`, `-`, `@`, sekme veya CR ile başlayan her hücrenin başına `'` eklenir (CSV/formül enjeksiyonu); `;`, `"` veya satır sonu içeren hücreler tırnaklanır.
- En çok 20 000 satır (fazlası 422 `EXPORT_TOO_LARGE`; firma seçerek daraltın).

### Trendyol'dan ürün içe aktarırken görseller ve durum

`trendyol.products.import` Trendyol'da onaylı, arşivlenmemiş ve satışta olan yeni ürünleri yerelde `active`, diğerlerini `draft` olarak açar (`products-pull` ve `products-import` okumalarında önceden içe aktarılmış ve hâlâ `draft` kalan bağlı aktif ürünler de `draft -> active` yapılır; kullanıcının `archived` seçimine dokunulmaz, elle `draft` yapılan bağlı ürün de yeniden `active` olur, canlı yazma tetiklenmez; Trendyol yanıtında `onSale` alanı yoksa onaylı ürün satışta sayılır). Yeni açılan ürünler Trendyol ürün yanıtındaki `images: [{ url }]` adreslerini (en çok 8, Trendyol sırasıyla; ilki kapak) indirip ürüne ekler. Salt okuma; Trendyol'a yazılmaz. Yalnızca bu koşuda **yeni açılan** ürünler görsel alır; zaten eşleşmiş ürünlerin görselleri değişmez, tekrar koşuda görsel çoğalmaz (ürünün görseli varsa atlanır).

- İndirme koruması (SSRF): yalnız `https`, kullanıcı bilgisi/özel port/IP adresi yok; alan adı izin listesinde olmalı (varsayılan `dsmcdn.com` ve alt alan adları, Trendyol CDN `cdn.dsmcdn.com`; ortam değişkeni `TRENDYOL_IMAGE_HOSTS` virgülle ayrılmış ek alan adı soneklerini ekler); yönlendirme izlenmez (200 dışı = hata); alan adı çözümlenen her adres genel olmalı (loopback/özel/link-local/CGNAT reddedilir) ve bağlantı doğrulanan adrese sabitlenir; 8 MB üst sınır; `Content-Type` JPEG/PNG/WebP ve ilk baytlar (magic byte) uyuşmalı; 10 sn zaman aşımı; aynı anda en çok 3 indirme.
- Depolama: yükleme akışıyla aynı (`ImagesService`): yeniden kodlama, `tenants/<tenantId>/products/<productId>/...` anahtarı, ürün başına üst sınır, audit `CREATE` / `ProductImage`.
- Hata görseli veya işi düşürmez: indirilemeyen/reddedilen görsel `imagesFailed`, eklenen `imagesAdded` sayaçlarına yazılır (senkron günlüğü); iş devam eder. Depolama kapalıysa görseller `imagesFailed` sayılır.
- Alan adı `images[].url` Trendyol V2 ürün oluşturma dokümanındaki istek alanıyla aynı biçimdedir; okuma yanıtındaki yeri canlı çağrıyla doğrulanmadı (içerik düzeyi `images` ve varyant düzeyi `images` ikisi de okunur).

### Trendyol görsel kontrolü ve türevi (IMG-02)

- `GET /products/:id/images/compliance` (`products:read`): `{ data: { channel: "trendyol", ready, issues: [{ code, severity, message, imageId?, variantId? }] } }`. Kodlar: `IMAGE_MISSING` (error), `IMAGE_LOW_RESOLUTION`, `IMAGE_COUNT_EXCEEDED` (warning). `ready`, error yoksa `true`.
- `POST /products/:id/images/:imageId/derivative` (`products:write`, 201): 1200x1800, 96 dpi, beyaz zeminli JPEG üretir; `{ data: { url, width, height } }` (imzalı, kısa ömürlü URL). Tekrarı aynı nesnenin üzerine yazar. Görsel silinince türev de silinir. Kullanıcı başına 60/dk.

### Ürün görselleri (IMG-01)

`/api/v1/products/:id/images` — yetkiler ürünle aynı (firma rolü yok 404, salt okuma 403, firma pasif 409).

- `GET` → `{ data: [{ id, variantId, contentType, width, height, byteSize, position, createdAt, url }] }`; `url` kısa ömürlü imzalı bağlantıdır, depolama anahtarı dönmez.
- `POST ?variant_id` — gövde ham bayt, `Content-Type: application/octet-stream` (415), en çok 8 MB (413). Tür içerikten belirlenir: JPEG/PNG/WebP (422 `IMAGE_TYPE_UNSUPPORTED`); bozuk veya 25 MP üstü 422 `IMAGE_INVALID`; kısa kenar < 100 px 422 `IMAGE_TOO_SMALL`; işlenmiş hali 10 MB üstü 422 `IMAGE_TOO_LARGE`; ürün başına 20 (409 `IMAGE_LIMIT`); kullanıcı başına 60 yükleme/dk (429); süreç/mağaza başına eşzamanlı 24/4 okuma, 6/2 işleme (503 `UPLOAD_BUSY`; gönderilmiş gövde işleme sırası için en çok 5 sn bekler); 30 sn'de gelmeyen gövde 408. Görsel yeniden kodlanır: yön uygulanır, EXIF/GPS/XMP ve fazladan baytlar atılır. Aynı ürün ve varyantta canlı olan aynı dosya yeniden yüklenirse yeni görsel oluşmaz, mevcut görsel döner (ürün 20 görselle dolu olsa da). `20261222200000_product_image_hash` öncesi yüklenen görsellerin özeti yoktur; onlar için tekrar yakalanmaz.
- `PUT /order` `{ imageIds }` — güncel görsellerin tamamı (422 `IMAGE_ORDER_MISMATCH`).
- `PATCH /:imageId` `{ variantId | null }`; varyant aynı ürünün olmalı (404).
- `DELETE /:imageId` → 204; satır soft delete, nesne silinir (silinemezse sahipsiz kalır, loglanır).
- Depolama kapalıysa 503 `STORAGE_DISABLED`. Frontend CSP `img-src` yalnızca `STORAGE_ENDPOINT` origin'ini ekler (`next build` sırasında ayarlı olmalı).

### Kârlılık maliyet profilleri, kategori komisyonları ve listeleme özelleştirmeleri (PRF-01)

Yetki: okuma `products:read`, yazma `products:write`; firma bazlı uçlar üyenin firma rolüne göre süzülür (erişim yoksa 404, yazma yetkisi yoksa 403, pasif firmada yazma 409 `COMPANY_INACTIVE`). Tutarlar ve oranlar ondalık metindir (`"15.50"`). Varyantlarda `desi` alanı (`NUMERIC(8,2)`, nullable) `POST /products`, `POST /products/:id/variants` ve `PATCH /products/:id/variants/:variantId` üzerinden yönetilir.

- `GET /api/v1/profit/cost-profiles?company_id&channel` → `{ data: [profile] }` (kargo baremleri artan `maxDesi` sırasıyla).
- `GET /api/v1/profit/cost-profiles/effective?company_id&channel&as_of?` → `{ data: { source: "profile" | "default", profile } }`; `as_of` tarihindeki geçerli profil yoksa `defaultCostProfile()` döner.
- `POST /api/v1/profit/cost-profiles` → 201 `{ data: profile }`. Hatalar: 409 `COST_PROFILE_CONFLICT`, 422 `SHIPPING_BRACKET_DUPLICATE`.
- `PATCH /api/v1/profit/cost-profiles/:id` → 200 `{ data: profile }` (`shippingBrackets` gönderilirse atomik olarak yenilenir).
- `DELETE /api/v1/profit/cost-profiles/:id` → 204 (soft delete).
- `GET /api/v1/profit/category-commissions?channel&category_id` → `{ data: [commission] }`.
- `POST /api/v1/profit/category-commissions` → 201 `{ data: commission }`. Hatalar: 404 (kategori yok), 409 `CATEGORY_COMMISSION_CONFLICT`, 422 `INVALID_DATE_RANGE`.
- `PATCH /api/v1/profit/category-commissions/:id` → 200 `{ data: commission }`.
- `DELETE /api/v1/profit/category-commissions/:id` → 204 (soft delete).
- `GET /api/v1/profit/listing-overrides?company_id&variant_id&channel` → `{ data: [override] }`.
- `PUT /api/v1/profit/listing-overrides` → 200 `{ data: override }` (`variantId` + `channel` için etkin özelleştirmeyi oluşturur veya günceller; `null` devralır, `"0"` sıfır olarak saklanır).
- `DELETE /api/v1/profit/listing-overrides/:id` → 204 (soft delete).

### Kâr hesaplama ve kârlılık raporu (PRF-02)

Yetki: `products:write` (alış maliyeti gizliliği) ve sipariş/rapor uçlarında ayrıca `orders:read`. İptal (`cancelled`) ve tedarik edilemeyen (`unsupplied`) siparişler hariç tutulur; onaylı iadeler net adetten düşülür ve gerçekleşen iade kargo bedeli yansıtılır. Komisyon hakediş gelene kadar tahmini (`commissionEstimated: true`), alış maliyeti güncel `purchase_cost` (`costBasis: "current_purchase_cost"`) olarak etiketlenir.

- `GET /api/v1/profit/products/:variantId?channel=&as_of?&sale_price?` → `{ data: { variantId, sku, productName, companyId, channel, currency, salePrice, priceSource, purchaseCost, missingCost, desi, profileSource, commissionEstimated, costBasis, result } }`.
- `GET /api/v1/profit/orders/:orderId` → `{ data: { orderId, companyId, channel, status, currency, orderedAt, excluded, units, returnedUnits, grossRevenue, returnedRevenue, orderDiscount, netRevenue, productCost, commissionCost, shippingCost, returnCost, otherCost, totalCost, netProfit, marginPct, missingCostItems, unlinkedItems, items } }`. `missingCostItems` maliyeti bilinmeyen toplam kalem sayısıdır; `unlinkedItems` bunların içinde `variantId = null` (ürüne bağlı olmayan) olduğu için maliyeti bilinmeyen kalem sayısıdır.
- `POST /api/v1/profit/orders/:orderId/economics` → `{ data: { excluded: true } }` veya `{ data: { excluded: false, netProfit, profitMargin, missingCostItems, unlinkedItems, exceptionType } }`. Siparişin net kârını, marjını ve istisna türünü kaydeder; `missingCostItems > 0` ve net kâr negatif değilse `netProfit` ile `profitMargin` `null` kalır (negatif sonuçlar kaydedilir).
- `POST /api/v1/profit/economics/backfill` → `{ data: { processed, updated, skipped, missingCost, failed, remaining } }`. Net kârı `null` olan en eski güncellenmiş en çok 50 siparişi hesaplar; alış maliyeti eksik ve negatif olmayan siparişlerde `netProfit` ile `profitMargin` `null` kalır ve `missingCost` sayacında bildirilir.
- `GET /api/v1/profit/report?from=&to=&group_by=day|channel|product&company_id?&channel?` → `{ data: [row], meta: { from, to, groupBy, excludedStatuses, commissionEstimated, costBasis, totals } }`. Satırlar ve `totals` hem `missingCostItems` hem `unlinkedItems` alanlarını taşır. Tarihler İstanbul takvim günüdür (`YYYY-AA-GG`, en çok 366 gün, en çok 20 000 sipariş). Para birimleri asla toplanmaz.

### Hakediş mutabakatı (STL-02)

- `GET /api/v1/companies/:companyId/settlements/reconciliation?channel?&status?&onlyDiscrepancies?&from?&to?` (`orders:read`) → `{ data: { rows, unmatchedSettlements, summary } }`.
  - Hakediş kaydı henüz gelmemiş siparişler (`status: "unsettled"`) satırda `discrepancy: "0.00"` taşır; `summary.totalDiscrepancy` ve `summary.totalExpectedNet` yalnızca hakedişi gelen siparişleri toplar.
  - `summary.totalAwaitingGross`, `unsettled` siparişlerin brüt toplamıdır (`orderGross = total + channelDiscountTotal`). `totalOrderGross` bütün siparişleri kapsar; beklenen net, ödenen ve fark yalnız hakedişi gelenleri.
  - `onlyDiscrepancies=true` filtresi `matched` dışındaki tüm satırları (`underpaid`, `overpaid`, `unsettled`) döndürmeye devam eder.

### e-Fatura iptali ve iade faturası (EFT-03)

Yetki: `einvoice:manage` (`@Products('pazarvision', 'faturakes')`).

- `POST /api/v1/e-invoices/:id/cancel` `{ reason (3–300 karakter) }` → 200 `{ data: invoice }`. Yalnız kesilmiş (`status: "sent"`) **e-Arşiv** faturalar 7 gün (İstanbul takvim günü) içinde entegratör üzerinden iptal edilir. e-Fatura iptali alıcı onayı gerektirdiği için otomatik yapılmaz: 422 `EINVOICE_CANCEL_MANUAL_REQUIRED` (portalda iptal edilir, sonuç `/cancel/resolve` ile işlenir). Tür bilinmiyorsa 422 `EINVOICE_KIND_UNKNOWN`. Süre dolduysa 409 `EINVOICE_CANCEL_WINDOW_EXPIRED`; aktif iade faturası varsa 409 `EINVOICE_HAS_CREDIT_NOTE`; taslaksa 409 `EINVOICE_NOT_SENT`. Canlı hesapta `EINVOICE_LIVE_CANCEL` kapalıysa 422 `EINVOICE_CANCEL_LIVE_DISABLED` (portaldan iptal, `/cancel/resolve` ile kayıt). Hesap etkin değilse 422 `EINVOICE_ACCOUNT_INACTIVE` (kilit alınmaz). Entegratör iptali kabul ederken yerel durum değiştiyse 409 `EINVOICE_CANCEL_STATE_CHANGED`. Entegratör kesin ret verirse (hazırlık hatası veya 4xx) 422 `EINVOICE_CANCEL_REJECTED`, fatura geçerli kalır. Sonuç belirsizse (zaman aşımı, 5xx) 409 `EINVOICE_CANCEL_UNCERTAIN`: iptal kilidi (`cancelReason`) korunur, iade faturası açılamaz; sonuç `/cancel/resolve` ile işlenir.
- `POST /api/v1/e-invoices/:id/cancel/resolve` `{ result: "cancelled" | "active", reason? }` → 200 `{ data: invoice }`. Sonucu belirsiz iptalde `cancelled` iptali kesinleştirir, `active` kilidi kaldırır (fatura geçerli). Portalda yapılan iptal (e-Fatura her zaman; e-Arşiv canlı iptal kapalıyken) `result: "cancelled"` ve `reason` (3–300) ile kaydedilir. Kilit 2 dakikadan yeniyse 409 `EINVOICE_CANCEL_IN_PROGRESS`. Bekleyen iptal yoksa veya fatura kesilmiş değilse 409 `EINVOICE_STATE`; aktif iade faturası varsa 409 `EINVOICE_HAS_CREDIT_NOTE`; geçersiz gövde 422 `VALIDATION_ERROR`.
- `POST /api/v1/e-invoices/:id/credit-note` `{ items?: [{ index, quantity }], note? }` → 201 `{ data: invoice }` (`invoiceType: "IADE"`, `creditNoteOfId: originalId`, `status: "draft"`). Yalnız kesilmiş ve iptal edilmemiş `SATIS` faturalarından oluşturulur; `items` verilmezse tam iade, verilirse satır bazlı kısmi iade (`lineNet + lineVat = lineGross`). Aynı fatura için en fazla bir aktif iade faturası (409 `EINVOICE_CREDIT_NOTE_EXISTS`). Mevcut `POST /e-invoices/:id/issue` akışıyla kesilir; canlı hesapta `EINVOICE_LIVE_CREDIT_NOTE` kapalıysa 422 `EINVOICE_CREDIT_NOTE_LIVE_DISABLED`.


### AI Motoru (`AIE-01`) ve Görselden Özellik Çıkarma (`AIU-02`)

Yetki: `products:write` (firma bazlı erişim kontrolü zorunludur; erişim yoksa `404`, yazma yetkisi yoksa `403`). `ai-engine` diğer modüllerin tablolarına doğrudan erişmez; tüm istekler tenant izolasyonu (`CROSS_TENANT_DATA_REJECTED` `403`), prompt injection / DLP temizliği ve aylık tenant kotası (`ai_usage_ledger`, aşım `403 AI_QUOTA_EXCEEDED`) üzerinden geçer. Çıktılar yalnızca öneridir; kullanıcı onayı (`confirm: true`) olmadan ürün kaydı değiştirilmez.

- `POST /api/v1/companies/:companyId/ai-upload/image-attributes/extract` `{ productId, imageId?, hints? }` → `200 { data: { productId, imageId, color, material, category, attributes, overallConfidence, lowConfidence, reviewRequired, warnings, injectionDetected, redactedFieldCount, usage } }`. `imageId` verilmezse ürünün birincil (`position` en küçük) görseli kullanılır; görsel yoksa `404 IMAGE_NOT_FOUND`. Görsel analizi ve arka plan temizleme birlikte kullanıcı başına 30 istek/dk (429). Güven skoru `0.70` altındaysa ilgili alan ve genel sonuç `lowConfidence: true`, `reviewRequired: true` ile işaretlenir. Dahili `storageKey` asla yanıtta veya audit log'da dönmez.
- `POST /api/v1/companies/:companyId/ai-upload/image-attributes/apply` `{ productId, confirm: true, categoryId?, color?, material?, appendToDescription? }` → `200 { data: { productId, categoryId, description, appliedFields, appliedAt } }`. `confirm !== true` ise `422 CONFIRMATION_REQUIRED`; uygulanacak alan verilmezse `422 NO_CHANGES_SPECIFIED`. Onaylı güncelleme ve audit kaydı tek transaction içinde yapılır.
- Uygulama mevcut açıklamayı kesmez: özellikler sona `Özellikler: …` satırı olarak eklenir veya o satır güncellenir. Sonuç 10000 karakteri aşarsa `422 DESCRIPTION_TOO_LONG`.
- Görsel analizi: `openai-compatible` sağlayıcısına görselin en çok 512 px, meta verisiz JPEG kopyası gider (depolama anahtarı veya imzalı URL gitmez). `rule` sağlayıcısı görselden yalnız rengi okur; materyal ve kategori ürün metninden tahmin edilir.
- `bulk-enrich` yanıtında ayrıca `failedProductIds` ve `stoppedByProvider` vardır: art arda 3 sağlayıcı hatasında veya 60 sn dolunca kalan ürünler `skippedProductIds` ile döner.
- Kota: istek modele kesin ulaşmadıysa (bağlantı kurulamadı, 401/403/429) hak iade edilir; zaman aşımı, 5xx ve bozuk yanıt kotadan düşer.

### Bildirim merkezi (`DSH-03`)

Yetki: oturum yeterli; her uç yalnızca çağıranın kendi bildirimlerini işler. Bildirim türünün gerektirdiği izin (bugün yalnız `sync.failed` → `channels:manage`) hem üretirken hem okurken veritabanından denetlenir: izni kalkan üye eski bildirimi de göremez.

- `GET /api/v1/notifications?unread=true|false&limit=1..100&cursor=<id>` → `200 { data: [{ id, type, companyId, title, body, link, readAt, createdAt }], meta: { unreadCount, nextCursor } }`. Varsayılan `limit` 20, en yeni önce.
- `POST /api/v1/notifications/:id/read` → `200 { data: { id } }`. Başkasına veya başka tenant'a ait, ya da artık görülemeyen kayıt `404`.
- `POST /api/v1/notifications/read-all` → `200 { data: { updated } }`.
- `GET /api/v1/notifications/preferences` → `200 { data: [{ type, label, email }] }`; yalnız üyenin alabileceği türler listelenir.
- `PUT /api/v1/notifications/preferences` `{ type, email }` → `200`. Alınamayan tür `404`, bilinmeyen tür `422`. E-posta varsayılan kapalıdır.

E-posta kuyrukta (`notifications.email`) gönderilir; gönderim anında üyelik, izin ve tercih yeniden denetlenir. Diğer modüller yalnız `NotificationsService.publish` çağırır; aynı `dedupeKey` bir üyeye ikinci kez bildirim üretmez.

### Tedarikçi ve satın alma (`CRM-03`)

Yetki: okuma `inventory:read`, yazma `inventory:write`, firma bazında. Başka tenant veya erişilemeyen firma kaydı `404`.

- `GET /api/v1/purchasing/suppliers?company_id=` · `POST /api/v1/purchasing/suppliers` `{ companyId, name, taxNumber?, email?, phone?, note? }` → `201` · `PATCH /api/v1/purchasing/suppliers/:id` (`isActive` dahil) → `200`.
- `GET /api/v1/purchasing/orders?company_id=` (son 100) · `GET /api/v1/purchasing/orders/:id`.
- `POST /api/v1/purchasing/orders` `{ supplierId, warehouseId, note?, expectedAt?, lines: [{ variantId, quantity, unitCost? }] }` → `201`. Numara firma bazında artar. Başka firmanın deposu veya varyantı `404`, pasif tedarikçi `409 SUPPLIER_INACTIVE`.
- `POST /api/v1/purchasing/orders/:id/receipts` `{ receiptKey, lines: [{ lineId, quantity }] }` → `200`. Her satır için `purchase` stok hareketi yazılır. Aynı `receiptKey` ikinci kez stok artırmaz; farklı satırlarla kullanılırsa `409 RECEIPT_KEY_REUSED`. Kalandan fazla `409 OVER_RECEIPT`, kapalı sipariş `409 PURCHASE_ORDER_CLOSED`.
- `POST /api/v1/purchasing/orders/:id/cancel` → `200`; gelmiş mal stokta kalır.

### Telefon / manuel sipariş (`ORD-04`)

`POST /api/v1/orders` iki isteğe bağlı alan alır:

- `customer`: `{ firstName, phone, lastName?, email?, address?, city?, district? }`. Müşteri kaydı `manual` kanalıyla açılır; kişisel veri şifreli saklanır, denetim kaydına yazılmaz. `CHANNEL_KEKS` yoksa `503 PII_KEY_MISSING`.
- `reserveStock: true`: tüm satırlar varsayılan depodan aynı işlemde ayrılır (`inventory:write`). Stok yetmezse `409` döner ve sipariş oluşmaz. Deposu olmayan firma stok tutmaz; alan etkisizdir.

### Metrikler ve alarm (`OPS-02`)

`GET /api/v1/metrics`: Prometheus metni. `Authorization: Bearer <METRICS_TOKEN>` gerekir (en az 32 karakter); tanımlı değilse `404`, yanlışsa `401`. İçerik yalnız sayıdır: veritabanı/Redis durumu, çalışma süresi, kuyruk başına iş sayıları, son 1 saatin senkron sonuçları.

`ALERT_EMAIL` tanımlıysa backend dakikada bir denetler; sorun başlayınca ve düzelince birer e-posta gönderir: veritabanı veya kuyruk Redis erişilemiyor, kuyrukta `ALERT_QUEUE_FAILED` (10) üstü başarısız ya da `ALERT_QUEUE_WAITING` (100) üstü bekleyen iş, son 1 saatte en az 5 senkronun yarısı başarısız. Durum süreç belleğindedir: yeniden başlatmada açık alarm yeniden gönderilir, çok örnekte her örnek ayrı gönderir.

Çöken uygulama kendini bildiremez: prod'da `/health` için ayrıca dış uptime denetimi kurulmalıdır. Kamuya açık proxy `/api/v1/metrics` yolunu yayınlamamalıdır.

## Stok yenileme önerisi (AIE-04)

`GET /api/v1/reports/restock?lead_days=7&cover_days=30&company_id=` — `inventory:read`, firma kapsamı uygulanır. LLM kullanılmaz: günlük satış = son 28 günün net satış hareketleri (satış − iptal − iade) ortalaması; önerilen adet = hız × (tedarik + hedef gün) − satılabilir − açık satın alma siparişlerinde bekleyen. Yalnız adet gereken varyantlar döner, en az günü kalan önce. `meta.backtest`: aynı yöntemin son 14 gündeki hatası (`mae`, `wape`; satış yoksa `null`). Mevsimsellik ve kampanya etkisi hesaba katılmaz.

## Pazaryerine gönderilen stok (ATP)

Trendyol, Hepsiburada, n11 ve Amazon stok gönderimlerinde ve Trendyol yeni ürün oluşturmada miktar = eldeki − ayrılmış − güvenlik stoğu (`product_variants.safety_stock`, varsayılan 2), en az 0. Eldeki miktarı güvenlik stoğu kadar veya daha az olan ürün pazaryerine 0 gider. Stok satırı olmayan varyant gönderilmez. Gönderim yine kullanıcı başlatınca çalışır; otomatik gönderim yoktur. Depo ekranı ve otomasyon kuralları satılabilir stoğu (eldeki − ayrılmış) kullanmaya devam eder.

## Kural motoru: elle uygulama, istisna işareti, fatura durdurma ve katalog aksiyonları

Otomatik veya zamanlanmış çalıştırma yoktur; pazaryerine otomatik çağrı yapılmaz. Etkin (`isActive = true`) ve silinmemiş kuralların şu aksiyonları yerel kayıtlara uygulanır:

- **Sipariş aksiyonları (`FLAG_EXCEPTION`, `HOLD_INVOICE`)**: son 100 gönderilmemiş siparişe uygulanır. `HOLD_INVOICE` yalnızca yerel fatura durdurması (`invoiceHoldAt`, `invoiceHoldNote`) koyar; sipariş durumu (`status`), stok, fiyat, tutar, kesilmiş faturalar veya kargo değişmez.
- **Katalog aksiyonları (`RAISE_PRICE_PERCENT`, `ADD_TITLE_SUFFIX`)**: yalnızca **tek koşulu** `{ field: "atp_stock", operator: "<" | "<=", value: tam sayı ≥ 1 }` olan kurallarda çalışır (`< N` için eşik `N - 1`, `<= N` için `N`). Diğer koşul biçimleri veya geçersiz parametreler (`RAISE_PRICE_PERCENT` için `0 < p ≤ 100` dışı, `ADD_TITLE_SUFFIX` için kırpılmış 1–40 karakter dışı) uygulanmaz ve kural başına bir kez `unsupportedActions` sayacına eklenir (sipariş başına sayılmaz). Kapsam kuralın `companyId`'sidir; boşsa tenant'ın tüm aktif firmalarıdır. Deposu olmayan firmalar atlanır; stok satırı olmayan varyant asla 0 sayılmaz.
  - `RAISE_PRICE_PERCENT`: fiyat yazmaz; `AutomationsService` üzerinden `channel = "trendyol"`, `stockOperator = "lte"`, `stockBasis = "atp"` ile bağlı `automation_rules` kaydını açar/günceller ve değerlendirerek onay bekleyen fiyat önerileri üretir. Fiyat hep liste fiyatından hesaplanır (tekrarda katlanmaz) ve yalnız kullanıcı Otomasyonlar ekranında onaylayınca yazılır. Aynı varyant + kanalda başka bir kuralın `pending` önerisi varsa yeni öneri açılmaz (`skipped.duplicate`). Kanal fiyatı hedeften yüksek veya eşitse öneri açılmaz (`skipped.notRaise`). Bağlı kayıt Otomasyonlar ucundan açılıp kapatılamaz ve değerlendirilemez (409 `AUTOMATION_MANAGED`); kural kapanınca veya silinince kapanır, bekleyen önerileri `stale` olur.
  - Stoku kısmen bilinen ürüne (bazı varyantların stok kaydı yok) ek konmaz. Ad ve ek 100 karakteri aşarsa Trendyol'a yalnız ad gider. Her uygulama, kapalı veya silinmiş kurallardan kalan otomasyon ve ekleri de temizler.
  - `ADD_TITLE_SUFFIX`: `products.name` alanını değiştirmez; geri alınabilir `products.title_suffix` / `title_suffix_rule_id` kolonlarını günceller. Ürünün ATP'si yalnız stok satırı olan varyantlarının toplamıdır; hiç stok satırı olmayan ürün değerlendirilmez. Toplam ≤ eşik ise yalnız `title_suffix` boş (`NULL`) ürünlere ek yazılır (başka kuralın eki ezilmez); toplam > eşik ise yalnız aynı kuralın koyduğu ek kaldırılır. Ek Trendyol'a yalnız elle başlatılan `content-push` ile gider.
- `SET_CARRIER`: kargoyu değiştirmez; `created` / `picking` durumundaki Trendyol siparişine yerel öneri yazar (`suggestedCarrier`, sayaç `carriersSuggested`). Mevcut firma aynıysa veya öneri varsa atlanır; kaldırılan öneri aynı kuralla geri gelmez. Trendyol'da karşılığı olmayan firma adı `unsupportedActions` sayılır. Gönderim yalnız kullanıcının onayıyla `POST /orders/:id/channel-carrier` üzerinden olur. `desi` = varyant desisi × adet toplamı; desisi girilmemiş bir kalem varsa bilinmez ve kural eşleşmez.
- Kural kapatıldığında (`PATCH /api/v1/rules/:id/toggle`) veya silindiğinde (`DELETE /api/v1/rules/:id`), bağlı `automation_rules` kapatılır, bekleyen önerileri `stale` olur ve kuralın koyduğu `products.title_suffix` değerleri audit kaydıyla kaldırılır.

### POST /api/v1/rules/apply

Açıklama: Etkin ve silinmemiş kuralları son 100 gönderilmemiş siparişe (üyenin `orders:write` kapsamındaki firmalar) ve kapsamındaki aktif firmaların ATP stoklarına elle uygular (`RuleEngineController`, `@Controller('rules')`, `POST /api/v1/rules/simulate` ile aynı önek). `companyId` dolu kural yalnız o firmanın kayıtlarına uygulanır (aynı süzgeç `POST /api/v1/rules/simulate` için de geçerlidir). `FLAG_EXCEPTION` ve `HOLD_INVOICE` birbirinden bağımsız çalışır ve aksiyon bazlı `rule_engine_logs` tekrar koruması kullanır (`action_taken` öneki `'FLAG_EXCEPTION'` veya `'HOLD_INVOICE'`). Etkin ve çalıştırılabilir bir katalog aksiyonu (`RAISE_PRICE_PERCENT` veya `ADD_TITLE_SUFFIX`) varsa, hiçbir sipariş veya katalog kaydı yazılmadan önce tenant düzeyinde `products:write` yetkisi de aranır; yetki yoksa aksiyon atlanmaz, istek `403 FORBIDDEN` döner. `flagged`, `alreadyFlagged`, `skippedByLog` ve `held` sipariş; `priceSuggestions` açılan fiyat önerisi; `titleSuffixAdded` / `titleSuffixRemoved` eklenen/kaldırılan başlık eki; `unsupportedActions` desteklenmeyen aksiyon sayar.
Yetki: Bearer token + tenant düzeyinde `orders:write` (çalıştırılabilir katalog kuralı varsa ayrıca tenant düzeyinde `products:write`; firma düzeyi üyeler `403 FORBIDDEN`).
İstek: Gövde yok.
Yanıt: `200` `{ "data": { "rules": 2, "orders": 12, "flagged": 2, "alreadyFlagged": 1, "skippedByLog": 3, "held": 1, "carriersSuggested": 1, "priceSuggestions": 4, "titleSuffixAdded": 3, "titleSuffixRemoved": 1, "unsupportedActions": 1 } }`
Hatalar: `401`, `403 FORBIDDEN`
BFF: `POST /api/bff/rules/apply`

### POST /api/v1/orders/:id/clear-rule-flag

Açıklama: Sipariş üzerindeki yalnız `RULE_FLAG` istisna işaretini ve notunu temizler (`exceptionType = null`, `exceptionNote = null`) ve aynı işlemde `audit_logs` (`module: "orders"`, `action: "UPDATE"`, `entityType: "Order"`) kaydı yazar. Diğer istisna türleri (`SLA_CRITICAL`, `LOSS_ORDER`, `MISSING_ADDRESS`, `STOCK_CONFLICT`) temizlenmez (`404`).
Yetki: Bearer token + siparişin firmasında `orders:write` (firmada rol yok veya başka tenant `404`, yazma izni yok `403`).
İstek: Gövde yok.
Yanıt: `200` `{ "data": { "id": "<uuid>", "cleared": true } }`
Hatalar: `401`, `403`, `404 NOT_FOUND` (sipariş yok, erişim yok veya `exceptionType !== 'RULE_FLAG'`)
BFF: `POST /api/bff/orders/:id/clear-rule-flag`

### POST /api/v1/orders/:id/release-invoice-hold

Açıklama: Sipariş üzerindeki yerel fatura durdurmasını kaldırır (`invoiceHoldAt = null`, `invoiceHoldNote = null`) ve aynı işlemde `audit_logs` (`module: "orders"`, `action: "UPDATE"`, `entityType: "Order"`, önce/sonra) kaydı yazar. Kaldırılan durdurma aynı kural tarafından tekrar uygulanmaz.
Yetki: Bearer token + siparişin firmasında `orders:write` (firmada rol yok veya başka tenant `404`, yazma izni yok `403`).
İstek: Gövde yok.
Yanıt: `200` `{ "data": { "id": "<uuid>", "released": true } }`
Hatalar: `401`, `403`, `404 NOT_FOUND` (sipariş yok, erişim yok veya aktif fatura durdurması yok)
BFF: `POST /api/bff/orders/:id/release-invoice-hold`

### Fatura kesmede durdurma engeli (`ORDER_INVOICE_HELD`)

`POST /api/v1/e-invoices/:id/issue` çağrısında `invoiceType !== 'IADE'` olan bir fatura için siparişin yerel fatura durdurması aktifse, fatura `sending` durumuna alınmadan önce işlem içinde `409 Conflict` `{ "code": "ORDER_INVOICE_HELD", "message": "Bu siparişin faturası kural tarafından durduruldu; önce Siparişler listesinden durdurmayı kaldırın" }` döner. Entegratöre istek gitmez, aylık kota ayrılmaz, fatura `draft` kalır. Durdurulmuş siparişe yeni taslak da açılmaz (`POST /api/v1/e-invoices` aynı kodla `409`). Kontrol sipariş satırını kilitler: aynı anda çalışan kural, gönderilmekte olan faturayı görür. Satış faturası gönderilmiş, gönderiliyor veya sonucu belirsiz sipariş kuralla durdurulmaz. İade faturaları (`invoiceType = 'IADE'`) bu engelden etkilenmez. Trendyol'a elle `invoiced` durumu bildirmek fatura kesmediği için kapsam dışıdır.

## Fatura muhasebe dökümü (EFT-05)

`GET /api/v1/companies/:companyId/e-invoices/export?month=YYYY-MM` — e-fatura yönetim yetkisi. Gönderim tarihi (İstanbul) o ayda olan `sent` ve `cancelled` faturalar XLSX olarak: tarih, tür, senaryo, ETTN, belge no, sipariş kimliği, durum, mod, para birimi, matrah, KDV, toplam, iskonto. Alıcı kişisel verisi yoktur. 10.000 satır üstü 422 `REPORT_TOO_LARGE`. Logo/Mikro/Paraşüt'e özel içe aktarma biçimi yoktur.

## INT-HB-01 Hepsiburada

`POST /api/v1/companies/:companyId/channel-accounts/:accountId/hepsiburada/listings-pull` ve aynı kökte `POST catalog-match` gövdesiz çalışır. Açık Hepsiburada portalı ve `channels:manage` gerekir. 202 senkron işini döndürür. Her iki iş mevcut varyantı satıcı SKU ile eşler. Eşleşmeyen kayıt ürün oluşturmaz. Bağlantı testi ortak `test-connection` ucundadır.

#### Hepsiburada sipariş çekme ve yazmalar (INT-HB-03)

Uçlar, gövdeler ve kaynak notları: `docs/superpowers/tasks/2026-12-27-hb03-contract.md`.

- `POST .../hepsiburada/orders-pull` `{ days: 1–14 }`: açık kalemler, paketler, kargolanan, teslim edilemeyen, teslim edilen ve iptal listelerini okuyup sipariş numarasına göre birleştirir. Açık kalemi olan sipariş `created`; yoksa durum en geride kalan paketindir. Saat dilimi olmayan tarih Türkiye saatidir.
- `orders/{id}/hepsiburada/`: `package`, `unpack`, `carriers`, `carrier`, `ship`, `deliver`, `cancel`, `label`. Yazmalar canlıdır, `SYNC_LIVE_CALLS` kapalıyken 422. Paket numarası her istekte canlı sipariş detayından okunur. Net yanıt yoksa 504 `CHANNEL_RESULT_UNKNOWN`: yeniden göndermeden önce siparişleri çekin.
- `.../hepsiburada/claims/waiting`, `/{claimNumber}/accept`, `/{claimNumber}/reject`.
- Bilinen sınırlar: çok kalemli siparişte kargo firması paketlemeden önce değiştirilemez; birden çok pakete bölünmüş sipariş desteklenmez; kısmi iptalde yerel kalem ve stok ayırması sipariş kapanana kadar değişmez; iade kabulü stoğu artırmaz. Canlı hesapla denenmedi.

#### n11 sipariş çekme ve yazmalar (INT-N11-03)

Uçlar, gövdeler ve kaynak notları: `docs/superpowers/tasks/2026-12-29-n11-03-contract.md`.

- `POST .../n11/orders-pull` `{ days: 1–14 }`: güncelleme tarihine göre (`orderByField=true&orderByDirection=DESC`) sevkiyat paketlerini okur; her paket ayrı yerel sipariş olur (`orderNumber/packageId`). `Unpacked` paketler yerel stoğu çift ayırmamak için `cancelled` olarak işlenir.
- `orders/{id}/n11/`: `POST approve` (`{}` → `{ approved, refused }`, yalnızca canlı durumu `Created` olan satırlar), `GET cargo` (`orders:read`, `Cache-Control: no-store`, canlı kargo ve kampanya kodu), `POST cancel` (`{ itemId, quantity, reasonId }` → `{ itemId, quantity }`, yalnızca canlı durumu `Picking` olan satır). Yazmalar canlıdır, `SYNC_LIVE_CALLS` kapalıyken 422. Net yanıt yoksa 504 `CHANNEL_RESULT_UNKNOWN`: yeniden göndermeden önce siparişleri çekin.
- `.../n11/claims/waiting` (en çok 5 sayfa; `meta.truncated`), `/{claimId}/approve` (`{}`), `/{claimId}/reject` (`{ reasonId, note }`). Yetki: `channels:manage` + `orders:write`. Alıcı kişisel verisi okunmaz ve ret notu denetime yazılmaz.
- Bilinen sınırlar: yerel sipariş durumu ve stok yazmalarla değişmez (durum sonraki çekmede gelir, iade kabulü stoğu artırmaz); `Created` sipariş iptali yalnız n11 panelinden yapılır; paket bölme, lojistik toplama, işçilik bedeli ve iade erteleme kapsam dışıdır. Canlı hesapla denenmedi.

#### Platform yöneticisi: mağazalar (OPS-04 aşama 3)

Yalnız platform oturumu (mağaza belirteci 401; `PLATFORM_JWT_SECRET` yoksa 404).

- `GET /api/v1/platform/stores?search=&page=`: 20'lik sayfa; ad, slug, plan, durum, oluşturma, sahip e-postaları, kullanıcı ve firma sayısı, açık portallar. Görüntüleme platform kaydına yazılır.
- `POST /api/v1/platform/stores/{id}/suspend` ve `/resume`: `{ reason (1–200), code }`. `code` yeni bir TOTP kodudur (reddedilirse 403 `PLATFORM_CODE_REFUSED`; giriş ile aynı kilit). Mağaza denetim kaydına yazılır, sahibe e-posta gider. Aynı duruma tekrar geçiş bir şey yapmaz.
- `POST /api/v1/platform/stores/portals`: `{ tenantIds (1–50), modules, status: active|disabled, reason }`. Her mağaza kendi işleminde hep-ya-hiç; yanıt `{ changed, failed: [{ tenantId, message }] }`.


#### Destek erişimi (OPS-04 aşama 5)

Platform tarafı (yalnız platform oturumu):

- `POST /api/v1/platform/support` `{ tenantId, reason (1–200), minutes (15–240, varsayılan 60) }`: talep açar; mağaza sahibine e-posta gider. Aynı mağaza için açık talep varsa 409; askıdaki mağaza 409.
- `GET /api/v1/platform/support`: yöneticinin son 50 talebi.
- `GET /api/v1/platform/support/{grantId}/{view}?page=`: `view` = `overview | companies | users | products | orders | sync-jobs | channels | audit`; sayfa 50 satır. Onaysız, süresi dolmuş, iptal edilmiş veya askıdaki mağaza 403; başka yöneticinin talebi 404. Her okuma, veri dönmeden önce mağaza denetim kaydına yazılır ve `READ ONLY` işlemde yapılır.

Mağaza tarafı (yalnız mağaza sahibi; abonelik bitmiş olsa da açık):

- `GET /api/v1/support-access`: son 50 talep.
- `POST /api/v1/support-access/{id}/approve` `{ password, code? }`: 2FA açıksa `code` zorunlu; süre onayda başlar. Yanlış parola veya kod 403 ve mağaza denetim kaydına yazılır. Yanıtlanmayan talep 24 saatte düşer.
- `POST /api/v1/support-access/{id}/reject`, `/revoke`.

Askıya alma, bekleyen ve onaylı tüm destek taleplerini iptal eder.

## Portal satın alma (OPS-04 aşama 4, yalnız test ödemesi)

Hepsi `users:manage` ister. Fiyatlar yer tutucudur; satış yalnız `PAYMENT_PROVIDER=mock` iken (geliştirme/test) açıktır, aksi halde `503 PORTAL_SALES_CLOSED`.

- `GET /billing/portals`: portallar, fiyat, açık/kapalı, dönem sonu, satılamama nedeni (`open`, `closed_by_admin`).
- `POST /billing/portals/checkout` `{ modules[], idempotencyKey, returnUrl }`: tutar sunucuda hesaplanır.
- `POST /billing/portals/test-payment` `{ sessionId }`: mock ödemeyi tamamlar; portal imzalı webhook akışıyla 30 gün açılır, kalan süre korunur.

## Trendyol sipariş webhook'u (INT-04)

- `POST /api/hooks/ty/{tenantId}/{accountId}` (BFF; backend: `/api/v1/public/webhooks/ty/...`). Oturum yok; `x-api-key` zorunlu. Gövde okunmaz ve iletilmez. Yanıt: 200 kabul, 401 yanlış anahtar, 404 kapalı/bilinmeyen hesap, 429, 503 yeniden gönder.
- `GET /api/v1/companies/{companyId}/channel-accounts/{accountId}/webhook` (`channels:manage`): `{ url, authenticationType: "API_KEY", apiKey }`.
- Ayar: `PUBLIC_WEBHOOK_BASE_URL` (https, `app.` adresi) ve `WEBHOOK_SECRET` (en az 32 karakter). İkisi yoksa rota yoktur.
- Trendyol'a webhook kaydı elle ve kullanıcı onayıyla yapılır; kod kayıt çağrısı yapmaz.

## URL'den ürün içe aktarma (IMP-03)

- `POST /api/v1/imports/products/jobs/from-url` `{ companyId, url }` (`products:write`). Sunucu CSV'yi indirir, kuyruklu içe aktarma (IMP-02) ile aynı yanıtı döner. Yalnız herkese açık `https` (443), yönlendirme yok, 10 sn, IMP-02 boyut sınırı, mağaza başına dakikada 10. Kodlar: `URL_NOT_ALLOWED`, `URL_UNREACHABLE`, `URL_TOO_LARGE`, `URL_NOT_CSV`.
- Yalnız şablon biçimindeki CSV; HTML sayfası kazıma yok.

## Reklam harcaması (CMP-02)

Yalnız dosyadan içe aktarma (CSV; `.xlsx` tarayıcıda aynı CSV metnine çevrilir). Kanalların reklam API'leri bu görevin kapsamı dışındadır; hiçbir kanala istek gönderilmez.

### POST /api/v1/companies/:companyId/ad-spend/import

`products:write`. Gövde `{ csv, dryRun? }`; `dryRun` varsayılan `true` (hiçbir şey yazılmaz). Sınır: 95.000 bayt, 1000 veri satırı.

Kolonlar: `tarih` (YYYY-AA-GG veya GG.AA.YYYY), `kanal`, `kampanya`, `sku`, `barkod`, `harcama`, `para_birimi` (boşsa TRY). Her satırda `kampanya`, `sku` veya `barkod` dolu olmalıdır.

- `kampanya`, Kampanyalar ekranındaki (CMP-01) aynı kanaldaki, iptal edilmemiş bir kampanyanın adıdır. Aynı adlı birden çok kampanya varsa harcama tarihini kapsayan tek kampanya seçilir.
- `sku` / `barkod` firmanın aktif varyantıyla eşleşir.
- `=`, `+`, `-`, `@`, sekme veya CR ile başlayan hücre reddedilir (formül enjeksiyonu).
- Bir satır bile hatalıysa hiçbir şey yazılmaz; yanıt `errors: [{ row, column, message }]` taşır.
- Harcamanın kimliği gün + kanal + kampanya + varyanttır. Aynı dosya yeniden yüklenirse harcama çoğalmaz (`unchanged`). Aynı kimlikte farklı tutar veya para birimi öncekinin yerine geçer (`updated`); eski bir dosyayı yeniden yüklemek de yeni tutarı ezer. Dosya içinde aynı kimlik iki kez yer alamaz.

Yanıt: `{ data: { dryRun, rows, errors, created, updated, unchanged } }`. Yazma yapan içe aktarma audit kaydı bırakır (`module: ad-spend`).

### GET /api/v1/companies/:companyId/ad-spend

`products:read`. Sorgu: `page`, `per_page` (en çok 100), `from`, `to`, `channel`, `campaign_id`. Yanıt: satırlar (`date`, `channel`, `amount`, `currency`, `campaign`, `variant`) ve `meta.totals` (süzülen tüm kayıtlar için para birimi başına toplam).

Silme uç noktası yoktur; yanlış yüklenen bir satır `harcama` = 0 ile yeniden yüklenerek sıfırlanır.

## Arka plan temizleme (IMG-03)

### POST /api/v1/companies/:companyId/ai-upload/background-clean

Ürün görselinin arka planını beyaza çevirir. **Kural tabanlı, dış çağrı yok, maliyet 0.** Yalnızca kenarlardan erişilebilen düz ve tek renkli zeminlerde çalışır; desenli veya karmaşık zeminde `needs-provider` döner (gerçek bir AI sağlayıcısı gerekir) ve hiçbir şey yazılmaz. **Orijinal görsel hiçbir zaman değişmez veya silinmez.**

İzin: `products:write`. Gövde: `productId` (UUID), `imageId` (UUID, isteğe bağlı; yoksa ana görsel), `apply` (boolean, varsayılan `false`).

- `apply=false`: yalnızca öneri. `{ data: { status: 'ready', previewBase64, contentType: 'image/jpeg', width, height, applied: false } }`. Kaydedilmez.
- `apply=true`: sonuç **yeni görsel** olarak eklenir (görsel sınırı dolmuşsa mevcut hata). `{ data: { status: 'ready', applied: true, newImageId, ... } }`. Audit: `module: ai-upload`, `AiBackgroundClean`.
- `{ data: { status: 'needs-provider', reason, provider, applied: false } }` düz zemin yoksa.

Geçersiz gövde 422, başka tenant'ın ürünü 404.

### POST /api/v1/ai-assistant/ask

AIE-02 ikinci dilim: salt-okunur stok sorusu. İzin: `inventory:read`. Yazma, yeni tablo ve migration yok.

- İstek: `{ question: string (2-500 karakter), company_id?: uuid }`.
- Sunucu, kullanıcının yetkisiyle okunabilen toplu stok özetini (`ReportsService.stock`, son 30 gün) en çok 40 kısa gerçeğe çevirir ve `ai-engine` üzerinden sağlayıcıya yollar. Firma kapsam dışıysa veri boştur, ayrıntı sızmaz. Maliyet gerçeği yalnız maliyet izni olan kullanıcıya girer; müşteri verisi girmez.
- Soru ve gerçekler enjeksiyon/PII temizliğinden geçer, cevap da temizlenir. Gerçekler cevabı içermiyorsa cevap `Bu bilgi elimdeki verilerde yok.` olur.
- Yanıt `200 { data: { answer, facts_used, provider, model } }`. Ham gerçekler dönmez.
- Hatalar: soru çok uzun/kısa `422`, izin yok `403`, aylık AI kotası dolu `403 AI_QUOTA_EXCEEDED`, sağlayıcıya ulaşılamıyor `503 AI_PROVIDER_UNAVAILABLE`. Kota yalnız gerçek sağlayıcı çağrısında harcanır.
- `rule` sağlayıcısı dış çağrı yapmadan anahtar kelimeyle (stoksuz, kritik stok, en çok satan, maliyet, toplam) cevap kurar.

## Kampanya önerisi (CMP-03)

### GET /api/v1/companies/:companyId/campaign-advice

Başlamış (aktif veya bitmiş) kampanyalar için kural tabanlı bütçe ve indirim önerisi. Kampanya (CMP-01), reklam harcaması (CMP-02) ve kâr motoru (PRF-02) yalnızca ilgili modüllerin servisleri üzerinden okunur. **Salt okunur:** hiçbir kampanya, fiyat veya bütçe değişmez; yazma ucu yoktur. Dış çağrı yapılmaz.

İzin: `orders:read` ve `products:write` (maliyet görünür). Sorgu: `campaign_id` (UUID, isteğe bağlı), `limit` (1–10, varsayılan 5). Tenant başına dakikada 20 istek. Geçersiz sorgu 422, bilinmeyen kampanya 404 `CAMPAIGN_NOT_FOUND`.

Yanıt: `{ data: [öneri...], meta: { provider: 'rule', readOnly: true, notes } }`.

## Kural tabanlı otomasyonlar (AIE-03)

Okuma `products:read`, yazma `products:write` (firmadaki rol; rol yok `404`, izin yok `403`). Ayrıntı: `superpowers/specs/2026-12-16-aie03-automation-rules-design.md`.

- `GET /api/v1/automations/rules?company_id=` → `200` kural listesi.
- `POST /api/v1/automations/rules` `{ companyId, name, channel, stockOperator: "lte"|"gte", stockThreshold, percent: "-10" }` → `201`. `channel` `list` olamaz; `percent` metin, `-50`…`100`, en çok 2 ondalık (`422`).
- `PATCH /api/v1/automations/rules/:id` `{ isActive }` → `200`.
- `POST /api/v1/automations/rules/:id/evaluate` → `200 { created, skipped: { noStock, noListPrice, notMatched, unchanged, guard, currency, duplicate } }`. Veri değiştirmez, yalnızca öneri yazar; `stockBasis = "atp"` kuralları yayınlanabilir (ATP) stoğu, `"sellable"` kuralları satılabilir stoğu kullanır. Aynı varyant ve kanal için başka bir kuralın `pending` önerisi varsa yeni öneri açılmaz (`skipped.duplicate`). Kapalı kural `409 RULE_INACTIVE`, deposuz firma `409 STOCK_NOT_TRACKED`.
- `GET /api/v1/automations/suggestions?company_id=&status=` (varsayılan `pending`, son 200) → `200`.
- `POST /api/v1/automations/suggestions/:id/approve` → `200`; fiyatı yazar (idempotent). Onay anında kuralın `stockBasis` değerine göre (`atp` veya `sellable`) stok koşulu yeniden denetlenir. Koşullar değiştiyse `409 SUGGESTION_STALE`, reddedilmiş/bayat öneri `409 SUGGESTION_NOT_PENDING`.
- `POST /api/v1/automations/suggestions/:id/reject` → `200` (idempotent); uygulanmış/bayat öneri `409 SUGGESTION_NOT_PENDING`.

## Pazaryeri müşteri soruları (Trendyol Soru-Cevap)

Sorular salt okuma ile çekilir; pazaryerine yazan tek uç nokta aşağıdaki `answer`'dır ve yalnız kullanıcının onayladığı tek yanıtı gönderir (otomatik yanıt ve otomatik yeniden deneme yoktur). Müşteri kimliği (`customerId`) ve kullanıcı adı (`userName`) saklanmaz, loglanmaz ve yanıtta dönmez (KVKK veri minimizasyonu).

- `POST /api/v1/companies/:companyId/channel-accounts/:accountId/trendyol/questions-pull` — Yetki: `channels:manage` + firmada `orders:write`. Gövde: `{ days?: 1..60 }` (varsayılan `30`). Yanıt `202` `{ data: { syncJobId, duplicate } }`; aynı dakika + `days` için aynı işi döner. Arka plan işi (`trendyol.questions.pull`) 14 günlük pencerelerde sayfa başına en çok 50 soru okur; aralık, yerelde hâlâ bekleyen en eski soruya kadar (en çok 60 gün) genişler (Trendyol dokümanı tarih süzgecinin hangi tarihe baktığını söylemez). Bir pencere sayfa sınırını aşarsa iş `CHANNEL_PAGE_LIMIT` ile düşer (`SYNC_LIVE_CALLS` kapalıyken `SYNC_LIVE_CALLS_DISABLED` ile düşer). Geçersiz `days` `422`.
- `GET /api/v1/channel-questions?status=&page=&per_page=&company_id=` — Yetki: `orders:read`; üyenin yetkili olduğu firmalarla (`companyScope`) sınırlıdır, başka firmanın verisi dönmez. `status` ∈ `WAITING | ANSWERED | REPORTED | REJECTED | UNANSWERED`; `per_page` en çok 100 (varsayılan 20). Sıralama: `askedAt` azalan, `id` artan. Yanıt `200`: `{ data: [{ id, channel, companyId, channelAccountId, status, question, productName, productRef, productUrl, answer, askedAt, answeredAt }], meta: { page, per_page, total, waiting } }`. `meta.waiting` kapsamdaki toplam `WAITING` soru sayısıdır (sayfadan ve `status` filtresinden bağımsız). Silinmiş veya pasif kanal hesabının soruları bekleyen sayılmaz (`status=WAITING` süzgeci dahil); süzgeçsiz listede kalır. `productUrl` yalnız `https:` protokolünde ve `trendyol.com` / `*.trendyol.com` ana makinesindeyse saklanır, aksi halde `null`.
- `POST /api/v1/companies/:companyId/channel-accounts/:accountId/trendyol/questions/:questionId/answer` — **Trendyol'a yazar** (`POST /integration/qna/sellers/{sellerId}/questions/{id}/answers`). Yetki: `channels:manage` + firmada `orders:write`. `questionId` yerel kayıt kimliğidir. Gövde: `{ text }`, baştaki ve sondaki boşluk atıldıktan sonra 10–2000 karakter. Başarı `200`: `{ data: { id, status: "ANSWERED", answer, answeredAt } }`; yerel kayıt da yanıtlandı olur. Sınır: kullanıcı başına dakikada 20, aynı soru dakikada 1. Hatalar: `422 VALIDATION_ERROR | CHANNEL_NOT_SUPPORTED | CHANNEL_ACCOUNT_INACTIVE | SYNC_LIVE_CALLS_DISABLED`, `404 NOT_FOUND`, `409 QUESTION_NOT_WAITING`, `429`, `502` (Trendyol kabul etmedi), `504 CHANNEL_RESULT_UNKNOWN` (zaman aşımı veya 5xx; yanıt gitmiş olabilir, önce sorular yeniden çekilir). Trendyol yanıtı yasaklı kelimeye takarsa soru sonraki çekimde yeniden `WAITING` olur. Denetim kaydına yanıt metni yazılmaz, yalnız uzunluğu yazılır.

## Pazaryeri Buybox takibi (Trendyol Buybox)

Salt okuma; pazaryerine fiyat yazma veya otomatik fiyat koruma uç noktası yoktur.

- `POST /api/v1/companies/:companyId/channel-accounts/:accountId/trendyol/buybox-pull` — Yetki: `channels:manage` + firmada `products:write`. Gövdesiz (`{}`); dakikalık idempotency anahtarıyla `202` `{ data: { syncJobId, duplicate } }` döner. Arka plan işi (`trendyol.buybox.pull`) hesabın bağlı varyantlarını 10'arlı gruplar halinde Trendyol `buybox-information` ucundan okur (her çağrı öncesi hız sınırı, `SYNC_LIVE_CALLS` kapalıysa istek yapmaz). Bir varyanta birden çok barkod bağlıysa yalnız biri okunur (varyantın kendi barkodu öncelikli), diğerleri `skipped` sayılır. Tek işte en çok 5000 varyant işlenir; aşılırsa işlenenler yazıldıktan sonra `CHANNEL_PAGE_LIMIT` ile düşer ve sınırın dışında kalanlar sonraki işlerde de okunmaz (bağ kimliği sırası sabittir; silinmiş varyantların bağları da sınıra sayılır). Trendyol bir grubu reddederse (`CHANNEL_REJECTED_*`) kalan gruplar yine okunur, iş sonunda bu hatayla düşer; art arda 5 ret işi durdurur. Yanıtta dönmeyen barkod `skipped` sayılır ve önceki kaydı değiştirilmez.
- `GET /api/v1/channel-buybox?status=&page=&per_page=&company_id=` — Yetki: `products:read`; üyenin yetkili olduğu firmalarla (`companyScope`) sınırlıdır. Yalnız aktif ve silinmemiş kanal hesabı ile silinmemiş varyant/ürün kayıtları listelenir ve sayılır. `status` ∈ `WON | LOST | UNKNOWN` (yalnız `buybox_order` üzerinden: `1` → `WON`, `> 1` → `LOST`, `null` → `UNKNOWN`); `per_page` en çok 100 (varsayılan 20). Sıralama: `LOST`, `UNKNOWN`, `WON`; ardından `checkedAt` azalan, `id` artan. Yanıt `200`: `{ data: [{ id, channel, companyId, variantId, sku, productName, barcode, status, order, buyboxPrice, secondPrice, thirdPrice, hasMultipleSeller, ourPrice, checkedAt }], meta: { page, per_page, total, won, lost, unknown, lastCheckedAt } }`. Para alanları iki ondalıklı metindir; `ourPrice` varyantın `trendyol` kanal fiyatıdır (yoksa `null`). `won`, `lost`, `unknown` ve `lastCheckedAt` durum süzgecinden ve sayfalamadan bağımsızdır. Satırlar ve sayılar tek `RepeatableRead` işleminde okunur.

## Toplu işlem sınırları

Kullanıcı başına, dakikada (aşımda `429 TOO_MANY_REQUESTS` + `Retry-After`): dışa aktarma 20 (satış ve stok raporu, fatura dökümü, `GET /auth/me/export` birlikte), içe aktarma 30 (mutabakat, reklam gideri, masaüstü FaturaKes önizleme ve aktarma birlikte).
