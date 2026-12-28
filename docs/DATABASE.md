# Veritabanı

## RPT-02 alış maliyeti ön koşulu (2026-11-26)

`product_variants`: `purchase_cost NUMERIC(12,2) NULL`, `cost_currency CHAR(3) NULL`, `purchase_cost_updated_at TIMESTAMPTZ NULL`. Üçü birlikte null veya birlikte dolu; tutar >= 0, para birimi TRY/USD/EUR. Eski satırlar null kalır. Güncel KDV hariç birim alış maliyeti elle girilir, geçmiş muhasebe değeri değildir. Down migration maliyet varsa durur; dev'e uygulanmaz.

> Veritabanı motoru: PostgreSQL. ORM: Prisma. Bu doküman taslak şemadır; migration yazılmadan önce kesinleştirilecek.

## Multi-tenant

- `tenants` tablosu: id, name, slug (unique), plan, is_active, deleted_at.
- `tenants` dışındaki tüm iş tablolarında `tenant_id` zorunludur ve indekslidir.
- Tekil alanlar tenant içinde tekildir: örn. `(tenant_id, sku)`.
- Tenant'a ait tablolarda `(tenant_id, id)` tekildir. Tenant'a ait tablolar arası yabancı anahtarlar composite'tir: `(tenant_id, user_id)` → `tenant_memberships(tenant_id, user_id)` (Aşama 1'den beri; ilk sürümde `users(tenant_id, id)`). Böylece farklı tenant'ın kaydına bağlantı veritabanında da imkânsızdır (migration `tenant_composite_fks`).

## Kurallar

- Tablo adları İngilizce, çoğul, `snake_case`: `products`, `order_items`.
- Birincil anahtar: `id` (UUID).
- Her tabloda `created_at`, `updated_at` bulunur.
- Silinebilir kayıtlarda `deleted_at` (soft delete).
- Yabancı anahtar adı: `<tablo_tekil>_id`.
- Para: `NUMERIC(12,2)` + `currency CHAR(3)`.

## Taslak Tablolar

### auth (kesinleşti — migration `init_tenants_auth`)
- `users` — id, name, email (global unique), password_hash, is_active, last_tenant_id, email_verified_at, last_login_at, deleted_at (`tenant_id` USR-18'de kaldırıldı)
  - Bir kullanıcı tek bir tenant'a aittir. Email global tekil olduğu için giriş yalnızca email + şifre ile yapılır; tenant kullanıcıdan çözülür.
- `roles` — id, tenant_id, name, permissions (`text[]`, örn. `products:read`) — `(tenant_id, name)` tekil
- `user_roles` — tenant_id, user_id, role_id — birincil anahtar `(user_id, role_id)`
- `refresh_tokens` — id, tenant_id, user_id, token_hash (unique, SHA-256), expires_at, revoked_at, replaced_by_id
  - Rotation: kullanılan token `revoked_at` alır, yeni token `replaced_by_id` ile bağlanır. İptal edilmiş token tekrar kullanılırsa kullanıcının tüm token'ları iptal edilir.

### audit (kesinleşti — migration `audit_logs`)
- `audit_logs` — id, tenant_id, actor_user_id, action (`audit_action` enum), module, entity_type, entity_id, before (`jsonb`), after (`jsonb`), ip_address, user_agent, created_at
  - **İstisna:** `updated_at` yoktur; kayıt değiştirilemez. `BEFORE UPDATE OR DELETE` trigger'ı işlemi reddeder.
  - `actor_user_id` yabancı anahtar değildir: kullanıcı silinse de geçmiş korunur.
  - İndeksler: `(tenant_id, created_at)`, `(tenant_id, entity_type, entity_id)`, `(tenant_id, actor_user_id)`.
  - Saklama süresi / arşivleme ileride bir bakım işiyle yapılacaktır (trigger'ı yalnızca `app.allow_audit_purge = 'on'` oturum ayarı aşar).

### companies (kesinleşti — migration `companies`)
- `companies` — id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, postal_code, country (varsayılan `TR`), phone, email, e_invoice_enabled, e_invoice_alias, is_active, created_at, updated_at
  - `(tenant_id, tax_number)` tekil. `tax_number` CHECK: 10 (VKN) veya 11 (TCKN) rakam; kontrol haneleri uygulamada doğrulanır.
  - Silme yok: firma `is_active = false` ile pasife alınır (ileride fatura/sipariş kayıtları firmaya bağlı kalır). Taslaktaki `deleted_at` bu yüzden kullanılmadı.
  - İndeks: `(tenant_id, is_active, legal_name)` (liste ve filtre).
- `user_company_roles` — tenant_id, user_id, company_id, role_id, created_at — PK `(user_id, company_id, role_id)`
  - Composite FK'ler: `(tenant_id, user_id)`, `(tenant_id, company_id)`, `(tenant_id, role_id)`; farklı tenant'ın kaydına bağlanamaz.

### memberships (Aşama 1 yazıldı ve izole kopyada prova edildi — migration `tenant_memberships`; geliştirme veritabanına henüz uygulanmadı)
- Tasarım: [kullanıcı yönetimi spec'i](superpowers/specs/2026-10-28-user-management-design.md).
- `users` global kimlik olur: `last_tenant_id`, `email_verified_at` eklenir; e-posta küçük harfe normalize. `tenant_id` nullable, FK'si kaldırıldı; `tenant_id` Aşama 2'de silinir, kod okumaz. `is_active` kalır: login, refresh ve `JwtAuthGuard` pasif global kullanıcıyı onunla reddeder.
- `tenant_memberships` — tenant_id, user_id, status (`active`|`inactive`), auth_version, joined_at, deactivated_at — PK `(tenant_id, user_id)`. Silinmez (tm_app'te DELETE yok).
- `roles` + `key`, `scope` (`tenant`|`company`), `is_system`; kısmi tekil `(tenant_id, key) WHERE key IS NOT NULL`, tekil `(tenant_id, id, scope)`. Her tenant'ta 5 sistem rolü.
- `user_roles`/`user_company_roles`: `role_scope` generated kolon + FK `(tenant_id, role_id, role_scope) → roles(tenant_id, id, scope)`; FK `(tenant_id, user_id) → tenant_memberships`. `refresh_tokens` da üyeliğe bağlı. `user_company_roles` tekil `(tenant_id, user_id, company_id)`.
- `invitations` — token yalnızca SHA-256 olarak; kısmi tekil `(tenant_id, email) WHERE status='pending'`. Silinmez (tm_app'te DELETE yok). `invitation_status` enum'u `pending`/`accepted`/`revoked`'tır; "süresi dolmuş" ayrı durum değildir, `status='pending' AND expires_at <= now()` ile türetilir (davet servisi için yeni migration gerekmedi). Süresi dolmuş bekleyen davet aynı e-postaya yeni daveti engeller; yeniden gönderme onu yeni token ve süreyle canlandırır. `company_roles` jsonb `[{ companyId, roleId }]`; kabulde firmalar ve roller yeniden okunur.
- Prisma şemasında gösterilemeyenler (yalnızca SQL'de): generated `role_scope` kolonları ve 3 kolonlu kapsam FK'leri, kısmi tekil indeksler, `invitations_email_lowercase` CHECK.
  - **Bu yüzden şema yalnızca `prisma migrate deploy` ile uygulanır.** `prisma migrate dev` / `db push` bu nesneleri drift sayıp silmeye çalışır: kullanılmaz. Bu nesneleri içeren migration'lar elle yazılır; varlıkları `migration-phase1.e2e-spec.ts` içindeki "SQL-only constraints exist after migration" testiyle denetlenir.
- Doğrulama/geri dönüş: `database/migrations-verify/20261029090000/` (`snapshot-before.sql`, `verify-after.sql`, `rollback.sql`). Test: `backend/test/migration-phase1.e2e-spec.ts` (atılabilir `tm_migration_test_*` veritabanında).
- Aşamalar:
  - **Aşama 1** (`20261029090000_tenant_memberships`): yalnızca ekleme; `users.tenant_id`/`is_active` korunur, `rollback.sql` ile geri alınabilir.
  - **Aşama 2** (USR-18; dev DB'ye henüz uygulanmadı): `database/prisma/migrations/20261206120000_drop_users_tenant_id/` — yalnızca `users.tenant_id` kolonunu ve iki indeksini siler. `users.is_active` korunur (global hesap anahtarı; `src/database/pending-migrations.spec.ts` denetler). `_mig_snapshot_*` tabloları 2026-12-18'de dev DB'den silindi (kullanıcı onayıyla); `down.sql` artık çalışmaz. Önceki not: `down.sql` `tenant_id` değerlerini `_mig_snapshot_users`'tan geri yükler; snapshot'ları silmek ayrı, sonraki bir değişikliktir. Deploy sırası: önce `User.tenantId`'siz kod, sonra migration. Aşama 1 `rollback.sql` Aşama 2'den sonra çalışmaz.
- Yedek ve izole prova: `bash database/scripts/backup-and-rehearse.sh <out-dir>` (OPS-08: hedef veritabanının son uygulanan migration'ından sonraki **bekleyen** migration'ları bulur; bekleyen yoksa bunu raporlar ve çıkış 0 verir. Her bekleyen migration için: deploy, varsa klasördeki `verify.sql` satırları (`ad|t/f|ayrıntı`), eski tabloların satır sayıları, ikinci deploy no-op, `down.sql` ters sırayla şemayı birebir geri getirir mi, varsa `rehearsal-seed.sql` ile dolu veride `down.sql` durur mu. Aşama 1 kontrolleri yalnızca Aşama 1 bekliyorken çalışır. Kaynak DB yalnızca `pg_dump` ile okunur; yalnızca `tm_` önekli geçici DB oluşturulur ve silinir; rapor satır içeriği içermez.)
  - `<out-dir>` repo dışında olmalı (dump gerçek kullanıcı verisi içerir; `*.dump` git'e girmez).
  - Kaynak `.env`'deki `POSTGRES_DB`; ona yalnızca `pg_dump` ile okuma yapılır. Oluşturulan/silinen veritabanları `tm_` ile başlar, kaynakla aynı olamaz; yalnızca `tm-postgres` / localhost.
  - Adımlar: `pg_dump -Fc` → `pg_restore --list` → `tm_restore_check`'e geri yükleme ve tablo satır sayısı karşılaştırması → `tm_migration_rehearsal`'a geri yükleme → `snapshot-before.sql` → `prisma migrate deploy` (prisma'ya verilen URL'nin `current_database()`'i önce doğrulanır) → `verify-after.sql` + kullanıcı sayısı/id kümesi, üyelik eşleşmesi, owner ve rol atamaları, e-posta çakışmaları (yalnızca raporlanır) → ikinci `migrate deploy` no-op, `migration.sql`'in doğrudan tekrarı veri değiştirmeden hata verir → `rollback.sql` ayrı kopyada (`tm_rollback_rehearsal`) başarılı; ikinci üyelik eklenmiş kopyada (`tm_rollback_stop_rehearsal`) ve `tenant_id`siz kullanıcı eklenmiş kopyada (`tm_rollback_null_rehearsal`) veri değiştirmeden durur.
  - Çıktı: `<POSTGRES_DB>-<ts>.dump`, `restore-check.txt`, `rehearsal-verify.txt` (yalnızca sayılar ve kontrol adları). Prova veritabanları sonunda silinir. Çıkış 0 = tüm kontroller `ok=t`.

### catalog (CAT-01 yazıldı ve izole veritabanında denendi — migration `catalog_schema`; geliştirme veritabanına henüz uygulanmadı)
- Kapsam: kategori ve marka **tenant** genelidir (tüm firmalar paylaşır); ürün ve varyant bir **firmaya** aittir (`company_id` zorunlu). Firma bazlı yetki CAT-02'de `assertCompanyPermission(user, product.companyId, 'products:write')` ile uygulanır.
- `categories` — id, tenant_id, parent_id, name (150), slug (160), created_at, updated_at, deleted_at
  - Ağaç: `(tenant_id, parent_id)` → `categories(tenant_id, id)` (ON DELETE NO ACTION). `(tenant_id, slug)` yalnızca silinmemiş satırlar arasında tekil (kısmi indeks `categories_tenant_id_slug_active_key`): soft-delete edilen kategorinin slug'ı yeniden kullanılabilir.
  - CHECK `categories_no_self_parent` (kendi ebeveyni olamaz), `categories_slug_format` (`^[a-z0-9]+(-[a-z0-9]+)*$`; yalnızca küçük harf, bu yüzden slug tekilliği fiilen büyük/küçük harf duyarsız). Daha derin döngü kontrolü uygulamada (CAT-02).
- `brands` — id, tenant_id, name (150), created_at, updated_at, deleted_at
  - Ad tenant içinde büyük/küçük harf duyarsız ve yalnızca silinmemiş satırlar arasında tekil: kısmi ifade indeksi `brands_tenant_id_name_active_key` `(tenant_id, lower(btrim(name))) WHERE deleted_at IS NULL`. CHECK `brands_name_trimmed`: baş/son boşluk yok, boş değil.
- `products` — id, tenant_id, company_id, category_id?, brand_id?, name (250), description, status (`product_status`: `draft`|`active`|`archived`, varsayılan `draft`), created_at, updated_at, deleted_at
  - Composite FK'ler: `(tenant_id, company_id)` → `companies`, `(tenant_id, category_id)` → `categories`, `(tenant_id, brand_id)` → `brands` (hepsi RESTRICT).
  - Tekil `(tenant_id, company_id, id)`: varyant FK'sinin hedefi.
  - İndeksler: `(tenant_id, company_id, status)`, `(tenant_id, category_id)`, `(tenant_id, brand_id)`.
- `product_variants` — id, tenant_id, company_id, product_id, sku (100), barcode? (50), created_at, updated_at, deleted_at
  - FK `(tenant_id, company_id, product_id)` → `products(tenant_id, company_id, id)`: varyant başka tenant'ın ürününe ve ürününün firmasından başka firmaya bağlanamaz.
  - `(tenant_id, sku)` ve `(tenant_id, barcode)` tekil: tenant içinde, firmalar arası ve **soft-delete edilmiş satırlar dahil**. Karar: silinen varyantın SKU'su/barkodu **yeniden kullanılamaz**, çünkü sipariş, stok ve pazaryeri geçmişi onlara başvurur. Barkodsuz varyantlar çakışmaz (NULL).
  - SKU ve barkod büyük/küçük harf **duyarlıdır** (pazaryeri barkodları birebir karşılaştırılır). CHECK `product_variants_sku_not_blank`, `product_variants_barcode_not_blank`, `product_variants_sku_trimmed`, `product_variants_barcode_trimmed` (baş/son boşluk yok).
  - Tek varyantlı ürün de bir varyant satırı taşır (SKU her zaman varyanttadır); bu kural uygulamada (CAT-02).
- Fiyat, para birimi ve KDV oranı bu tablolarda **yoktur**: CAT-05 ayrı tabloda (`NUMERIC` + `currency`) varyanta `(tenant_id, id)` ile bağlanır. Özellik/eksen (renk, beden) CAT-03'te ayrı tablolarla eklenir; kanal kategori eşlemesi (CAT-06) `categories(tenant_id, id)`'ye bağlanır. Mevcut kolonlar değişmez.
- Silme yok: tüm katalog tabloları `deleted_at` ile soft-delete edilir; `tm_app`'te `DELETE`/`TRUNCATE` yok (`SELECT, INSERT, UPDATE`).
- CAT-02 uygulama kuralları (`backend/src/catalog`, API: `docs/API_DOCUMENTATION.md` Katalog): kategori döngüsü (A→B→A ve daha derin) `createsCycle` ile reddedilir (`422 CATEGORY_CYCLE`); ürün silinmiş veya olmayan kategori/markaya bağlanamaz (`422 CATEGORY_UNAVAILABLE` / `BRAND_UNAVAILABLE`); silinmemiş alt kategorisi veya ürünü olan kategori ve ürünü olan marka silinemez (`409 CATEGORY_IN_USE` / `BRAND_IN_USE`); ürünün son varyantı silinemez (`409 LAST_VARIANT`). Kontroller ve yazma aynı `SERIALIZABLE` transaction'da çalışır (çakışma `409 CONCURRENT_UPDATE`). Firma kapsamı repository filtresindedir (`company_id IN (...)`), çünkü tenant eklentisi yalnızca `tenant_id` ekler. Ürün silinince silinmemiş varyantları da soft-delete edilir. Ham SQL insert yoktur; `updated_at`'i Prisma (`@updatedAt`) yazar. İleride ham insert eklenirse `updated_at` açıkça verilmelidir (DB varsayılanı yok). Unique ihlalleri `409 SKU_TAKEN`, `BARCODE_TAKEN`, `CATEGORY_SLUG_TAKEN`, `BRAND_NAME_TAKEN` olarak döner. Migration gerekmedi.
- İzinler (`roles.catalog.ts`): `products:read` (Admin, Operasyon, Muhasebe, Görüntüleyici), `products:write` (Admin, Operasyon); Owner `*`. Migration, sistem rollerinin `roles.permissions` kopyasına da ekler.
- Prisma şemasında gösterilemeyenler (yalnızca SQL'de; `schema.prisma`'da karşılığı olan `@@unique` yoktur): kısmi tekil indeksler `brands_tenant_id_name_active_key`, `categories_tenant_id_slug_active_key` ve yukarıdaki CHECK'ler. `prisma migrate diff` (migrate edilmiş veritabanı → şema) bunları silmeye çalışmaz; yalnızca önceki migration'lardan bilinen `role_scope` farkını gösterir.
- Geri dönüş: `down.sql` (tek transaction; yalnızca sistem rollerinin (`key IS NOT NULL`) izinlerini geri alır; katalog tablolarında satır varsa hiçbir şey değiştirmeden durur; veri varsa geri dönüş yalnızca yedekten). Testler: `backend/test/catalog-schema.e2e-spec.ts` (izolasyon, composite FK, tekillik), `migration-catalog.e2e-spec.ts` (boş ve veri içeren veritabanında uygulama, ikinci uygulama, `down.sql`), `db-privileges.e2e-spec.ts` (yetkiler).

### catalog — varyant özellikleri (CAT-03; migration `catalog_variant_attributes`, izole e2e veritabanında denendi, geliştirme veritabanına henüz uygulanmadı)
- Özellikler (renk, beden…) **tenant** genelidir (marka gibi tüm firmalar paylaşır); değerleri varyanta bağlanır.
- `attributes` — id, tenant_id, name (100), created_at, updated_at, deleted_at
  - Ad tenant içinde büyük/küçük harf duyarsız, silinmemiş satırlar arasında tekil: kısmi ifade indeksi `attributes_tenant_id_name_active_key` `(tenant_id, lower(btrim(name))) WHERE deleted_at IS NULL`. CHECK `attributes_name_trimmed`.
- `attribute_values` — id, tenant_id, attribute_id, value (100), sort_order (int, varsayılan 0), created_at, updated_at, deleted_at
  - FK `(tenant_id, attribute_id)` → `attributes(tenant_id, id)`. Tekil `(tenant_id, attribute_id, id)`: bağlantı tablosunun FK hedefi (değer başka özelliğin değeri olarak bağlanamaz).
  - Değer özellik içinde büyük/küçük harf duyarsız, silinmemişler arasında tekil: `attribute_values_tenant_id_attribute_id_value_active_key` `(tenant_id, attribute_id, lower(btrim(value))) WHERE deleted_at IS NULL`. CHECK `attribute_values_value_trimmed`.
- `variant_attribute_values` — tenant_id, variant_id, attribute_id, attribute_value_id, created_at, updated_at — PK `(variant_id, attribute_id)`: bir varyantın her eksende **tek** değeri olur.
  - FK `(tenant_id, variant_id)` → `product_variants(tenant_id, id)`, `(tenant_id, attribute_id, attribute_value_id)` → `attribute_values(tenant_id, attribute_id, id)` (RESTRICT). İndeks `(tenant_id, attribute_value_id)` (kullanımda mı kontrolü).
  - Satır silinmez; değer değişikliği `UPDATE`'tir. Varyant soft-delete edilince bağlantı satırı geçmiş için kalır.
- Uygulama kuralları: aynı ürünün silinmemiş iki varyantı aynı özellik-değer kombinasyonunu taşıyamaz (`409 VARIANT_COMBINATION_TAKEN`, `SERIALIZABLE` transaction'da kontrol); silinmemiş bir varyantın kullandığı özellik/değer silinemez (`409 ATTRIBUTE_IN_USE` / `ATTRIBUTE_VALUE_IN_USE`). Varyant üretimi (`POST /products/:id/variants/generate`) eksen değerlerinin kartezyen çarpımını üretir (en çok 3 eksen, 100 kombinasyon); var olan kombinasyonlar atlanır.
- `tm_app`: üç tabloda da `SELECT, INSERT, UPDATE` (DELETE/TRUNCATE yok).
- Geri dönüş: `down.sql` (tablolarda satır varsa hiçbir şey değiştirmeden durur).

### catalog — fiyat ve KDV (CAT-05; migration `catalog_prices`, izole e2e veritabanında denendi, geliştirme veritabanına henüz uygulanmadı)
- `products.vat_rate` — `NUMERIC(5,2)` NULL (eklenen kolon; mevcut satırlarda NULL = "KDV oranı girilmedi"). CHECK `products_vat_rate_range` (0–100). Uygulama yalnızca yürürlükteki oranları kabul eder: `0`, `1`, `10`, `20` (oran değişirse yalnızca `pricing.ts` güncellenir, migration gerekmez).
- `variant_prices` — id, tenant_id, variant_id, channel (50), amount `NUMERIC(12,2)`, currency `CHAR(3)`, created_at, updated_at, deleted_at
  - FK `(tenant_id, variant_id)` → `product_variants(tenant_id, id)` (RESTRICT). Firma, varyantın ürününden gelir (ayrı kolon tutulmaz).
  - `channel`: `list` = **liste fiyatı**; diğer kodlar **kanal fiyatı** (ör. `trendyol`, `hepsiburada`). Kanal tablosu (INT-01) gelene kadar serbest kod: CHECK `variant_prices_channel_format` (`^[a-z0-9]+(-[a-z0-9]+)*$`). INT-01 kanalları bu kodlarla eşleştirir.
  - Varyant + kanal başına tek etkin fiyat: kısmi tekil `variant_prices_tenant_id_variant_id_channel_active_key` `(tenant_id, variant_id, channel) WHERE deleted_at IS NULL`. Fiyat silme soft-delete'tir; geçmiş satır ve Audit Log kalır.
  - CHECK `variant_prices_amount_non_negative` (`amount >= 0`), `variant_prices_currency_format` (`^[A-Z]{3}$`). Uygulama `TRY`, `USD`, `EUR` kabul eder.
  - İndeks `(tenant_id, variant_id)`.
  - `tm_app`: `SELECT, INSERT, UPDATE` (DELETE/TRUNCATE yok).
- **Para ve yuvarlama kuralı** (`backend/src/catalog/pricing.ts`):
  - Tutarlar API'de **ondalık metin**dir (`"199.90"`), JSON sayısı değildir; sunucuda `Prisma.Decimal` (decimal.js) ile hesaplanır, `float`/`number` kullanılmaz. Saklama `NUMERIC(12,2)`.
  - Girdi en çok 2 ondalık basamak taşır (`^(0|[1-9]\d{0,9})(\.\d{1,2})?$`); fazlası **reddedilir** (`422`), sessizce yuvarlanmaz. Ondalık ayırıcı noktadır; arayüz virgülü noktaya çevirir.
  - Fiyatlar **KDV dahil**dir (Türkiye pazaryeri kuralı). Net ve KDV, birim fiyat başına türetilir: `net = brüt / (1 + oran/100)`, **kuruşa (2 basamak) yarım-yukarı (ROUND_HALF_UP)** yuvarlanır; `kdv = brüt − net`. Böylece `net + kdv = brüt` her zaman tam eşittir. Örnek: 199,90 TL %20 → net 166,58, KDV 33,32.
  - Satır/sipariş toplamları (ileride ORD/INV) birim tutarlar toplanarak hesaplanır; toplamdan geriye KDV dağıtımı bu görevde yoktur.
  - Ürünün `vat_rate`'i yoksa net/KDV `null` döner.
- Geri dönüş: `down.sql` (`variant_prices`'ta satır veya `vat_rate` dolu ürün varsa hiçbir şey değiştirmeden durur).

### inventory (INV-01; migration `20261114150000_inventory_schema`, dev'e uygulandı 2026-11-14)
- **Kural: stok = hareketlerin toplamı.** Stok yalnızca `stock_movements`'a satır eklenerek değişir; `stock_levels.on_hand` bu toplamın veritabanı tetikleyicisiyle tutulan kopyasıdır.
- `warehouses` — id, tenant_id, company_id, name (100), is_default, is_active, created_at, updated_at
  - Firma içinde ad tekil (büyük/küçük harf duyarsız: `lower(name)`), firma başına en çok bir varsayılan depo (kısmi tekil). Silme yok; pasife alınır. `tm_app`: SELECT/INSERT/UPDATE.
- `stock_movements` — id, tenant_id, company_id, warehouse_id, variant_id, quantity (işaretli, ≠ 0), reason, reference_type, reference_id, created_by, created_at
  - **Append-only:** `tm_app` yalnızca SELECT/INSERT; Prisma tenant eklentisi de güncelleme/silmeyi reddeder. Ayrıca `stock_guard` tetikleyicisi **sahip rol dahil** UPDATE/DELETE/TRUNCATE'i reddeder (yalnızca test temizliği `SET LOCAL app.allow_stock_purge = 'on'` ile geçer; süper kullanıcının tetikleyici atlaması kapsam dışı). Düzeltme yeni bir `adjustment` hareketiyle yapılır.
  - `reason` ∈ `opening | adjustment | count | purchase | order | order_cancel | return | transfer_in | transfer_out`; yön CHECK'i: giriş nedenleri > 0, `order`/`transfer_out` < 0, `adjustment`/`count` iki yönlü.
  - `reference_type` ∈ `order | order_item | sync_job | transfer | manual`; `reference_id` yalnızca kayda işaret eden türlerde dolu (CHECK). Kısmi tekil `(tenant_id, reference_type, reference_id, warehouse_id, variant_id) WHERE reason = 'order'`: aynı sipariş satırı stoku iki kez düşüremez. İade, iptal ve transfer aynı referansla tekrarlanabilir (kısmi iade); fazlası uygulamada miktar toplamıyla denetlenir (INV-02/INT-TY-03).
  - `adjustment` ve `count` hareketlerinde `created_by` zorunlu (ya da `reference_type = 'sync_job'`).
  - FK `(tenant_id, company_id, warehouse_id)` → `warehouses` ve `(tenant_id, company_id, variant_id)` → `product_variants`: depo ve varyant hareketin firmasına ait olmak zorunda.
- `stock_levels` — id, tenant_id, company_id, warehouse_id, variant_id, on_hand, reserved, created_at, updated_at; tekil `(tenant_id, warehouse_id, variant_id)`
  - Tetikleyici `stock_movements_apply` (AFTER INSERT, `SECURITY DEFINER`, `search_path` sabit): önce `UPDATE … on_hand = on_hand + quantity` (satır kilidi; eşzamanlı düşümler sıraya girer), satır yoksa INSERT. CHECK `on_hand >= 0`: stoku eksiye düşürecek hareket tümüyle reddedilir (izole testte iki eşzamanlı −5 / 8 stok: biri reddedildi).
  - `tm_app`: yalnızca SELECT. `on_hand` ve yeni satır yalnızca tetikleyiciden gelir; `stock_guard` doğrudan `on_hand` değişikliğini ve satır silmeyi her rolde reddeder.
  - **INV-02 kararı:** `reserved` (≥ 0) yalnızca tenant kontrollü `SECURITY DEFINER` fonksiyonlarla (`reserve`/`release`) değişecek; doğrudan UPDATE yetkisi verilmeyecek. Kullanılabilir stok `on_hand − reserved`; `reserved <= on_hand` kuralı ve sipariş düşümünde önce rezervasyonun azaltılması INV-02'de.
- Geri dönüş: `down.sql` (üç tablodan birinde satır varsa hiçbir şey değiştirmeden durur; tetikleyicileri ve fonksiyonları da kaldırır). Prova dosyaları: `verify.sql` (yetki, tetikleyici, boş tablo kontrolleri) ve `rehearsal-seed.sql` (durma koşulu için test satırları), `backup-and-rehearse.sh` (OPS-08) tarafından kullanılır.

### channels
- `channels` — id, company_id, type, name, credentials_ref, is_active
- `channel_listings` — id, channel_id, variant_id, external_id, price, sync_status

### inventory — rezervasyon (INV-02; migration `20261114170000_stock_reservations`, dev'e uygulandı 2026-11-14)
- `stock_reservations` — id, tenant_id, company_id, warehouse_id, variant_id, order_item_id, quantity (> 0), status (`active | released | consumed`), created_at, updated_at
  - FK'lar firma dahil bileşik: depo, varyant ve sipariş kalemi (`order_items` üzerine `(tenant_id, company_id, id)` tekil indeksi eklendi) aynı firmanın olmak zorunda.
  - Kısmi tekil `(tenant_id, order_item_id, warehouse_id) WHERE status = 'active'`.
  - `tm_app`: yalnızca SELECT. Satırlar yalnızca aşağıdaki fonksiyonlarla değişir.
- `stock_levels`: yeni CHECK `reserved <= on_hand` — ayrılmış birim satılamaz, düzeltme/sayımla düşülemez (`STOCK_RESERVED`).
- Fonksiyonlar (`SECURITY DEFINER`, `search_path` sabit, `PUBLIC`'ten EXECUTE alındı, yalnızca `tm_app` çalıştırır). Uygulama bunları `TenantContext.runAsSystem` içinde ve **kendi tenant id'sini parametre vererek** çağırır (`inventory/inventory.repository.ts`, allowlist'te); fonksiyonlar her satırı bu tenant id ile süzer:
  - `stock_reserve(tenant, order_item, warehouse, quantity)`: kalem ve etkin depo aynı firmada olmalı; stok satırı `FOR UPDATE` kilitlenir, `on_hand − reserved < quantity` ise `STOCK_INSUFFICIENT`. Aynı adetle tekrar → aynı rezervasyon (idempotent); farklı adet → `STOCK_ALREADY_RESERVED`.
  - `stock_release(tenant, order_item)`: etkin rezervasyonları `released` yapar, `reserved` düşer.
  - `stock_consume(tenant, order_item, created_by)`: önce `reserved` düşer, sonra `order` stok hareketi (`reference_type = order_item`) yazılır (tetikleyici `on_hand`'i düşürür), rezervasyon `consumed`.
  - `stock_return(tenant, order_item, quantity, created_by)` (INT-TY-03b, migration `20261129180000_channel_returns`): kalemin `consumed` rezervasyonları kilitlenir; kargolanan − daha önce iade edilen < quantity ise `STOCK_RETURN_EXCEEDS` (`TS007`, 409). En çok kargolayan depoya `+quantity` `return` hareketi yazılır (tetikleyici `on_hand`'i artırır). Kalem hiç stok tüketmediyse 0 döner, hareket yazmaz.
- **Derinlemesine savunma:** fonksiyonlar `p_tenant`'ın aynı işlemde ayarlanan `app.tenant_id` (`set_config(..., true)`) ile eşit olmasını ister, değilse `STOCK_TENANT_MISMATCH` (SQLSTATE `TS006`). Uygulama bunu her çağrıdan önce kendi tenant'ıyla ayarlar. `tm_app` ham SQL çalıştırabildiği için bu tam bir güvenlik sınırı değildir; asıl sınır uygulamanın tenant bağlamıdır (bkz. SECURITY.md notu).
- Hata kodları SQLSTATE ile: `TS001` yetersiz stok, `TS002` farklı adetle tekrar, `TS003` kalem yok, `TS004` depo yok, `TS005` geçersiz istek, `TS006` tenant uyuşmazlığı (500, gizlenmez), `TS007` iade kargolanandan fazla. Kilitlenme `40P01` / serileştirme `40001` → 409 `CONCURRENT_UPDATE`.
- Kilit sırası: uygulama kalemleri **varyant id sırasıyla** işler; çok kalemli siparişler birbirini kilitlemez (testli).
- Sipariş akışı (ORD-02 `transition`): sipariş satırı koşullu güncellemeyle kilitlenir (rezervasyon ile durum değişikliği yarışmaz). `shipped` → rezervasyonu olmayan eşleşmiş kalemler önce varsayılan depodan ayrılır, sonra tümü düşülür (stok yetmezse 409, hiçbir şey değişmez); firmanın **hiç deposu yoksa** stok tutulmuyor sayılır ve kargolama stoğa dokunmaz. `cancelled`/`unsupplied` → serbest bırakılır. **İade (`returned`) durumu stoğa otomatik dönmez**: Trendyol'da kabul edilen (`Accepted`) claim item'lar INT-TY-03b ile birer adet `return` hareketi olarak eklenir; elle iade SHP-01. Rezervasyon `POST /orders/:id/reserve` ile (tüm kalemler ya da hiçbiri).
- Bakım notu: migration `order_items` üzerine `CONCURRENTLY` olmadan tekil indeks kurar; büyük tabloda yazmaları kısa süre kilitler (prod'da bakım penceresi).
- Geri dönüş: `down.sql` (rezervasyon veya `reserved <> 0` varken durur). Prova: `verify.sql`, `rehearsal-seed.sql`.

### inventory — düşük stok eşiği (INV-03; migration `20261114190000_stock_thresholds`, dev'e uygulandı 2026-11-14)
- `stock_thresholds` — id, tenant_id, company_id, variant_id, threshold (0–1 000 000, CHECK), created_at, updated_at; tekil `(tenant_id, variant_id)`; FK `(tenant_id, company_id, variant_id)` → `product_variants`.
- Varyant "düşük" sayılır: firmanın tüm depolarındaki `on_hand − reserved` toplamı eşiğe eşit veya altında (stok satırı yoksa 0).
- `tm_app`: SELECT/INSERT/UPDATE/DELETE (ayar verisi; eşik kaldırılabilir). Prova: `verify.sql`, `rehearsal-seed.sql`.

### catalog — ürün görselleri (IMG-01; migration `20261122170000_product_images`, dev'e uygulanmadı)
- `product_images` — id, tenant_id, company_id, product_id, variant_id?, storage_key (tekil), content_type (jpeg/png/webp CHECK), width, height, byte_size, position, created_at, updated_at, deleted_at. FK `(tenant_id, company_id, product_id)` → `products`, `(tenant_id, company_id, product_id, variant_id)` → `product_variants` (yeni tekil indeks; varyant aynı ürünün olmalı).
- `content_sha256` CHAR(64)? (migration `20261222200000_product_image_hash`, R-28): yüklenen baytların, yeniden kodlamadan önceki SHA-256 özeti (CHECK küçük harf hex). Aynı ürün ve varyantta aynı dosyanın tekrarını yakalar; tekil indeks yoktur, yazmalar SERIALIZABLE'dır. Eski satırlarda NULL. Geri dönüş: önce kod geri alınır, sonra `down.sql`.
- CHECK `product_images_key_tenant`: `storage_key` satırın kendi `tenants/<tenant_id>/` önekinde olmalı.
- `tm_app`: SELECT/INSERT/UPDATE (silme soft delete). Geri dönüş: `down.sql` (satır varken durur). Prova: `verify.sql`, `rehearsal-seed.sql`.

### customers
- `customers` — id, name, email, phone
- `addresses` — id, customer_id, type, address fields

### orders (ORD-01; migration `20261114120000_orders_schema`, dev'e uygulandı 2026-11-14)
- `orders` — id, tenant_id, company_id, channel (50), channel_account_id (NULL = elle girilen sipariş), external_order_no (100, NULL), status (30), currency `CHAR(3)`, subtotal, discount_total (satıcı indirimi), channel_discount_total (pazaryeri indirimi, ör. Trendyol `totalTyDiscount`), shipping_total, total (`NUMERIC(12,2)`), ordered_at, cargo_provider (100, NULL), tracking_no (100, NULL), tracking_url (500, NULL), invoice_hold_at (`TIMESTAMPTZ`, NULL), invoice_hold_note (`VARCHAR(500)`, NULL), suggested_carrier (`VARCHAR(20)`, NULL), suggested_carrier_note (`VARCHAR(500)`, NULL), created_at, updated_at
  - Silme yok: `deleted_at` yok, `tm_app` için DELETE yok. İptal/iade bir durumdur.
  - Pazaryeri sipariş no tenant + kanal içinde tekil: kısmi tekil `(tenant_id, channel, external_order_no) WHERE external_order_no IS NOT NULL`. Aynı sipariş iki kez içeri alınamaz (ek koruma: `channel_external_refs`).
  - FK `(tenant_id, company_id, channel, channel_account_id)` → `channel_accounts(tenant_id, company_id, channel, id)`: hesap siparişin firmasına ve kanalına ait olmak zorunda (bunun için `channel_accounts` üzerinde 4 kolonlu tekil indeks eklendi). Hesap varsa `external_order_no` zorunlu.
  - `status` ∈ `awaiting | created | picking | invoiced | unpacked | repack | shipped | at_collection_point | delivered | undelivered | cancelled | unsupplied | returned` (Trendyol paket durumlarının snake_case karşılığı). Geçiş kuralları ORD-02'de (uygulama katmanı).
  - Tekillik kararı: `(tenant_id, channel, external_order_no)`; aynı tenant'ta aynı kanalın iki hesabı olsa da Trendyol sipariş numaraları global tekil olduğundan çakışma beklenmez.
  - Para: tutarlar pazaryerinin bildirdiği gibi **olduğu gibi** saklanır, hepsi ≥ 0 (CHECK). Pazaryeri indirimi satırlara kuruş kuruş dağıtıp her alanı ayrı yuvarladığından toplamlar arasında eşitlik CHECK'i yoktur; tutarsızlık ORD-02/INT-TY-03'te uzlaştırılıp işaretlenir. `channel` biçimi `variant_prices.channel` ile aynı.
  - Kargo (SHP-02, migration `20261129100000_order_cargo`): CHECK `orders_cargo_valid` — `tracking_no` `^[A-Za-z0-9-]{1,100}$`, `tracking_url` `^https://`. Uymayan pazaryeri değeri adaptörde düşürülür (senkron çökmez). Kargo verisi gelmeyen paket son bilinen takibi silmez. Etiket saklanmaz.
  - **Müşteri kişisel verisi (ad, adres, telefon) burada tutulmaz**; `customer_id` ile `customers` tablosunda şifreli tutulur (CRM-01).
- `order_items` — id, tenant_id, company_id, order_id, variant_id (NULL = yerel varyantla eşleşmeyen pazaryeri satırı), external_line_id (100, NULL), sku (100), barcode (100, NULL), name (300), quantity, unit_price, discount, vat_rate `NUMERIC(5,2)` NULL, line_total, created_at, updated_at
  - sku/barcode/name sipariş anının kopyasıdır; katalog değişikliği geçmiş siparişi değiştirmez. `barcode` ürünün fiziksel barkodudur (kanal verdiyse; NULL olabilir, CHECK `order_items_barcode_not_blank`).
  - CHECK `quantity > 0`, tutarlar ≥ 0, KDV 0–100. `line_total` pazaryerinin bildirdiği tutardır (yuvarlama nedeniyle `quantity × unit_price − discount`'a eşit olmak zorunda değil).
  - Kısmi tekil `(tenant_id, order_id, external_line_id) WHERE external_line_id IS NOT NULL`.
  - FK `(tenant_id, company_id, order_id)` → `orders(tenant_id, company_id, id)` ve `(tenant_id, company_id, variant_id)` → `product_variants(tenant_id, company_id, id)`: satır, siparişin firmasına ait olmayan varyanta bağlanamaz (iki tarafa `(tenant_id, company_id, id)` tekil indeksi eklendi).
- `order_status_history` — id, tenant_id, order_id, from_status (NULL = ilk kayıt), to_status, source (`channel | user | system`), changed_by (source = `user` ise zorunlu; FK yok, `audit_logs` gibi kullanıcı silinse de iz kalır), sync_job_id (FK `(tenant_id, sync_job_id)` → `sync_jobs`), changed_at
  - **Append-only:** `tm_app` yalnızca SELECT/INSERT; Prisma tenant eklentisi de güncelleme/silmeyi reddeder (`APPEND_ONLY_MODELS`).
- `tm_app`: `orders`, `order_items` için SELECT/INSERT/UPDATE.
- Geri dönüş: `down.sql` (üç tablodan birinde satır varsa hiçbir şey değiştirmeden durur).

### İadeler (SHP-01, migration `20261201120000_order_returns`, dev'e uygulanmadı)

- `order_returns` — id, tenant_id, company_id, order_id, status (`requested | approved | rejected`), reason (`damaged | wrong_item | not_as_described | changed_mind | other`), note (500, NULL), restock (NULL = karar yok; onayda zorunlu), decision_note (500, NULL), created_by, decided_by (NULL), decided_at (NULL), created_at, updated_at
  - CHECK `order_returns_decision_valid`: `requested` → karar alanları boş; `approved` → decided_by/decided_at/restock dolu; `rejected` → decided_by/decided_at dolu, restock boş.
  - FK `(tenant_id, company_id, order_id)` → `orders`: iade, siparişin firmasındadır.
- `order_return_items` — id, tenant_id, company_id, return_id, order_item_id, quantity, restocked_quantity
  - CHECK `quantity > 0`, `0 ≤ restocked_quantity ≤ quantity`. Tekil `(tenant_id, return_id, order_item_id)`.
  - FK `(tenant_id, company_id, order_item_id)` → `order_items`; kalemin aynı siparişe ait olması uygulamada denetlenir.
  - Üst sınır uygulamada: bir kalemin açık + onaylı iade adedi sipariş adedini aşamaz (sipariş satırı koşullu güncellemeyle kilitlenir, eşzamanlı iki talepten biri 409). Stoğa dönüş `stock_return` ile; kargolanan − iade edilen sınırı veritabanında (`TS007`).
- Bağlı pazaryeri hesabı olan siparişlerin iadesi buradan açılmaz (INT-TY-03b claim'leri `channel_external_refs` üzerinden ayrı işlenir); çift stok iadesi böyle önlenir.
- `tm_app`: SELECT/INSERT/UPDATE; DELETE yok. Geri dönüş: `down.sql` (onaylarla yazılmış `return` stok hareketleri kalır).

### Müşteriler (CRM-01, migration `20261129200000_customers`)

- `customers` — id, tenant_id, company_id, channel (50), channel_account_id (NULL = elle), external_customer_id (100, NULL), city (100, NULL), district (100, NULL), pii_ciphertext / pii_iv / pii_tag / pii_wrapped_dek / pii_dek_iv / pii_dek_tag (`BYTEA`, NULL), pii_kek_id (32, NULL), anonymized_at (NULL), created_at, updated_at.
  - Kişisel veri (ad, soyad, e-posta, telefon, teslimat ve fatura adresi, fatura vergi no) **yalnızca şifreli** tek bir JSON olarak tutulur: kayıt başına DEK (AES-256-GCM), DEK kanal KEK'iyle sarılır (INT-01 zarf şifrelemesi). AAD = (tenant, müşteri id, `customer`): başka kayda kopyalanan şifreli metin çözülmez. Prod KMS: INF-13 / R-25.
  - Açık tutulan: il, ilçe (raporlama ve maskeli gösterim). Arama kişisel veri üzerinde yapılmaz.
  - Tekil `(tenant_id, channel_account_id, external_customer_id) WHERE external_customer_id IS NOT NULL`; FK `(tenant_id, company_id, channel, channel_account_id)` → `channel_accounts`.
  - CHECK: şifreli alanların hepsi dolu ya da hepsi NULL; `anonymized_at` doluysa hepsi NULL.
  - Anonimleştirme (KVKK silme talebi): şifreli alanlar NULL, il/ilçe NULL, `anonymized_at` dolar; sonraki pazaryeri çekimleri anonim müşteriyi yeniden doldurmaz. Satır silinmez (siparişler bağlı kalır).
- `orders.customer_id` (NULL) → `customers(tenant_id, company_id, id)`.
- `tm_app`: `customers` için SELECT/INSERT/UPDATE (DELETE yok).
- `audit_action` + `PII_READ`, `PII_ERASED`.
- Geri dönüş: `down.sql` (müşteri satırı varken durur).

## Notlar

- Pazaryeri kimlik bilgileri veritabanında düz metin tutulmaz; şifreli saklanır veya gizli bilgi yöneticisinde referanslanır.
- Prisma şeması `database/prisma/schema.prisma`, migration'lar `database/prisma/migrations/` altındadır.
- Prisma migration'ları yalnızca ileri yönlüdür. Geri alma için her migration klasöründe `down.sql` tutulur.

## Roller

Uygulama `tm_app`, migration `tm_migrator` rolüyle çalışır; ayrıntılar [SECURITY.md](SECURITY.md#1-veritabanı-rolleri-en-az-yetki). Yeni append-only tablo eklenirse migration'da `REVOKE UPDATE, DELETE ON <tablo> FROM tm_app` yazılmalıdır.

### Kanal kategori eşleme (CAT-06)

- `channel_categories`: kanalın kategori ağacı (tenant + kanal başına, `external_id` tekil). İçe aktarma tüm ağacı gönderir; listede olmayan düğümler soft-delete edilir.
- `channel_category_attributes`: kategorinin istediği özellikler (`required`, `varies_by_variant`, `allow_custom`, `allowed_values` JSON dizi).
- `category_channel_mappings`: bizim kategori → yaprak kanal kategorisi (kategori + kanal başına bir).
- `attribute_channel_mappings`: bizim varyant özelliği (CAT-03) → varyanta göre değişen kanal özelliği. Değer eşlemesi INT-TY-01'de.
- `product_channel_attribute_values`: ürün düzeyindeki kanal özelliği değeri (izinli değer `value_external_id` ile veya serbest değer).
- Hazırlık kontrolü `GET /products/:id/channel-readiness/:channel`: eksik kategori, eşleme, zorunlu değer ve değeri olmayan varyantları listeler.
- `tm_app`: ağaç tablolarında SELECT/INSERT/UPDATE; eşleme ve değer tablolarında DELETE de var (kullanıcı eşlemeyi kaldırabilir).

### Senkron motoru (INT-02)

Migration `20261113120000_sync_engine`. İzole test veritabanında denendi; dev veritabanına uygulanması kullanıcı onayı bekliyor.

- `sync_jobs`: her pazaryeri senkron işi için bir satır (durum + log). `status` ∈ `queued | running | succeeded | failed`; `error_code` yalnızca kod (serbest metin yok, CHECK ile); `payload` kimlik bilgisi taşımaz. Tekil: `(tenant_id, channel_account_id, kind, idempotency_key)`. `run_token`: satırın sahibi olan kuyruk işinin kimliği; satırı yalnızca o iş çalıştırabilir veya kapatabilir. `(tenant_id, company_id, channel_account_id)` → `channel_accounts` bileşik FK'sı, işin firmasının hesabın firmasıyla aynı olmasını zorlar (bunun için `channel_accounts` üzerinde `(tenant_id, company_id, id)` tekil indeksi eklendi).
- `channel_external_refs`: pazaryeri kaydı → yerel kayıt. Tekil: `(tenant_id, channel_account_id, entity_type, external_id)`; aynı sipariş iki kez içeri alınamaz. `entity_type` ∈ `order | product | variant | claim_item` (`claim_item`: Trendyol iade kalemi → yerel sipariş kalemi; tekil anahtar aynı iadenin iki kez stoğa dönmesini engeller); `payload_hash` sha256 hex. Eski sürüm (`external_updated_at` daha eski) yenisinin üzerine yazmaz.
- `tm_app`: iki tabloda SELECT/INSERT/UPDATE; DELETE yok.
- `down.sql` tablolarda veri varken durur.

### Kârlılık maliyet profilleri ve varyant desi (PRF-01)

Migration `20261210150000_profit_cost_profiles`. İzole provadan (15/15) geçti; dev veritabanına uygulanması kullanıcı onayı bekler.

- `product_variants.desi` (`NUMERIC(8,2) NULL`): hacimsel ağırlık (null = 0 desi). CHECK `desi IS NULL OR (desi >= 0 AND desi <= 999999.99)`.
- `cost_profiles` — tenant + firma + kanal bazlı gider profili (`valid_from`, `currency`, yüzde oranları `NUMERIC(5,2)`, tutarlar `NUMERIC(12,2)`, `return_shipping_fee` nullable = kargo baremi, `deleted_at`). Kısmi tekil indeks: `(tenant_id, company_id, channel, valid_from) WHERE deleted_at IS NULL`.
- `shipping_brackets` — profile bağlı desi baremleri (`max_desi NUMERIC(8,2)`, `amount NUMERIC(12,2)`). Tekil: `(tenant_id, profile_id, max_desi)`; FK `(tenant_id, profile_id)` → `cost_profiles(tenant_id, id)` ON DELETE CASCADE.
- `category_commissions` — tenant kategorisi + kanal bazlı tarih aralıklı komisyon (`rate NUMERIC(5,2)`, `valid_from`, `valid_to NULL`, `deleted_at`). CHECK `valid_to IS NULL OR valid_to > valid_from`. Kısmi tekil indeks: `(tenant_id, channel, category_id, valid_from) WHERE deleted_at IS NULL`.
- `listing_cost_overrides` — varyant + kanal bazlı özel gider değerleri (`null` = devral, `0` = sıfır olarak uygula). Bileşik FK `(tenant_id, company_id, variant_id)` → `product_variants(tenant_id, company_id, id)`. Kısmi tekil indeks: `(tenant_id, variant_id, channel) WHERE deleted_at IS NULL`.
- `tm_app`: `cost_profiles`, `category_commissions`, `listing_cost_overrides` için SELECT/INSERT/UPDATE (DELETE yok); `shipping_brackets` için SELECT/INSERT/UPDATE/DELETE (profil düzenlemede baremler atomik yenilenir).
- Geri dönüş: `down.sql` (herhangi bir satır veya dolu `desi` varken durur).

### e-Fatura iptali ve iade faturası (EFT-03)

Migration `20261210190000_einvoice_cancel_credit_note`. İzole provadan (13/13) geçti; dev veritabanına uygulanması kullanıcı onayı bekler.

- `e_invoices.invoice_type` (`VARCHAR(10) NOT NULL DEFAULT 'SATIS'`, CHECK `IN ('SATIS', 'IADE')`)
- `e_invoices.credit_note_of_id` (`UUID NULL`, bileşik FK `(tenant_id, company_id, credit_note_of_id)` → `e_invoices(tenant_id, company_id, id)` ON DELETE RESTRICT, CHECK `SATIS`/`IADE` tutarlılığı + kendine atıf engeli)
- `e_invoices.cancel_reason` (`VARCHAR(300) NULL`)
- Kısmi tekil indeksler: `e_invoices_order_live_key` (`WHERE status <> 'cancelled' AND invoice_type = 'SATIS'`) ve `e_invoices_credit_note_live_key` (`(tenant_id, credit_note_of_id) WHERE credit_note_of_id IS NOT NULL AND status <> 'cancelled'`).
- `tm_app` için `DELETE` kapalı kalır. Geri dönüş: `down.sql` (herhangi bir `IADE` faturası veya `cancel_reason` varken durur).

## DSH-03 bildirimler (2026-12-13)

Migration `20261213120000_dsh03_notifications`. Yalnız ekleme; dev veritabanına uygulanması kullanıcı onayı bekler.

- `notifications`: `tenant_id`, `user_id` (bileşik FK → `tenant_memberships`), `company_id` (NULL = tenant geneli), `type`, `title`, `body`, `link`, `dedupe_key`, `read_at`, `created_at`. Tekil `(tenant_id, user_id, dedupe_key)`.
- `notification_preferences`: PK `(tenant_id, user_id, type)`, `email` (varsayılan `false`).
- `tm_app` için `DELETE` kapalı. Geri dönüş: `down.sql` (tablolarda satır varsa durur).
- Saklama süresi henüz tanımlı değil; satırlar birikir.

## CRM-03 satın alma (2026-12-13)

Migration `20261213140000_crm03_purchasing`. Dev veritabanına uygulanması kullanıcı onayı bekler.

- `suppliers`, `purchase_orders` (firma bazında tekil `number`), `purchase_order_lines` (`0 ≤ received_quantity ≤ quantity`), `purchase_receipts` (tekil `(tenant_id, order_id, receipt_key)`).
- `stock_movements.reference_type` listesine `purchase_receipt` eklendi.
- `tm_app` için `DELETE` kapalı; `purchase_receipts` yalnız eklenir. Geri dönüş: `down.sql` (tablolarda veya bu referansta hareket varsa durur).

## CMP-02 reklam harcaması

Migration `20261216100000_cmp02_ad_spend`. Yalnız ekleme; dev veritabanına uygulanması kullanıcı onayı bekler.

- `ad_spends`: `tenant_id`, `company_id`, `channel`, `spend_date` (DATE), `campaign_id` (NULL olabilir), `variant_id` (NULL olabilir), `amount NUMERIC(12,2)`, `currency` (TRY/USD/EUR), `imported_by`. Bileşik FK'lar `companies`, `campaigns`, `product_variants` tablolarına (ON DELETE RESTRICT). CHECK: kampanya veya varyant dolu, `amount >= 0`.
- Yinelenen harcama engeli: `(tenant_id, company_id, channel, spend_date, campaign_id, variant_id)` üzerinde `NULLS NOT DISTINCT` tekil indeks (yalnız SQL; Prisma şeması bunu gösteremez).
- `tm_app` için `DELETE` kapalı. Geri dönüş: `down.sql` (tabloda satır varsa durur).

## AIE-03 otomasyon kuralları (2026-12-16)

`automation_rules` (firma, kanal, stok koşulu, yüzde, açık/kapalı) ve `automation_suggestions` (kural, varyant, liste/mevcut/önerilen fiyat, durum, karar veren). Composite tenant yabancı anahtarları; `CHECK`: yüzde -50…100, kanal ≠ `list`, eşik ≥ 0, tutarlar > 0. Kısmi tekil indeks `(tenant_id, rule_id, variant_id) WHERE status = 'pending'`. `tm_app`: yalnız `SELECT, INSERT, UPDATE`. Migration `20261216110000_aie03_automation_rules` (geri alma: `down.sql`).

## Pazaryeri müşteri soruları (`channel_questions`)

Migration `20261222110000_channel_questions`. Yalnız ekleme; mevcut tablolara dokunmaz.

- `channel_questions`: `id`, `tenant_id`, `company_id`, `channel_account_id`, `channel` (`VARCHAR(50)`), `external_id` (`VARCHAR(40)`), `status` (`WAITING | ANSWERED | REPORTED | REJECTED | UNANSWERED`, CHECK), `question_text` (`TEXT`), `product_name` (`VARCHAR(500)`, NULL), `product_ref` (`VARCHAR(120)`, NULL), `product_url` (`VARCHAR(1000)`, NULL; yalnız `https:` `trendyol.com` / `*.trendyol.com`), `answer_text` (`TEXT`, NULL), `asked_at` (`TIMESTAMPTZ`), `answered_at` (`TIMESTAMPTZ`, NULL), `created_at`, `updated_at`.
- KVKK veri minimizasyonu: müşteri kimliği (`customerId`) ve kullanıcı adı (`userName`) kolonu yoktur, saklanmaz.
- Tekil indeks: `(tenant_id, channel_account_id, external_id)` (idempotent upsert; kaynak pazaryeridir). Liste indeksi: `(tenant_id, company_id, status, asked_at DESC)`.
- Bileşik yabancı anahtarlar: `tenants(id)`, `companies(tenant_id, id)`, `channel_accounts(tenant_id, company_id, id)` (`ON DELETE RESTRICT`).
- `tm_app`: yalnız `SELECT, INSERT, UPDATE` (`DELETE` kapalı). Geri dönüş: `down.sql` (tabloda satır varsa durur).

## Pazaryeri Buybox durumu (`channel_buybox`)

Migration `20261222140000_channel_buybox`. Yalnız ekleme; mevcut tablolara dokunmaz.

- `channel_buybox`: `id`, `tenant_id`, `company_id`, `channel_account_id`, `channel` (`VARCHAR(50)`), `variant_id` (`UUID`), `barcode` (`VARCHAR(100)`), `buybox_order` (`INTEGER` NULL, CHECK NULL veya `> 0`), `buybox_price`, `second_price`, `third_price` (`DECIMAL(12,2)` NULL, CHECK NULL veya `> 0`), `has_multiple_seller` (`BOOLEAN` NULL), `checked_at` (`TIMESTAMPTZ`), `created_at`, `updated_at` (`DEFAULT CURRENT_TIMESTAMP`).
- Tekil indeks: `(tenant_id, channel_account_id, variant_id)` (idempotent upsert). Liste indeksi: `(tenant_id, company_id, buybox_order)`.
- Bileşik yabancı anahtarlar: `tenants(id)`, `companies(tenant_id, id)`, `channel_accounts(tenant_id, company_id, id)`, `product_variants(tenant_id, company_id, id)` (`ON DELETE RESTRICT`).
- `tm_app`: yalnız `SELECT, INSERT, UPDATE` (`DELETE` kapalı). Geri dönüş: `down.sql` (tabloda satır varsa durur).

## Kural motoru istisna işareti (`RULE_FLAG`)

Migration `20261222170000_rule_flag_exception`. Yalnız `orders_exception_type_known` CHECK kısıtını genişletir; başka şema veya veri değişikliği yoktur.

- `orders.exception_type`: mevcut dört değer (`SLA_CRITICAL`, `LOSS_ORDER`, `MISSING_ADDRESS`, `STOCK_CONFLICT`) yanına `RULE_FLAG` eklendi (`orders_exception_note_length` CHECK en çok 500 karakter olarak korunur).
- `rule_engine_logs`: append-only (`tm_app` yalnız `SELECT, INSERT`). Gerçek uygulamalar (`is_dry_run = false`) aynı `(rule_id, entity_id)` çiftinin tekrar işaretlenmesini engeller.
- Geri dönüş: `down.sql` (`orders` tablosunda `exception_type = 'RULE_FLAG'` satırı varsa `RAISE EXCEPTION` ile durur; yoksa eski dört değerli CHECK'i geri koyar). Prova: `verify.sql`, `rehearsal-seed.sql`.

## Kural motoru yerel fatura durdurma (`HOLD_INVOICE`)

Migration `20261226170000_order_invoice_hold`. Yalnız `orders` tablosuna iki nullable kolon ve bir CHECK kısıtı ekler; başka şema veya veri değişikliği yoktur.

- `orders.invoice_hold_at` (`TIMESTAMPTZ`, NULL) ve `orders.invoice_hold_note` (`VARCHAR(500)`, NULL): kural motorunun `HOLD_INVOICE` aksiyonu ile konulan yerel fatura durdurması. CHECK `orders_invoice_hold_valid`: iki kolon birlikte `NULL` ya da birlikte dolu olmalıdır.
- `rule_engine_logs`: aksiyon bazlı tekrar koruması (`action_taken` öneki `'FLAG_EXCEPTION'` veya `'HOLD_INVOICE'`); kaldırılan durdurma aynı kuralla geri gelmez.
- Geri dönüş: `down.sql` (`orders` tablosunda `invoice_hold_at IS NOT NULL` satırı varsa `RAISE EXCEPTION` ile durur; yoksa `orders_invoice_hold_valid` kısıtını ve iki kolonu kaldırır). Prova: `verify.sql`, `rehearsal-seed.sql`.

## Kural motoru katalog aksiyonları (`RAISE_PRICE_PERCENT`, `ADD_TITLE_SUFFIX`)

Migration `20261226190000_rule_catalog_actions`. Yalnız ekleme; mevcut satırlara dokunmaz.

- `automation_rules.source_rule_id` (`UUID`, NULL) ve `automation_rules.stock_basis` (`VARCHAR(10) NOT NULL DEFAULT 'sellable'`, CHECK `automation_rules_stock_basis_known` `IN ('sellable', 'atp')`): kural motorunun `RAISE_PRICE_PERCENT` aksiyonunu AIE-03 fiyat otomasyonu önerilerine bağlar.
  - Bileşik FK `automation_rules_tenant_id_source_rule_id_fkey`: `(tenant_id, source_rule_id)` → `rule_engine_rules(tenant_id, id)` (`ON DELETE RESTRICT ON UPDATE CASCADE`).
  - Kısmi tekil indeks `automation_rules_source_rule_key`: `(tenant_id, company_id, source_rule_id, channel) WHERE source_rule_id IS NOT NULL` (eşzamanlı oluşturmada yinelenen kuralı engeller; yalnızca SQL'de).
- `products.title_suffix` (`VARCHAR(40)`, NULL) ve `products.title_suffix_rule_id` (`UUID`, NULL): kural motorunun `ADD_TITLE_SUFFIX` aksiyonunun koyduğu geri alınabilir başlık eki (`products.name` değiştirilmez).
  - Bileşik FK `products_tenant_id_title_suffix_rule_id_fkey`: `(tenant_id, title_suffix_rule_id)` → `rule_engine_rules(tenant_id, id)` (`ON DELETE RESTRICT ON UPDATE CASCADE`).
  - CHECK `products_title_suffix_valid`: iki kolon birlikte `NULL` ya da birlikte dolu olmalı; ek boş veya baş/son boşluklu olamaz.
  - Kısmi indeks `products_title_suffix_rule_idx`: `(tenant_id, title_suffix_rule_id) WHERE title_suffix_rule_id IS NOT NULL`.
- Yetkiler: mevcut tablo düzeyindeki `tm_app` (`SELECT, INSERT, UPDATE`; `DELETE` yok) izinleri yeni kolonları da kapsar (`verify.sql` ile doğrulanır).
- Geri dönüş: `down.sql` (`automation_rules` içinde `source_rule_id IS NOT NULL` veya `products` içinde `title_suffix IS NOT NULL` satırı varsa `RAISE EXCEPTION` ile durur; yoksa indeksleri, kısıtları ve kolonları kaldırır). Prova: `verify.sql`, `rehearsal-seed.sql`.

## Kural motoru kargo firması önerisi (`suggested_carrier`)

Migration `20261226210000_order_suggested_carrier`. Yalnız `orders` tablosuna iki nullable kolon ve bir CHECK kısıtı ekler; başka şema veya veri değişikliği yoktur.

- `orders.suggested_carrier` (`VARCHAR(20)`, NULL) ve `orders.suggested_carrier_note` (`VARCHAR(500)`, NULL): kural motorunun önerdiği Trendyol kargo firması kodu ve notu (otomatik kargo değişikliği yapılmaz; kullanıcı onayıyla `POST /orders/:id/channel-carrier` üzerinden gönderilir).
- CHECK `orders_suggested_carrier_valid`: iki kolon birlikte `NULL` ya da birlikte dolu olmalıdır ve doluysa `suggested_carrier` geçerli Trendyol kodlarından biri olmalıdır (`YKMP`, `ARASMP`, `SURATMP`, `HOROZMP`, `DHLECOMMP`, `PTTMP`, `CEVAMP`, `TEXMP`, `KOLAYGELSINMP`).
- Geri dönüş: `down.sql` (`orders` tablosunda `suggested_carrier IS NOT NULL OR suggested_carrier_note IS NOT NULL` satırı varsa `RAISE EXCEPTION` ile durur; yoksa `orders_suggested_carrier_valid` kısıtını ve iki kolonu kaldırır). Prova: `verify.sql`, `rehearsal-seed.sql`.

## Sipariş satırı ürün barkodu (`order_items.barcode`)

Migration `20261228200000_order_item_barcode`. Yalnız `order_items` tablosuna nullable bir kolon ve bir CHECK kısıtı ekler, ayrıca `tm_app` rolüne `pack_session_items` üzerinde `DELETE` yetkisi verir; mevcut satırlar `NULL` kalır.

- `order_items.barcode` (`VARCHAR(100)`, NULL): ürünün fiziksel barkodunun sipariş anı kopyası (yalnız gerçek ürün barkodu bildiren kanallarda, ör. Trendyol; Hepsiburada/n11/Amazon eşleştirme anahtarları bu kolona yazılmaz).
- CHECK `order_items_barcode_not_blank`: `barcode IS NULL OR length(btrim(barcode)) > 0`.
- `tm_app`: `pack_session_items` için `DELETE` yetkisi eklendi (barkodu sonradan gelen veya değişen açık paketleme oturumunun kalemlerini tek işlemde yenilemek için; kodu değişmeyen kalemlerin sayımı korunur).
- Geri dönüş: `down.sql` (`order_items` tablosunda `barcode IS NOT NULL` satırı varsa `RAISE EXCEPTION` ile durur; yoksa kısıtı, kolonu ve `pack_session_items` `DELETE` yetkisini kaldırır). İlk Trendyol çekmesinden sonra kolon dolacağı için geri dönüş önce barkodların elle boşaltılmasını ister. Eski siparişlerin barkodu yalnız çekilen pencerede dolar; yayından sonra bir kez `days: 14` ile sipariş çekilmelidir. Prova: `verify.sql`, `rehearsal-seed.sql`.
