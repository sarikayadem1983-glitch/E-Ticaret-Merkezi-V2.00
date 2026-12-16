# Performans hedefleri ve yük testi (OPS-06)

## Nasıl ölçülür

1. `bash database/scripts/prepare-e2e-db.sh tm_e2e_perf`, migration'ları uygula, backend'i bu veritabanıyla ayrı portta ve ayrı Redis db'siyle aç.
2. Bir test mağazası ve firması kaydet; `database/scripts/perf-seed.sql` ile veri bas (yalnız `tm_e2e*` veritabanında çalışır).
3. `PERF_EMAIL=… PERF_PASSWORD=… node database/scripts/perf-load.mjs` (`PERF_REQUESTS`, `PERF_CONCURRENCY`).

## Hedefler (tek kullanıcı, p95)

| Yol | Hedef |
|---|---|
| Listeler (sipariş, ürün, stok) | 300 ms |
| Panel KPI | 500 ms |
| Raporlar (30 gün, ~17.000 sipariş) | 4 s |

## Ölçüm: 2026-12-13

Yerel geliştirme makinesi, Docker PostgreSQL 16, tek Node süreci. 50.000 sipariş (90 gün), 100.000 kalem, 5.000 ürün.

| Yol | 1 kullanıcı p95 | 10 eşzamanlı p95 |
|---|---|---|
| `orders` ilk sayfa | 50 ms | 931 ms |
| `orders` 500. sayfa | 66 ms | 1035 ms |
| `dashboard/kpis` | 89 ms | 310 ms |
| `reports/sales` gün / ürün | 1,1 / 1,2 s | 4,0 / 5,7 s |
| `reports/analytics` | 207 ms | 2,3 s |
| `profit/report` | 3,2 s | 35 s |
| `reports/stock` | 204 ms | 1,6 s |

Tek kullanıcı hedefleri karşılandı.

## Sipariş içeri alma: 2026-12-13

`backend/test/ops06-order-import.e2e-spec.ts`: 2 kalemli paketler, kalemler çapraz sırada, aynı stok satırları. Normal e2e'de 40 paket; ölçüm için `IMPORT_N=1000 IMPORT_PARALLEL=8`. Kanal sunucusu yok, paketler doğrudan `applyChannelPackage`'a verilir.

| 1.000 paket | İlk alış (oluştur + stok ayır) | Tekrar (değişiklik yok) |
|---|---|---|
| 8 paralel | 22,9 s (44/s) | 3,2 s (310/s) |
| 16 paralel | 20,3 s (49/s) | 3,4 s (296/s) |

Kilitlenme görülmedi. İlk koşuda (40 paket, yüklü makine) rezervasyon transaction'ı 5 s sınırını bir kez aştı; tekrarlanmadı. Bu hata siparişi kalıcı olarak ayrılmamış ve sayaçsız bırakıyordu; artık `unreserved` sayılır ve günlüğe yazılır ("Stok ayır" ile elle ayrılır).

## Senkron işinin tamamı: 2026-12-16

`backend/test/ops06-sync-load.e2e-spec.ts`: tek `orders-pull` işi; kuyruk, istek sınırı (varsayılan 10:5), 50'lik sayfalar, yerel sahte pazaryeri. CI 120 paketle koşar; ölçüm için `LOAD_N=5000`.

| Paket | Süre | Hız |
|---|---|---|
| 1.000 | 22,3 s | 45/s |
| 5.000 | 105,2 s | 48/s |

Süre veritabanına içeri almayla belirleniyor; istek sınırı darboğaz değil. Kalemler ürünle eşleşmiyor, yani stok ayırma bu ölçümde yok (o yol yukarıdaki 44-49/s ölçümünde). Gerçek pazaryeri gecikmesi dahil değil. Sipariş çekme işçisi tek eşzamanlı: büyük bir mağazanın işi diğer mağazalarınkini bu süre kadar bekletir.

## Bu ölçümde düzeltilenler

- `profit/report` ~16.000 siparişin üstünde 500 veriyordu (PostgreSQL parametre sınırı); siparişler artık 5.000'lik sayfalarla okunuyor.
- Aynı rapor sipariş başına 3-4 sorgu atıyordu; maliyet profili, komisyon ve listeleme istisnaları rapor başına bir kez okunuyor.
- Satış ve analiz raporları sipariş başına yeni tarih biçimleyici kuruyordu (`reports/sales` gün: 3,7 s → 1,1 s; `analytics`: 1,8 s → 0,2 s).

## Açık kalanlar

- Raporlar Node sürecinde hesaplanıyor: eşzamanlı ağır raporlar birbirini ve diğer istekleri bekletir (10 eşzamanlı `profit/report` = 35 s). Gerekirse SQL tarafında toplama veya işçiye taşıma.
- Prod benzeri ortamda ölçüm yapılmadı (INF-11 sonrası).
