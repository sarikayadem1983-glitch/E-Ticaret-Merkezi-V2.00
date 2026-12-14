# Paralel çalışma kaydı

## 2026-12-14 ataması (güncel; aşağıdaki 2026-12-12 akış tablosunun yerine geçer)

Hedef: açılış 2027-01-20 (kullanıcı); kapsam Trendyol, Hepsiburada, Amazon.tr.

| Akış | Yürüten | Görevler (sırayla) | Worktree | Dal |
|---|---|---|---|---|
| A | Claude | OPS-04 aşama 3–5, Amazon (INT-AMZ-01…03), plan, inceleme, merge, deploy | `C:/Users/xy_yx/tm-codex` | görev başına |
| B | Codex | INT-HB-01 → 02 → 03 (`docs/roadmap/tasks/INT-HB-01.md`) | `C:/Users/xy_yx/tm-hb` | `feature/int-hb-01` |
| C | Gemini (kota 2026-12-16 19:45 UTC'de yenilenir) | IMG-03, CMP-02; OPS-04 ekran kodu gerektiğinde A'dan devirle | `C:/Users/xy_yx/tm-gemini` | görev başına |

- Sahiplik: B yalnız `backend/src/hepsiburada/**` (yeni) ve Hepsiburada adaptör/testleri. `channel-adapter.ts`, `modules.catalog.ts`, `sync.module.ts` ortak dosyadır: herkes yalnız kendi ekini yapar, çakışmayı A çözer.
- Bir akış 2 gün içinde rapor vermezse iş A'ya döner.
- Makine 8 GB: yerelde aynı anda tek test paketi koşar. B ve C'ye `.env` verilmez; e2e'yi A ve CI koşar.
- Aşağıdaki "Ortak sözleşmeler" geçerlidir. Merge artık kullanıcının 2026-12-13 kalıcı onayıyla (CI yeşil, inceleme temiz) A tarafından yapılır.

---

## Arşiv: 2026-12-12 ataması

Taban: `origin/main` `94a020c`. Kayıt açılırken açık PR yoktu. Bu kayıt merge veya deploy onayı değildir.

## Akışlar

| Akış | Yürüten | Görevler (sırayla) | Worktree | Dal |
|---|---|---|---|---|
| A: pilot kapanışı, ortak altyapı, entegrasyon | Claude | IMG-02, sonra pilot açıkları | `C:/Users/xy_yx/E-Ticaret Merkezi V2.0` | `feature/img02-derivatives` |
| B | Claude (2026-12-13, Codex'ten devralındı) | DSH-03 → CRM-03 → ORD-04 | `C:/Users/xy_yx/tm-codex` | `feature/dsh03-notifications`, `feature/crm03-purchasing`, `feature/ord04-manual-order` |
| C | Gemini | AIE-01 → AIU-02 | `C:/Users/xy_yx/tm-gemini` | `feature/aie01-ai-engine`, `feature/aiu02-image-attributes` |

Her görev ayrı daldır ve güncel `origin/main`'den açılır. `tm-codex` ve `tm-gemini` eski atamanın dallarında duruyor (değişiklik yok); işe başlamadan dal değiştirilir. `feature/ord04-manual-order` şu an `tm-gemini`'de açık olduğu için Codex onu kullanmadan önce Gemini'nin kendi dalına geçmiş olması gerekir. USR-21 şu an kimseye atanmış değil.

## Sahip olunan dosyalar

| Görev | Yalnızca o akış değiştirir |
|---|---|
| IMG-02 | `backend/src/catalog/images.*`, `image-rules*`, `backend/src/storage/**`, `frontend/.../product-images.*`, `product-images` ve `storage-live` e2e |
| DSH-03 | `backend/src/notifications/**` (yeni), bildirim ekranları ve hook'ları |
| CRM-03 | `backend/src/purchasing/**` (yeni), tedarikçi ve satın alma ekranları |
| ORD-04 | `backend/src/orders/**`, sipariş ekranları |
| AIE-01 | `backend/src/ai-engine/**` (yeni), `backend/src/ai-upload/**`, `aiu01`/`aiu03` e2e |
| AIU-02 | `ai-engine`, `ai-upload`, `frontend/src/app/(app)/ai-upload/**` |

**Ortak dosyalar** (her akış yalnız kendi ekini yapar; mevcut satırı yeniden düzenlemez; çakışmayı A çözer): `database/prisma/schema.prisma`, `backend/src/app.module.ts`, `backend/src/access/roles.catalog.ts`, `frontend/src/server/bff-routes.ts` ve testi, `frontend/src/components/shell/sidebar-nav.tsx`, `docs/API_DOCUMENTATION.md`, `docs/DATABASE.md`, `package.json` ve kilit dosyaları (yeni bağımlılık önce A'ya sorulur).

**Yalnız A değiştirir:** `TASK_REGISTER.md`, `PROJECT_STATUS.md`, bu kayıt, `.github/**`, `deploy/**`, `backend/src/{queue,tenancy,database,auth,audit,mail}/**`. Bu alanlarda ihtiyaç çıkarsa raporda istenir.

## Ortak sözleşmeler

1. Her tenant tablosunda `tenant_id` vardır; her sorgu tenant ile filtrelenir. Yeni model tenant Prisma eklentisinin testlerinden geçer.
2. Modül başka modülün tablosuna erişmez; dışa açılan servis kullanılır: `InventoryService` / `ReservationsRepository` (CRM-03 mal kabul, ORD-04 stok), `OrdersService`, `CustomersService`, `MailService`, `QueueService`, `AccessService`, `AuditService`, `StorageService`.
3. AIE-01: `ai-engine` sağlayıcı arayüzü ile kota/kullanım servisini dışa açar ve alan tablolarını okumaz; ürün verisini `ai-upload` parametre olarak verir. Mevcut `ai-upload` HTTP yanıtları değişmez. Varsayılan sağlayıcı kural motoru veya mock'tur; canlı anahtar ve canlı çağrı yoktur.
4. AIU-02 görseli IMG-01/IMG-02'nin dışa açtığı servisten okur; `catalog/images*` dosyalarını değiştirmez. IMG-02 merge edilmeden görsel okuma sözleşmesi kesinleşmez.
5. DSH-03 `NotificationsService`'i dışa açar. Diğer akışlar DSH-03 merge edilmeden onu çağırmaz.
6. Migration adı `YYYYMMDDHHMMSS_<görev>`. Zaman damgası merge sırasını bozarsa entegrasyonda A yeniden adlandırır. Uygulanmış migration değiştirilmez.
7. E2E veritabanı: Codex `tm_e2e_codex`, Gemini `tm_e2e_gemini`, A `tm_e2e`. Ajanlar dev veritabanına bağlanmaz ve migration uygulamaz (worktree `.env` kopyaları yönetici parolası içerdiği için bu bir talimattır, teknik engel değildir).
8. Codex ve Gemini commit, push, merge ve PR yapmaz. Bitince rapor verir: değişen dosyalar, koşulan testler (geçen/toplam), açık riskler. A diff'i inceler, testleri yeniden koşar, commit ve PR açar. CRITICAL görevde (AIE-01) bağımsız inceleme zorunludur.
9. Entegrasyon sırası: hazır olan önce; her PR `main`'e tek tek rebase edilir. Merge yalnız kullanıcının açık onayıyla.

## Kabul kriterleri

| Görev | Mod | Kriter |
|---|---|---|
| IMG-02 (A) | STANDARD | Pazaryeri kural ihlali listeleme öncesi gösterilir; birim testleri |
| DSH-03 (Codex) | STANDARD | Bildirim yalnız yetkili kullanıcıya gider; uygulama içi liste ve e-posta tercihi; e2e, başka tenant 404 |
| CRM-03 (Codex) | STANDARD | Tedarikçi ve satın alma siparişi; mal kabul stok hareketi üretir; aynı kabul iki kez stok artırmaz; e2e |
| ORD-04 (Codex) | FAST | Manuel sipariş girişi; stok otomatik düşer; e2e |
| AIE-01 (Gemini) | CRITICAL | Aşağıdaki açıklar kapanır; modül sınırı mimari testi; istek başka tenant verisi içeremez; birim ve güvenlik testleri; `aiu01`/`aiu03` e2e yeşil |
| AIU-02 (Gemini) | STANDARD | Görselden renk, materyal, kategori önerisi; düşük güven işaretlenir; onaysız ürüne yazılmaz; birim testleri |

## AIE-01 neden PLANNED görünüyordu (kod incelemesi, `94a020c`)

AIU-01/03 kendi içinde bir kural motoru ve kota defteriyle teslim edilmiş; AIE-01'in çekirdeği ayrıca yazılmamış. Durum: **kısmen var**.

Var olan: `ai_usage_ledger` ile aylık istek kotası ve maliyet kaydı (`ai-upload.service.ts`); `sanitizeAiText` ile injection/yasak ifade temizliği ve testi (`ai-prompt.engine.ts`); onay kapısı ve audit.

Eksik:

1. `backend/src/ai-engine` yok.
2. LLM sağlayıcı soyutlaması yok; tek üretici saf fonksiyon `generateMarketplaceSuggestion` (`rule-engine-v1`).
3. Kota önce okunup sonra artırılıyor; `ai-upload` işlemleri yalıtım düzeyi belirtmiyor. Eşzamanlı istekler kotayı aşabilir (kod okumasından çıkarım, testle doğrulanmadı).
4. Modül sınırı mimari testi ve "istek başka tenant verisi içeremez" testi yok.
5. `ai-upload` ürün tablosunu doğrudan okuyup yazıyor (modül kuralı ihlali).

Ayrıca AIU-03 kaydı "kuyrukta" der; uygulama eşzamanlı (senkron) istek içinde en çok 50 ürün işliyor. AIU-03 durumu değiştirilmedi; gerçek sağlayıcı bağlanmadan önce ele alınmalı.

## A akışı: pilot açıkları

- IMG-02: kod ana worktree'de commit edilmemiş; test ve PR bekliyor.
- OPS-03 prod kalanı, OPS-02 izleme/alarm, INF-14 Redis HA.
- Dış girdi bekleyen: EFT-01 entegratör stage hesabı, SUB-02 iyzico anahtarı, Trendyol pilot mağaza canlı doğrulaması.
