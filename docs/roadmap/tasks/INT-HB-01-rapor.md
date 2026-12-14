# INT-HB-01 uygulama raporu

14 Aralık 2026 · tm-hb · feature/int-hb-01 · Yerel değişiklikler

## Uygulama ve dosyalar

- backend/src/channels/channel-adapter.ts ve backend/src/channels/hepsiburada.adapter.ts — Dört alanın tamamı gizli. Basic Auth ve User-Agent kullanılır. Bağlantı testi ilk listeleme sayfasını ister. 401 INVALID_CREDENTIALS, 403 FORBIDDEN, ağ ve 5xx hataları UNAVAILABLE döner. Yönlendirme izlenmez.
- backend/src/sync/sync.module.ts, backend/src/sync/connection-test.controller.ts ve backend/src/app.module.ts — Adaptör ve modül kaydı, kapalı portal kontrolü. Mevcut ChannelsService zarf şifrelemesi ve credentialsFor kullanılır. Kuyruk ve bağlantı testi SYNC_LIVE_CALLS açık değilken pazaryerine gitmez.
- backend/src/hepsiburada/hepsiburada.module.ts, hepsiburada.controller.ts ve hepsiburada.sync.ts — listings-pull ve catalog-match ayrı işlerdir. Şirket içindeki tekil satıcı SKU eşleşmesi mevcut varyanta bağlanır. Aynı hesaptaki HB SKU için iki iş de aynı variant referansını kullanır. Mevcut bağ değiştirilmez. Eşleşmeyen kayıtlar atlanır, taslak ürün açılmaz.
- backend/src/plans/modules.catalog.ts ve modules.catalog.spec.ts — Mevcut pazaryeri portal kuralları ve bağımsız kapatma testi.
- backend/src/hepsiburada/hepsiburada.spec.ts ve backend/test/int-hb01-channel.e2e-spec.ts — Yerel HTTP ve izolasyon senaryoları.
- docs/API_DOCUMENTATION.md ve docs/roadmap/tasks/INT-HB-01-rapor.md — API ve uygulama kaydı.
- Frontend account-dialog.tsx alanları kanal tanımından alıyor. Frontend, bağımlılıklar ve şema değişmedi.

## Kontroller

- İlk npm ci, Prisma için MIGRATION_DATABASE_URL eksik olduğundan postinstall aşamasında durdu. npm ci --offline --no-audit ile yalnız süreçte postgresql://127.0.0.1:1/unused kullanıldı. Kurulum ve prisma generate başarılı. Mevcut yapılandırmanın dotenv yükleyicisi 0 değişken bildirdi. .env oluşturulmadı veya değiştirilmedi.
- npm test -- --maxWorkers=1 — 100/100 dosya, 1189/1189 test geçti.
- npx tsc --noEmit -p tsconfig.build.json — başarılı.
- npm run lint — ilk çalıştırmada yeni testteki unbound-method uyarısı giderildi. Ardından Hepsiburada testleri 5/5 geçti. Tekrar lint çıkışı 0, değişen dosyalarda uyarı yok. Kapsam dışında 17 TypeScript uyarısı kaldı.
- git diff --check — başarılı.

E2E talimat gereği çalıştırılmadı. Şifreli kayıt, yanıtta sızıntı olmaması, diğer tenant için 404 ve kapalı portal için 403 senaryoları Claude tarafından çalıştırılmalı. Kimlik bilgisi incelemesi Claude'a ait. Dev veritabanına, canlı veya SIT pazaryeri servislerine bağlanılmadı. Commit, push, merge ve PR yapılmadı.

## Resmî kaynaklar

- [Listeleme](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=listeleme&product=listeleme&version=v1&op=getListings&view=endpoint) ve [alanlar](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=listeleme&guide=listing-bilgilerini-guncelleme-1&product=listeleme&version=v1&view=guide)
- [Mağaza ürünleri](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=katalog-urun-entegrasyonu&product=katalog-urun-entegrasyonu&version=v1.0&op=getAllProductsByMerchantId&view=endpoint) ve [katalog kılavuzu](https://developers.hepsiburada.com/tr/companies/hepsiburada/products/katalog-urun-entegrasyonu/v1.0/guides/katalog-onemli-bilgiler)
- [Servis anahtarı](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=baslangic&product=api-authentication&version=v1.0&guide=entegratore-servis-anahtari-eklemegoruntuleme&view=guide)

## Doğrulanmadı ve açık riskler

- Portal gerçek yanıt örneği için çağrı istiyor. İki GET yanıtının zarfı, katalogdaki SKU alanlarının her satırda bulunması ve son sayfa davranışı doğrulanmadı. Kod doğrudan dizi veya tek dizi içeren nesne kabul eder. Eksik/geçersiz SKU sayfayı durdurur. Kısa sayfa son kabul edilir. 1000 sayfa yerel güvenlik sınırıdır.
- Kullanıcı adı ile merchantId eşitliği doğrulanmadı. Ayrı girilir. Hesaba özel User-Agent ve servis anahtarı değerleri, yanlış kimliğin gerçek HTTP kodu ve canlı limitler denenmedi. UUID ve uzunluk kısıtları yerel doğrulama tercihleridir.
- HEPSIBURADA_API_BASE ve HEPSIBURADA_CATALOG_BASE yalnız güvenilir sunucu yapılandırmasından verilmelidir. Bu adreslere kimlik bilgisi gönderilir. Testlerde yalnız loopback kullanıldı. Canlıya açmadan önce resmî örnek yanıt ve limit kontrolü gerekir.

## Claude doğrulaması (14 Aralık 2026)

- Bağımsız inceleme: Critical/High yok. İki Medium ve iki Low bulgu kapatıldı. Liste sayfaları artık 100'lük istenir ve boş sayfada biter; kısa sayfa son sayılmaz.
- Açık risk (Low): Hepsiburada son sayfadan sonra dizisiz bir zarf dönerse (ör. `data: null`) tamamlanan iş hatalı görünür. Boş mağaza için de geçerlidir. Gerçek yanıt örneğiyle doğrulanmalı.
- Canlıya açmadan önce: gerçek yanıt şeması, azami sayfa boyutu ve istek limiti doğrulanmalı.
