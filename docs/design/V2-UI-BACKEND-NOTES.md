# V2.0 arayüz: backend bağlama notları

Durum (2026-12-20): Tasarım sistemi, 16 portallı menü ve yeni sayfalar merge edildi (PR #339, #340). Yeni sayfalar örnek veri kullanır. Veri `frontend/src/services/*` altında; sayfalar bu dosyalardaki fonksiyonları çağırır. Gerçek API bağlarken yalnızca bu dosyalar değişir.

Anasayfa (2026-12-28, kullanıcı kararı): Komuta Merkezi tasarımı `komuta-merkezi-tasarim.html` dosyasındadır. Yeni uç yoktur; `useCommandCenter` mevcut uçları okur. Yetki yoksa kart görünmez, yüklenemeyen sayı "—" olur.

Menü ve yazı tipi (2026-12-27, kullanıcı kararı): 16 portallı menünün yerini iş türüne göre 9 bölüm aldı. Üstte Komuta Merkezi ve "Bugün ne yapmalıyım?" sabittir; aynı anda tek bölüm açılır. Raporlar ait oldukları bölümdedir. Bildirimler ve Profil üst bardadır; `/ui-kit` menüde yoktur, adresi çalışır. Liste ve yetkiler: `frontend/src/lib/nav-groups.ts`. Panelin tek yazı tipi IBM Plex Sans'tır (0/O ve 1/l/I ayrılır, rakamlar eşit genişliktedir); kod parçalarında JetBrains Mono kalır.

AI Mağaza Yönetim Paneli (2026-12-27, kullanıcı kararı): yan menünün altında, profilin üstünde ayrı portal bağlantısıdır. Yeni sekmede ayrı uygulamayı açar (yerelde `http://localhost:3001/`). İki uygulamanın oturumu, verisi ve kodu ayrıdır; tek oturum açma yoktur. Adres `NEXT_PUBLIC_AI_PANEL_URL` ile verilir, boşsa bağlantı görünmez. FaturaKes menüsünde yoktur.

Kurallar: her tablo `tenant_id` taşır, her sorgu `tenant_id` ile filtrelenir, modüller birbirinin tablosuna doğrudan erişmez.

## Paketleme Asistanı (`/packing`, `services/packing.ts`)
- `GET /api/v1/packing/queue`: bekleyen ve paketlenen siparişler, satır başına `sku`, `barcode`, `required`, `scanned`.
- `POST /api/v1/packing/:orderId/scan` gövde `{ barcode }`: sunucu doğrular, sayacı artırır, yanlış ürün için 422 döner.
- `POST /api/v1/packing/:orderId/complete`: son ürün okununca etiket ve fatura işini kuyruğa alır (mevcut kargo etiketi ve e-fatura servisleri).
- Tablolar: `packing_sessions(id, tenant_id, order_id, status, started_at, completed_at, user_id)`, `packing_scans(id, tenant_id, session_id, barcode, result, scanned_at)`.
- Barkod-SKU eşlemesi mevcut varyant barkodundan gelir; yeni tablo gerekmez.

## Otomasyon Kuralları (`/rules`, `services/rules.ts`)
- `GET/POST /api/v1/automation-rules`, `PATCH /api/v1/automation-rules/:id` (aktif/pasif), `POST /api/v1/automation-rules/simulate` (kuru çalıştırma, veri değiştirmez).
- Tablo: `automation_rules(id, tenant_id, name, conditions jsonb, actions jsonb, active, created_by, created_at)`.
- Mevcut `/automations` (eski) ile birleştirme kararı gerekir; şimdilik ikisi yan yana.
- Eylemler fiyat veya satış durumu değiştirdiği için çalıştırma ayrı onaylı iş olmalı; simülasyon önce.

## Kargo SLA ve istisna kuyruğu (Komuta Merkezi, henüz yapılmadı)
- Sipariş tablosunda pazaryerinden gelen `ship_by` (son kargolama zamanı) alanı gerekir; sayaç istemcide hesaplanır.
- `GET /api/v1/orders/exceptions`: SLA < 1 saat, zararına satış veya eksik adres.

## Net kâr / True Landed Cost (Siparişler, henüz yapılmadı)
- `GET /api/v1/orders/:id/landed-cost`: satış, COGS, komisyon, kargo+desi, ambalaj, tahmini iade payı, reklam/ACOS kalemleri. Kaynaklar mevcut kâr raporu servisleri; yeni tablo gerekmez, yalnızca sipariş başına hesap ucu.
- Listeye `netProfit` ve `netMarginPct` alanı eklenmeli (sütun için).

## Stok tükenme tahmini (Çatı Depo, henüz yapılmadı)
- Günlük satış hızı için son 14 günün satır bazlı satışı gerekir: `GET /api/v1/stock/velocity`. Güvenlik stoğu zaten "Eşik" alanı olarak vardır; ATP = eldeki − ayrılmış − eşik.

## Entegrasyonlar, Yedekleme, Mutabakat, Rakip takibi (`services/ops.ts`)
- Entegrasyon durumu: mevcut kanal hesabı ve bağlantı testi uçlarından türetilir (`sync/connection-test`).
- Yedekleme: `GET/POST /api/v1/system/backups`, `GET /api/v1/system/health`. Platform yöneticisine özel yetki; tenant verisi karıştırılmaz.
- Mutabakat: `GET /api/v1/finance/reconciliation` (pazaryeri hak ediş ekstresi ile beklenen tutar). Mevcut `reports/settlements` verisi kaynak olabilir.
- Rakip takibi: `competitors(id, tenant_id, url, store, created_at)`, `competitor_snapshots(competitor_id, taken_at, price, stock, sales_estimate)`. Dış sayfayı okumak hukuki ve teknik değerlendirme ister; onaysız canlı kazıma yapılmaz.

## Toplu "Paketlemeye gönder" (Siparişler, yapıldı)
- `POST /api/v1/orders/bulk/send-to-pack` (`orders:write`), gövde `{ orderIds: uuid[] }` (en çok 100). Yalnız `pack_status = PENDING` ve kargolanmamış siparişler `IN_QUEUE` olur; yanıt `{ queued, skipped }`. Yazma yetkisi şirket başına denetlenir, yetkisiz şirketin siparişi atlanır. Yalnız yerel durum değişir: pazaryerine, kargo firmasına veya e-fatura sağlayıcısına hiçbir çağrı gitmez.
- Toplu etiket ve toplu fatura canlı dış işlem olduğu için `BulkOrderService` kapsamında yapılmadı; sipariş sayfasındaki mevcut tek tek akışları (onaylı) kullanılır. Toplama listesi istemcide `consolidatePicking` ile üretilir, sunucu ucu gerekmedi.
