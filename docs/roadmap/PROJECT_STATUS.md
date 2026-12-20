# Proje Durumu

Son güncelleme: 2026-12-20 (sipariş/ürün yeniden tasarım, ürün toplu işlemler) · Kaynak görev durumları TASK_REGISTER.md.

## 1. Özet

| Ölçü | Değer |
|---|---|
| Toplam EPIC / görev | 33 / 143 (INF-21 2026-12-09 eklendi; 133 + 6 kullanıcı yönetimi MVP dilimi + 2 kullanıcı kararı 2026-10-30: OPS-08, USR-21 + USR-19b, 2026-11-14) |
| Tamamlanan | 106 / 143 tekil görev ID'si (%74,1) — `DONE-MERGED` (2026-12-17: +IMG-03/#306, +CMP-03/#303, +CMP-02/#300, +AIE-03/#301; 2026-12-14: +INT-TY-01, +OPS-04; 2026-12-12: +USR-20, +INF-17, +RPT-04, +AIU-03, +INF-15/#209, +INF-16/#210, +SUB-02 UI/#207, +Launch Plan/#208; 2026-12-11: +EFT-03, +FKC-04, +EFT-04, +SUB-03, +CMP-01, +AIU-01, +STL-01, +STL-02, +STL-03, +RPT-03, +SHP-03; A 57, B 40, C 3) |
| BLOCKED | 0 |
| Sürüm A (Trendyol-only MVP) ilerleme | 58 / 59 görev dev'de. Kalan 1: OPS-03 (prod altyapısı; kullanıcı kararı). INT-TY-01 dev'de; ilk canlı ürün oluşturma prod alan adını bekliyor. INT-TY-03 kodu tamam; canlı ilk yazmalar kullanıcı onayıyla |
| Sürüm B / C | 63 / 21 görev. B: 23 DONE-MERGED, 1 IN-PROGRESS (SUB-02 kısmi), 39 PLANNED; C: 21 PLANNED |
| Açık PR | Yok (2026-12-13 akşamı: #226–#240 merge edildi ve dev\'e alındı. #222–#224 2026-12-13 kullanıcı onayıyla merge edildi, deploy edilmedi). Önceki kayıtlar: 2026-12-11 kullanıcı onayıyla merge: #194 `45b8d18` (EFT-03 fatura iptali ve iade faturası, dev'e alındı). 2026-12-10 kullanıcı onayıyla merge: #193 `0251213` (PRF doküman), #192 `073ca70` (PRF-03), #191 `392b4e8` (PRF-02), #190 `905be09` (PRF-01 adım 2), #188 `3385627` (doküman), #189 `4fc6be4` (PRF-01 adım 1), #187 `24111f3` (INF-21 kaydı, ignore), #135 `b0ebacc` (R-32). 2026-12-10 kullanıcı onayıyla merge: #186 `62b8556` (INF-21). 2026-12-09 kullanıcı onayıyla merge: #184 `8066839`, #185 `023c709` (FKC-06 doküman). 2026-12-09 kullanıcı onayıyla merge: #182 `54f047b` (FKC-06). 2026-12-09 kullanıcı onayıyla merge: #176 `64bbfc2` (FKC-03). 2026-12-08 kullanıcı onayıyla merge: #164 `94850e8`, #162 `8844e2b`, #165 `888081a`, #166 `e042fa5`, #167 `9e97775` (FKC-01; #163 yanlışlıkla `docs/faturakes-cloud-plan` dalına `604baec`) |
| `origin/main` | `723812a` (2026-12-20; #337 merge) |
| USR-T11 doğrulama (geçmiş, 2026-11-16) | Kod 3f42e76, CI [43843739033](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/actions/runs/43843739033): unit 571/571, e2e 471 geçti + 1 Mailpit skip, frontend 206/206; build/lint yeşil. Yerel typecheck/lint çıkış 0. CRITICAL bağımsız inceleme temiz |
| USR-T9 testleri (geçmiş, 2026-11-15) | Kod `df54a82`, CI [43745748422](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/actions/runs/43745748422): backend unit 572/572, e2e 467 geçti + 1 Mailpit skip, frontend 198/198; build/lint yeşil. Yerel: mail/davet 30/30, tam unit 572/572, typecheck ve lint çıkış 0. Dev DB kullanılmadı |
| Dev ortamı | `723812a` (2026-12-20 ~14:25; #329–#336 Hepsiburada/n11/Amazon stok-fiyat, sipariş çekme ve bağlantı, migration yok; backend yeniden derlendi, `/health` ok, 4 pazaryerinin `orders-pull` ucu oturumsuz 401). Önceki `60f331f` (#326 ürün toplu fiyat hedef kâr kipi). Önceki `d30ef90` (#323 sipariş/ürün yeniden tasarım + #324 ürün toplu işlemler, migration yok). Önceki: `dd29542` (2026-12-18 ~20:10; #317 OPS-05 taslak bandı kalktı, #318 sipariş çekme aralığı seçici, #319 sipariş listesi toplu/tekil fatura kes, fatura indir, kargo etiketi, pasif firmalar gizli; migration yok; backend `npm run build` + yeniden başlatma, `/health` ok, `GET /orders/:id/invoice-link` oturumsuz 401; frontend dev sunucusu kodu canlı alır) |
| Dev DB şeması | Tüm migration'lar (25) uygulandı; son `20261206120000_drop_users_tenant_id` (USR-18, 2026-12-06, kullanıcı onayıyla); öncekiler `20261201120000_order_returns`, `20261130120000_import_jobs`, `20261129200000_customers`, `20261129180000_channel_returns`, `20261129100000_order_cargo`. Önceki son son `20261126200000_variant_purchase_cost` (RPT-02, 2026-11-27, kullanıcı onayıyla). Önceki `20261122170000_product_images` (IMG-01, 2026-11-22, kullanıcı onayıyla; yedek `deploy-ceee47e/ticaret_merkezi-20261122-150035.dump`, izole prova 13/13). Önceki `20261114190000_stock_thresholds`. Önceki `20261113120000_sync_engine` (INT-02, 2026-11-13, kullanıcı onayıyla; yedek `ticaret_merkezi-20261113-210949.dump`, izole prova ok). Önceki `20261112210000_user_tokens` (USR-19, kullanıcı onayıyla; yedek `ticaret_merkezi-20261112-210146.dump`; `migrate status` 2026-11-13: güncel). Önceki `20261112190000_channel_mapping` (CAT-06, 2026-11-12, kullanıcı onayıyla; yedek `ticaret_merkezi-20261112-184613.dump` + izole prova 10/10). Aşama 2 (`migrations-pending/`) uygulanmadı |
| Son testler (`ceee47e`, yerel, 2026-11-22) | backend unit 600/600, e2e 496 geçti + 1 skip (Mailpit); frontend unit 215/215; Playwright 23/23 (çalışan dev), ayrıca eski süre sınırlarıyla izole DB'de 23/23 ×2; smoke 46/46. Önceki (`804886c`, 2026-11-18): unit 591/591, e2e 479 + 1 skip, frontend 208/208 |

### Modül bazında tamamlanma (görev sayısına göre)

| Modül | Tamamlanan / Toplam | % | Not |
|---|---|---|---|
| M01 — SaaS altyapısı ve güvenlik (INF) | 20 / 21 | 95 | INF-15 (#209), INF-16 (#210), INF-17 (2026-12-12) dev'de; kalan: INF-14 (Redis HA) |
| M02 — Kullanıcılar, firmalar, roller (USR) | 29 / 30 | 97 | USR-18 (2026-12-06) ve USR-20 2FA (2026-12-12) dev'de; kalan 1 PLANNED |
| M03 — Dashboard (DSH) | 2 / 3 | 67 | DSH-03 DONE-PR (#222) |
| M04 — Ürün kataloğu (CAT) | 6 / 6 | 100 | Tamamı dev'de |
| M05 — AI destekli ürün yükleme (AIU) | 2 / 3 | 67 | AIU-01, AIU-03 dev'de; AIE-01 ve AIU-02 dev'de; AIU-02 arayüzü ürün sayfasında |
| M06 — Toplu içe aktarma: Excel/CSV ve URL (IMP) | 3 / 4 | 75 | Kalanlar PLANNED |
| M07 — Ürün görsel yönetimi (IMG) | 1 / 3 | 33 | IMG-02 DONE-NOT-DEPLOYED (#219); IMG-03 PLANNED |
| M08 — Pazaryeri API entegrasyonları (INT) | 6 / 25 | 24 | INT-TY-01 DONE-MERGED (canlı oluşturma denenmedi) |
| M09 — Siparişler (ORD) | 3 / 4 | 75 | Kalanlar PLANNED |
| M10 — Stok ve depo (INV) | 4 / 4 | 100 | Tamamı dev'de |
| M11 — Kargo, iptal ve iade (SHP) | 3 / 3 | 100 | Tamamı dev'de (SHP-01, SHP-02, SHP-03 — 2026-12-11) |
| M12 — e-Fatura / e-Arşiv ve muhasebe (EFT) | 0 / 5 | 0 | Motor #161 merge; EFT-02 DONE-NOT-DEPLOYED (#164 `94850e8`), EFT-01 DONE-MERGED (2026-12-16, canlı giriş denemesi; satır sayıları güncel değil) |
| M13 — Müşteriler ve tedarikçiler (CRM) | 2 / 3 | 67 | CRM-01, CRM-02 dev'de |
| M14 — Kampanya ve reklam (CMP) | 3 / 3 | 100 | CMP-03 dev'de (#303, 2026-12-17; yalnızca API, arayüz yok); CMP-02 dev'de (#300, 2026-12-17); CMP-01 dev'de + `/campaigns` UI & gerçek oturum BFF doğrulaması tamam (2026-12-12); kalanlar PLANNED |
| M15 — Kârlılık ve gider hesaplama (PRF) | 3 / 3 | 100 | PRF-01 (#189/#190), PRF-02 (#191), PRF-03 (#192) dev'de (`073ca70`) |
| M16 — Hakediş ve mutabakat (STL) | 3 / 3 | 100 | Tamamı dev'de (STL-01, STL-02, STL-03 — 2026-12-11) |
| M17 — Raporlama (RPT) | 4 / 4 | 100 | Tamamı dev'de (RPT-01..04 — 2026-12-12) |
| M18 — AI asistan ve otomasyonlar (AIE) | 0 / 4 | 0 | Sayı güncel değil; AIE-03 dev'de (#301, 2026-12-17), durumlar için TASK_REGISTER.md |
| M19 — Abonelik ve ödeme (SUB) | 3 / 4 | 75 | SUB-01, SUB-03, SUB-04 dev'de; SUB-02 IN-PROGRESS (iyzico adaptörü + `/plan` BFF/UI + eşzamanlı idempotency E2E tamam; `.env` sandbox anahtarları ve canlı doğrulama bekleniyor) |
| M20 — Sistem yönetimi, izleme ve güvenlik (OPS) | 3 / 8 | 38 | OPS-05 dev'de; OPS-03 IN PROGRESS, kalanlar PLANNED |
| **Toplam** | **101 / 143** | **70,6** | TASK_REGISTER kanonik tablolarından (2026-12-12) |

## 2. Merge edilen, deploy edilmemiş PR'lar

| PR | İçerik | Merge | Migration |
|---|---|---|---|

Önceki: #164, #162, #165, #166, #167, #168 2026-12-08'de dev `fef8c16`'ya deploy edildi. Önceki: #108–#112, #114, #115, #117 2026-11-30'da dev `c0d13f9`'a deploy edildi. Önceki: #103–#106 2026-11-27'de dev `e87ae50`'ye deploy edildi. #25–#30 (`5ac1401`) 2026-11-12'de dev'e deploy edildi. #6–#16 (`f010233`), #19 (`8fc7ae3`), #22 ve #23 (`0437c16`) 2026-10-30'da dev'e deploy edildi ve bu tablodan çıkarıldı; ayrıntı §3 ve §6.

Aşama 2 (USR-18) `database/prisma/migrations/20261206120000_drop_users_tenant_id/` altında; dev DB'ye uygulanmadı, kullanıcı onayı bekler.

## 3v. Dev deploy kaydı (2026-11-22, `main` @ `ceee47e`)

Yalnızca dev ortamında, kullanıcı onayıyla (merge, migration ve deploy). Prod'a dokunulmadı.

| İş | Merge | Dev deploy | Doğrulama |
|---|---|---|---|
| Next.js 16.4.6 (#84) | `f5b7bae` | `ceee47e` | Playwright 23/23 dev'de; eski sınırlarla (test 60 sn, beklenti 5 sn) izole DB'de iki ardışık tur 23/23 |
| OPS-03 dev dilimi (#85) | `f708d47` | Betik; servis yok | `backup.sh` bu deploy'da kullanıldı: 41 tablo geri yüklemede eşit. Prod kısmı, zamanlayıcı, temiz küme ve nesne arşivi geri yüklemesi doğrulanmadı |
| IMG-01 + INF-12 canlı testler (#86) | `e341cc1` | `ceee47e` + migration | İzole prova 13/13; deploy sonrası verify.sql 4/4, eski 40 tablonun satır sayısı değişmedi; smoke'ta yükleme, imzalı URL 200, imzasız 403, başka tenant 404, silme, nesne 404 |
| USR-T13 / USR-T15 (#87) | `ceee47e` | `ceee47e` | Playwright davet, rol değişikliği ve mobil kart testleri |

Yedekler: `tm-backups/deploy-ceee47e/` (DB + nesne arşivi), `tm-backups/rehearse-ceee47e/`. Backend e2e 496 + 1 skip, unit 600/600; frontend unit 215/215. Smoke 46/46 (`tm-backups/smoke-ceee47e.log`). Playwright CI'da koşmuyor; CI'da MinIO olmadığından canlı depolama testi orada atlanır.

Test süresi artışı (#84): `ceee47e` artışsız da geçiyor; mevcut testlerde artışın gizlediği bir hata görülmedi. #84'ün ilk turlarındaki düşüşlerden biri (`users.spec.ts` davet iptali, `revoked.ok()`) zaman aşımı değil başarısız HTTP yanıtıydı; o turun yanıt kodu saklanmadığı için nedeni kesinleşmedi, `ceee47e` üzerindeki üç turda tekrarlamadı. `next start` http'de çalışmadığından (R-24) prod modunda Playwright koşulmadı.

Geri alma: `git checkout 071ad34`, `npm ci` + backend build + yeniden başlatma (migration yalnızca tablo ve indeks ekler). Şema geri alma: `down.sql` yalnızca `product_images` boşken çalışır; doluysa durur.

## 3u. Dev deploy kaydı (2026-11-22, `main` @ `804886c`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-19). #73, #74, #75, #77, #78, #79, #80, #81, #82. Migration yok. 2026-11-19 denemesi zaman aşımına uğradı, 2026-11-22'de tamamlandı. Yedek: `tm-backups/deploy-804886c/ticaret_merkezi-20261119.dump`. Backend build + başlatma; `/health` ok; smoke tümü geçti (`tm-backups/smoke-804886c.log`). Frontend `npm run dev`: `/login` ve `/forgot-password` 200. Playwright koşulmadı. INF-12: MinIO konteyneri ve `STORAGE_*` ayarları dev'de yok, nesne depolama doğrulanmadı. `npm audit`: `next@16.4.1` 7 advisory (moderate), düzeltme `16.4.6`. Geri alma: `git checkout cb07e60`, backend build + yeniden başlatma.

## 3t. Dev deploy kaydı (2026-11-14, `main` @ `cb07e60`)

Yalnızca dev ortamında, kullanıcı onayıyla. #71 INV-04 (stok transferi ve sayımı, API). Migration yok. PR CI ✓. Backend build + yeniden başlatma; `/health` ok; smoke 32/32 (`tm-backups/smoke-cb07e60.log`). Geri alma: `git checkout e6a85b2`, backend build + yeniden başlatma.

## 3s. Dev deploy kaydı (2026-11-14, `main` @ `dc64348`)

Yalnızca dev ortamında, kullanıcı onayıyla. #69 IMP-04 (ürün ve stok CSV dışa aktarma). Migration yok. PR CI ✓. Backend build + yeniden başlatma; `/health` ok. Smoke (giriş hız sınırı penceresi dolduktan sonra tek koşu, `tm-backups/smoke-a9edbe5.log`, `a9edbe5` + `dc64348` kodunu kapsar): 32/32. Geri alma: `git checkout ad4c803`, backend build + yeniden başlatma.

## 3r. Dev deploy kaydı (2026-11-14, `main` @ `a9edbe5`)

Yalnızca dev ortamında, kullanıcı onayıyla. #67 (profil: e-posta doğrulama durumu ve yeniden gönderme; `/auth/me` `emailVerified`). Migration yok. PR CI ✓. Backend build + yeniden başlatma; `/health` ok. İlk smoke denemesi giriş ucunun IP hız sınırına (429, gün boyu çok sayıda test girişi) takıldı — uygulama hatası değil; pencere dolduktan sonra tekrar koşuldu: bkz. `tm-backups/smoke-a9edbe5.log`. Geri alma: `git checkout dab71fe`, backend build + yeniden başlatma.

## 3q. Dev deploy kaydı (2026-11-14, `main` @ `4c029c0`)

Yalnızca dev ortamında, kullanıcı onayıyla. #64 DSH-02 (KPI uç noktası + dashboard kartları) ve #65 (Modüller paneli: Siparişler ve Ürünler/Stok "Açık"). Migration yok. Her iki PR CI ✓. Backend build + yeniden başlatma; `/health` ok; smoke 32/32. Arayüz (masaüstü + mobil, konsol hatası yok): test hesabında Bugünkü satış 909,50 ₺ / 2 sipariş (rapor ile aynı), Kargo bekleyen 2, Düşük stok 1, Entegrasyon hatası 0. Geri alma: `git checkout cd83fea`, backend build + yeniden başlatma.

## 3p. Dev deploy kaydı (2026-11-14, `main` @ `cd83fea`)

Yalnızca dev ortamında, kullanıcı onayıyla. #62 USR-19b (yalnızca frontend; migration yok). PR CI ✓. Frontend `npm run dev` dosyaları sıcak yükledi; `/forgot-password`, `/reset-password/*`, `/verify-email/*` oturumsuz 200. Uçtan uca (yerel dev + Mailpit, `tm-backups/ui-recovery.mjs`): şifremi unuttum → bağlantı → yeni şifre → aynı bağlantı ikinci kez reddedildi → yeni şifreyle giriş. Geri alma: `git checkout 0376db8`.

## 3o. Dev deploy kaydı (2026-11-14, `main` @ `cfb9689`)

Yalnızca dev ortamında, kullanıcı onayıyla. #60 (R-26: katalog yazımında serileştirme çakışmasında yeniden deneme). Migration yok. PR CI ✓; backend build + yeniden başlatma; `/health` ok; smoke 32/32 (`tm-backups/smoke-cfb9689.log`). Geri alma: `git checkout e14612e`, backend build + yeniden başlatma.

## 3n. Dev deploy kaydı (2026-11-14, `main` @ `ce85f36`) — süreç sapması

**Sapma:** OPS-01 commit'i (`ce85f36`) yanlışlıkla yerel `main` üzerinde oluşturulup doğrudan `origin/main`'e push edildi; PR açılmadı (AGENTS.md: "main'e doğrudan push yapılmaz"). Fark edildiğinde geçmiş yeniden yazılmadı (paylaşılan dalda force push yıkıcı olurdu). Telafi: push sonrası `main` CI koşusu ✓ (backend, frontend) doğrulandı; değişiklik aynı testlerden geçmişti. Önlem: branch protection (R-11) açılırsa bu tür push engellenir — kullanıcı yapılacaklar listesinde.

- Testler (commit öncesi, yerel): backend unit 563/563 (maskeleme 16, logger 4), izole e2e 458/459 (1 skip Mailpit; ilk koşuda R-26 kararsızlığı, tekrar koşu temiz), lint 0, build ok.
- Migration yok. Backend build + yeniden başlatma (log `tm-backups/backend-ce85f36.log`); `/health` 200 ve `X-Request-Id` başlığı var.
- Smoke (`tm-backups/smoke-ce85f36.log`): 32/32. Logda erişim satırları var; smoke e-postaları logda görünmüyor.
- Geri alma: `git checkout 0568b56`, backend build + yeniden başlatma.

## 3m. Dev deploy kaydı (2026-11-14, `main` @ `0568b56`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `dfdd154` → `0568b56`: #57 IMP-01 (içe aktarma modülü + `/products/import`). Migration yok.

- PR CI ✓. Backend build + yeniden başlatma (log `tm-backups/backend-imp01.log`); `/health` ok. Frontend sıcak yükledi.
- Smoke (`tm-backups/smoke-imp01.log`): 32/32.
- Arayüz uçtan uca (`tm-backups/ui-import.mjs`, yerel test hesabı): formül hücreli/eksik SKU'lu/yanlış KDV'li dosya → 3 hata satır/kolon bazında, hiçbir şey kaydedilmedi; temiz dosya → kontrol → içe aktar → 1 ürün (2 varyant) oluşturuldu; konsol hatası yok.
- Pazaryerine istek gönderilmedi.
- Geri alma: `git checkout dfdd154`, backend build + yeniden başlatma.

## 3l. Dev deploy kaydı (2026-11-14, `main` @ `ad4de17`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `a89a090` → `ad4de17`: #55 INV-03 (migration `20261114190000_stock_thresholds` + stok ekranı).

- PR CI ✓.
- Yedek + prova: `backup-and-rehearse.sh tm-backups/deploy-inv03` → **12/12**. Yedek `tm-backups/deploy-inv03/ticaret_merkezi-20261114-163344.dump`.
- Dev DB: 1 migration uygulandı, `migrate status` güncel. Backend generate + build + yeniden başlatma (log `tm-backups/backend-ad4de17.log`); `/health` ok. Frontend sıcak yükledi.
- Smoke (`tm-backups/smoke-ad4de17.log`): 32/32.
- Arayüz: `/stock` masaüstü ve mobil, konsol hatası yok; test hesabında eşik altı ürün listesi ve uyarı bandı doğru (3 / eşik 5).
- Pazaryerine istek gönderilmedi.
- Geri alma: dump restore + `git checkout a89a090`, backend build + yeniden başlatma.

## 3k. Dev deploy kaydı (2026-11-14, `main` @ `633f250`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `24a900a` → `633f250`: #53 RPT-01 (backend rapor modülü + frontend `/reports`). Migration yok.

- PR CI ✓. Backend build + yeniden başlatma (log `tm-backups/backend-rpt01.log`); `/health` ok. Frontend dev sunucusu sıcak yükledi.
- Smoke (`tm-backups/smoke-rpt01.log`): 32/32.
- Arayüz: `/reports` masaüstü ve mobil, konsol hatası yok; test hesabında 2 sipariş, ciro 909,50 ₺ (709,60 + 199,90) doğru.
- Pazaryerine istek gönderilmedi.
- Geri alma: `git checkout 24a900a`, backend build + yeniden başlatma.

## 3j. Dev deploy kaydı (2026-11-14, `main` @ `9d4eb11`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `c05567e` → `9d4eb11`: #51 INV-02 (migration `20261114170000_stock_reservations` + stok API + sipariş entegrasyonu).

- Merge öncesi PR CI ✓; bağımsız CRITICAL inceleme 2. tur APPROVE.
- Yedek + prova: `backup-and-rehearse.sh tm-backups/deploy-inv02` → **14/14** (verify.sql 5/5, eski tablolar değişmedi, ikinci deploy no-op, down.sql şemayı birebir geri getirdi, dolu veride durdu). Yedek `tm-backups/deploy-inv02/ticaret_merkezi-20261114-161110.dump`.
- Dev DB: `prisma migrate deploy` 1 migration uyguladı, `migrate status` güncel.
- Backend `prisma generate` + build + yeniden başlatma (log `tm-backups/backend-9d4eb11.log`); `/health` ok. Frontend değişmedi.
- Smoke (`tm-backups/smoke-9d4eb11.log`): 32/32 — önceki 26 + INV-02: depo oluşturma, açılış hareketi, sipariş rezervasyonu (5 stok, 2 ayrıldı, 3 kullanılabilir), kargolama sonrası 3/0, eksi stok 409.
- Pazaryerine istek gönderilmedi.
- Geri alma: dump restore + `git checkout c05567e`, backend build + yeniden başlatma.

## 3i. Dev deploy kaydı (2026-11-14, `main` @ `75ce1de`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `5769db9` → `75ce1de`: #49 ORD-03 (frontend sipariş ekranları + ORD-02 kalem sıralaması düzeltmesi). Migration yok.

- PR CI: ilk koşu backend e2e'de kararsız (aynı INSERT'te oluşan kalemlerin sırası); `created_at, sku` sıralamasıyla düzeltildi, ikinci koşu ✓.
- Backend build + `node dist/main` WMI ile yeniden başlatıldı (log `tm-backups/backend-75ce1de.log`); `/health` ok. Frontend `npm run dev` (çalışıyordu) dosyaları sıcak yükledi.
- Smoke (`tm-backups/smoke-75ce1de.log`): 26/26. Not: kayıt ucu IP başına saatte 5 ile sınırlı olduğundan smoke betiği artık kayıtlı iki test hesabıyla giriş yapıyor (ilk deneme 429 aldı; uygulama hatası değil).
- Arayüz (Playwright betiği `tm-backups/ui-shots.mjs`, yerel test hesabı): `/orders`, `/orders/[id]`, `/orders/new` masaüstü 1280 ve mobil 390; konsol hatası yok; ekran görüntüleri `tm-backups/ui-shots/`.
- Pazaryerine istek gönderilmedi.
- Geri alma: `git checkout 9062bb6`, backend build + yeniden başlatma.

## 3h. Dev deploy kaydı (2026-11-14, `main` @ `9062bb6`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `8ec267e` → `9062bb6`: #47 ORD-02 (yalnızca backend kodu). **Migration yok** (`git diff 8ec267e 9062bb6 -- database backend/prisma` boş), yedek gerekmedi.

- Merge öncesi PR CI ✓.
- Backend `prisma generate` + build, `node dist/main` WMI ile ayrık yeniden başlatıldı (log `tm-backups/backend-9062bb6.log`); `/health` ok. Frontend değişmedi.
- Smoke (`tm-backups/smoke-9062bb6.log`): 26/26 — önceki 21 + ORD-02: elle sipariş 201 (2 × 50.05 + 9.90 = 110.00), durum değişimi 200 ve geçmiş 2 satır, geçersiz geçiş 409 `ORDER_TRANSITION_INVALID`, başka tenant 404, durum filtresiyle liste.
- Pazaryerine istek gönderilmedi.
- Geri alma: `git checkout 458ee82`, backend build + yeniden başlatma.

## 3g. Dev deploy kaydı (2026-11-14, `main` @ `458ee82`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-14 peşin onay). `0fb0c58` → `458ee82`: #45 OPS-08 (yalnızca betik), #44 INV-01 (migration `20261114150000_inventory_schema`).

- Merge öncesi her iki PR CI ✓; INV-01 bağımsız CRITICAL inceleme 2. tur APPROVE.
- Yedek ve prova ilk kez yeni betikle: `bash database/scripts/backup-and-rehearse.sh tm-backups/deploy-458ee82` → **14/14**: yedek okunur, geri yükleme 36 tablo eşit; bekleyen yalnızca INV-01; uygulandı; `verify.sql` 5/5 (tablolar, append-only, stock_levels salt okunur, 5 tetikleyici, boş tablolar); eski 35 tablo satır sayıları değişmedi; ikinci deploy no-op; `down.sql` şemayı birebir geri getirdi; `rehearsal-seed.sql` ile dolu veride `down.sql` durdu ve hiçbir şey değişmedi. Yedek: `tm-backups/deploy-458ee82/ticaret_merkezi-20261114-151732.dump`.
- Dev DB: `prisma migrate deploy` 1 migration uyguladı, `migrate status` güncel.
- Backend `prisma generate` + build, `node dist/main` WMI ile ayrık yeniden başlatıldı (log `tm-backups/backend-458ee82.log`); `/health` ok. Frontend değişmedi.
- Smoke (`tm-backups/smoke-458ee82.log`): 21/21.
- Pazaryerine istek gönderilmedi.
- Geri alma: dump restore + `git checkout 93c03b1`, backend build + yeniden başlatma.

## 3f. Dev deploy kaydı (2026-11-14, `main` @ `93c03b1`)

Yalnızca dev ortamında, kullanıcı onayıyla (kullanıcı 2026-11-14 tüm deploy ve migration adımlarını peşin onayladı). `65fcf85` → `93c03b1`: #41 (doküman), #42 ORD-01 (migration `20261114120000_orders_schema`).

- Merge öncesi PR CI ✓; bağımsız CRITICAL inceleme 2. tur APPROVE.
- Yedek `tm-backups/ticaret_merkezi-20261114-145818.dump`.
- İzole prova (`tm_ord01_rehearsal`, sonra silindi): geri yükleme tam satır sayımı dev ile eşit (33 tablo); yalnızca ORD-01 bekliyordu ve uygulandı; ikinci deploy no-op; eski tabloların satırları değişmedi; `tm_app` orders DELETE yok, history UPDATE yok, INSERT var; `down.sql` ok (tablolar ve `product_variants_tenant_id_company_id_id_key` kaldırıldı), yeniden uygulama ok.
- Dev DB: hedef doğrulandı (`ticaret_merkezi`), `prisma migrate deploy` 1 migration uyguladı, `migrate status` güncel.
- Backend `prisma generate` + build, `node dist/main` WMI ile ayrık yeniden başlatıldı (log `tm-backups/backend-93c03b1.log`); `/health` ok. Frontend değişmedi, yeniden başlatılmadı.
- Smoke (`tm-backups/smoke-93c03b1.log`): 21/21.
- Pazaryerine istek gönderilmedi.
- Geri alma: dump restore + `git checkout 65fcf85`, backend build + yeniden başlatma.

## 3e. Dev deploy kaydı (2026-11-14, `main` @ `65fcf85`)

Yalnızca dev ortamında, kullanıcı onayıyla. `70bae17` → `65fcf85`: #40 INT-03 (backend bağlantı testi ucu + frontend entegrasyon ekranı). **Migration yok** (`git diff 70bae17 65fcf85 -- backend/prisma database` boş), bu yüzden yedek gerekmedi.

- Merge öncesi PR CI ✓ (backend, frontend).
- Docker Desktop kapalıydı, başlatıldı (`tm-postgres`, `tm-redis`, `tm-mailpit`).
- Backend `prisma generate` + build, `node dist/main` WMI ile ayrık başlatıldı (log `tm-backups/backend-65fcf85.log`); `/health` ok (database up, queue up).
- Frontend `npm run dev` ayrık başlatıldı (log `tm-backups/frontend-65fcf85.log`); `/login` 200. :3000 bu kez boştu.
- Smoke (`tm-backups/smoke-65fcf85.log`, betik artık kalıcı: `tm-backups/smoke.mjs`): 21/21 — health, kayıt ×2, me, üyelik, firma ×2, kategori, ürün, `409 SKU_TAKEN`, başka tenant ürün 404; INT-03: kanal tanımları (sır/desen yok), hesap oluşturma 201 ve yanıt maskeli, bağlantı testi `SYNC_LIVE_CALLS_DISABLED`, başka tenant 404, token yok 401, sync-jobs listesi 200 ve başka tenant 404.
- Pazaryerine istek gönderilmedi; `SYNC_LIVE_CALLS` kapalı.
- Geri alma: `git checkout 70bae17`, backend build + yeniden başlatma, frontend yeniden başlatma (DB değişmedi).

## 3d. Dev deploy kaydı (2026-11-13, `main` @ `70bae17`)

Yalnızca dev ortamında, kullanıcı onayıyla. `736cb40` → `70bae17`: #37 (doküman), #38 INT-02 (backend + migration; frontend ve bağımlılıklar değişmedi).

- Merge öncesi: #38 head `d3416cb` CI ✓; bağımsız CRITICAL inceleme 2. tur APPROVE.
- Yedek `tm-backups/ticaret_merkezi-20261113-210949.dump` (31 tablo verisi).
- İzole prova (`tm_int02_rehearsal`, sonra silindi): yedekten geri yükleme satır sayıları dev ile eşit; yalnızca `20261113120000_sync_engine` bekliyordu ve uygulandı; ikinci deploy no-op; eski tablo satırları değişmedi; `tm_app` DELETE yok; `down.sql` ok, yeniden uygulama ok.
- Dev DB: hedef doğrulandı (`ticaret_merkezi`), `prisma migrate deploy` 1 migration uyguladı, `migrate status` güncel.
- Backend `prisma generate` + build, `node dist/main` WMI ile başlatıldı (önceki backend süreci zaten kapalıydı); `/health` ok (database up, queue up); sync-jobs uçları yüklendi.
- Frontend yeniden başlatılmadı: değişiklik yok ve :3000 başka bir projenin süreci tarafından kullanılıyor (dokunulmadı).
- Smoke (`smoke-70bae17.log`): 22/22 — kayıt, me, üyelik, firma, kategori, ürün, `409 SKU_TAKEN`, başka tenant 404, kanal hesabı (maskeli), sync-jobs listesi/filtre, geçersiz durum 422, yabancı imleç 422, bilinmeyen retry 404, başka tenant/hesap 404, token yok 401. USR-19 tekrar: sıfırlama 204, doğrulama 204, eski şifre 401, yeni 200 (betik Mailpit aramasında eski maili seçtiği için elle doğrulandı).
- Pazaryerine istek gönderilmedi; `SYNC_LIVE_CALLS` kapalı.
- Geri alma: dump restore + `git checkout 736cb40`, backend build + yeniden başlatma.

## 3c. Dev deploy kaydı (2026-11-12/13, `main` @ `736cb40`)

Yalnızca dev ortamında, kullanıcı onayıyla (2026-11-13). `8ee40bb` → `736cb40`: #35 (doküman), #36 USR-19 (backend + migration `20261112210000_user_tokens` + `next.config` başlıkları).

- 2026-11-12: yedek `tm-backups/ticaret_merkezi-20261112-210146.dump`, migration uygulandı, backend build (`dist` 21:06). Smoke yarıda kaldı (`smoke-736cb40.log`, `invitation_create` sonrası); backend 22:36'da kapandı.
- 2026-11-13: `migrate status` güncel. Backend `node dist/main` WMI ile ayrık yeniden başlatıldı, `/health` ok (database up, queue up); frontend `npm run dev` yeniden başlatıldı.
- USR-19 smoke (`smoke-usr19-736cb40.log`): kayıt 201; doğrulama isteği 202 → Mailpit → `email/verify` 204, aynı token tekrar 400; bilinmeyen adresle `password/forgot` 202 (aynı yanıt); `password/reset` 204; sonra eski şifre 401, yeni şifre 200. `/reset-password/*`, `/verify-email/*` → `Referrer-Policy: no-referrer` (sayfa henüz yok, 307).
- Genel 44'lük smoke bu turda yeniden koşulmadı (betik bulunamadı).
- Geri alma: dump restore + `git checkout 8ee40bb`, backend build + yeniden başlatma, frontend yeniden başlatma.

## 3. Dev deploy kaydı (2026-11-12, `main` @ `8ee40bb`)

Yalnızca dev ortamında, kullanıcı onayıyla. `7b3c0b9` → `8ee40bb`: #33 (doküman), #34 CAT-06 (backend + migration).

- Yedek `tm-backups/ticaret_merkezi-20261112-184613.dump`; izole prova (`tm_cat06_rehearsal`, silindi) 10/10.
- `prisma migrate deploy`: `20261112190000_channel_mapping` uygulandı. Backend build, `node dist/main` WMI ile ayrık başlatıldı; health ok.
- Smoke (run `mwds9z5g`): 43/44 (bilinen bayat token FAIL). CAT-06: ağaç içe aktarma 200, eşleme 200, hazırlık önce `VALUE_MISSING`, değer sonrası `ready=true`.
- Geri alma: dump restore + `git checkout 7b3c0b9`, backend build + yeniden başlatma.

## 3b. Önceki dev deploy kaydı (2026-11-12, `main` @ `7b3c0b9`)

Yalnızca dev ortamında, kullanıcı onayıyla. `5ac1401` → `7b3c0b9`: #31 (doküman), #32 INT-01 (backend + migration; frontend değişmedi).

- Yedek: `tm-backups/ticaret_merkezi-20261112-180524.dump`. İzole prova (`tm_int01_rehearsal`, silindi): 10/10 — yalnızca 1 migration bekliyordu, eski satırlar değişmedi, ikinci deploy no-op, `down.sql` ok.
- `.env`: `CHANNEL_KEKS` / `CHANNEL_KEK_ACTIVE` eklendi (değer yazdırılmadı; eski `.env` yedeği `tm-backups/env-before-kek-*.bak`).
- Dev DB: hedef doğrulandı (`ticaret_merkezi`), `prisma migrate deploy` 1 migration uyguladı. Backend `npm ci` + `prisma generate` + build; `node dist/main` WMI ile ayrık başlatıldı (ilk denemede Redis zaman aşımı sonrası süreç kapandı). `GET /api/v1/health` → ok.
- Smoke (run `mwdoucow`): 43/44 (bilinen bayat token FAIL). INT-01: hesap oluşturma 201, yanıt maskeli (`••••`), başka tenant 404, silme 204.
- Geri alma: dump restore + `git checkout 5ac1401`, backend build + yeniden başlatma.

## 3a. Önceki dev deploy kaydı (2026-11-12, `main` @ `5ac1401`)

Yalnızca dev ortamında, kullanıcı onayıyla. `0437c16` → `5ac1401`: #25 USR-T13a, #26 USR-T15a, #28 USR-T16, #27 CAT-03, #29 CAT-05, #30 CAT-04, #24 doküman.

- Yedek: `tm-backups/ticaret_merkezi-20261112-115602.dump`.
- İzole prova (`tm_cat0305_rehearsal`, sonra silindi): 11/11 ok — yalnızca 2 migration bekliyordu, eski tablo satırları değişmedi, ikinci deploy no-op, iki `down.sql` ters sırayla ok.
- Dev DB: hedef doğrulandı (`ticaret_merkezi`, `tm_migrator`, 5432); `prisma migrate deploy` 2 migration uyguladı, `migrate status` güncel.
- Backend `npm ci` + build, `node dist/main`; frontend `npm ci`, `npm run dev`. `GET /api/v1/health` → ok, database up, queue up.
- Smoke (run `mwdctwo3`): 43/44. Tek FAIL `other_tenant_users_403_or_404` 401 (bilinen bayat token script hatası). Taze tenant ile yeniden kontrol: deactivate 404 `NOT_FOUND`, listede sızıntı yok.
- Geri alma: dump restore + `git checkout 0437c16`, backend build + yeniden başlatma, frontend yeniden başlatma.

## 3b. Önceki dev deploy kaydı (2026-10-30, `main` @ `0437c16`)

Yalnızca dev ortamında, kullanıcı onayıyla. `8fc7ae3` → `0437c16`: #22 (frontend BFF route'ları, `next.config` içinde `/invite/*` için `Referrer-Policy: no-referrer`) ve #23 (yalnızca testler). `git diff 8fc7ae3 0437c16 -- database backend/prisma` ve lock dosyaları boş, yani **migration yok**.

- Deploy öncesi `main` CI (`0437c16`) ✓: fe 124/124, unit 283/283, e2e 331/332 (1 skip).
- Backend `npm run build` ok, `node dist/main` yeniden başlatıldı; frontend `npm run dev` yeniden başlatıldı.
- `GET /api/v1/health` 200; `/invite/x` yanıtında `Referrer-Policy: no-referrer` var.
- Smoke (run `mvv8euz4`): 43/44. Tek FAIL `other_tenant_users_403_or_404` 401: script bayat B token'ı kullanıyor (önceki deploy'daki bilinen script hatası). Taze B oturumuyla yeniden kontrol: A üyesine deactivate 404, access PUT 404, listede sızıntı yok.
- Geri alma: `git checkout 8fc7ae3`, backend build + yeniden başlatma, frontend yeniden başlatma. DB değişmediği için dump gerekmez.

### Önceki deploy (`8fc7ae3`)

Yalnızca dev ortamında. Bu deploy için kullanıcı onayı kayıtlı değil: sohbette ya da dokümanda kanıtı yok, bu yüzden "kullanıcı onayıyla" yazılmadı. `f010233` → `8fc7ae3`: yalnızca backend (`users` modülü) ve dokümanlar değişti. `git diff f010233 8fc7ae3 -- frontend database backend/prisma` boş, yani **migration yok**.

Doğrulanabilir kanıt (2026-10-30, sonradan kontrol edildi):

1. Dev klasörü: `git reflog` → `8fc7ae3 HEAD@{2026-10-30 15:09:34 +0300}: merge origin/main: Fast-forward`; `HEAD` = `8fc7ae3`. Backend ağacı PR #19 head'i `6225ba4` ile aynı.
2. Build: `backend/dist/main.js` 15:10:05'te üretildi; `dist/users` mevcut.
3. Süreç: PID 2404 `node dist/main`, başlama 15:10:37, `:4000` dinliyor. Log `tm-backups/backend-8fc7ae3.log` (`.err` boş). Logda `/api/v1/users` (`GET`), `/users/:userId/access` (`PUT`), `/users/:userId/deactivate` ve `/activate` (`POST`) eşlendi; `Nest application successfully started`.
4. `GET /api/v1/health` → `status: ok`, `database: up`, `queue: up`.
5. Frontend (`:3000`, PID 2608, 12:25'te başlatıldı) yeniden başlatılmadı; `frontend/` değişmedi.

GitHub'daki merge commit saati (15:11:15) yerel fast-forward saatinden (15:09:34) sonra görünüyor. SHA aynı olduğundan bu fark saat sapması olarak değerlendirildi.

**Doğrulanamayan:** smoke testi. Oturum içinde 44 kontrol çalıştırıldığı bildirildi (önceki 30 + USR-T11a: üye listesi, görüntüleyici `403`, `TOKEN_STALE`, `SESSION_REVOKED`, `SELF_CHANGE`, `ROLE_NOT_GRANTABLE`, başka tenant `404`). Oturum notuna göre ilk tur 43/44 geçti; başarısız kontrolün eskimiş test token'ından kaynaklandığı bildirildi; taze oturumla yeniden denendi (`404`). Çıktı kaydedilmedi; sonuç doğrulanamadı.

**Geri dönüş:** kod için `f010233` ile backend'i yeniden başlatmak yeterli (şema aynı).

### Önceki deploy (2026-10-30, `main` @ `f010233`)

Kullanıcı onayıyla, yalnızca dev ortamında (`localhost:5432/ticaret_merkezi`, `tm-postgres`).

1. Yedek: `backup-and-rehearse.sh` — yedek okunabilir, geri yükleme satır sayıları eşit (16 tablo). Betiğin Aşama 1'e özgü kontrolleri (başlangıç `companies` bekler) dev artık Aşama 1'de olduğu için başarısız (16/36); CAT-01'i doğrulamaz.
2. CAT-01 izole provası (aynı yedekten `tm_` kopya, sonra silindi): 16/16 — yalnızca CAT-01 bekliyor, uygulama 281 ms, diğer 15 tablonun satırları değişmedi, `tm_app` = `SELECT, INSERT, UPDATE`, rol izinleri doğru, ikinci deploy boş, boş katalogda `down.sql` başarılı.
3. Hedef doğrulandı (`current_database` = `ticaret_merkezi`, `tm_migrator`), `migrate deploy` → CAT-01 uygulandı; `setup-roles.sql` yeniden çalıştırıldı.
4. `.env`'e Mailpit ayarları eklendi (`MAIL_TRANSPORT=smtp`, `127.0.0.1:1025`, `INVITATION_TTL_HOURS`, `QUEUE_*`).
5. Backend ve frontend `f010233` ile başlatıldı; `/health` → `database: up`, `queue: up`.
6. Smoke 30/30: kayıt, `auth/me`, `auth/memberships`, firma, kategori, marka, ürün/varyant, `409 SKU_TAKEN`, davet → Mailpit → lookup → kabul, görüntüleyici `403`, iptal edilmiş davet reddi, başka tenant `404`, mevcut hesapla davet kabulü, mağaza değiştirme, pasif firma `409 COMPANY_INACTIVE`, yeniden aktifleştirme.
   - Dev'de denenmedi (e2e'de kapsanıyor): INF-18 Redis hata enjeksiyonu; pasife alınan üyenin `SESSION_REVOKED` alması (personel pasife alma endpoint'i USR-T11a ile gelir).

**Geri dönüş:** kod için önceki sürümü yeniden başlatmak yeterli (eski kod yeni tabloları kullanmaz). Smoke testi katalogda satır oluşturduğundan `down.sql` artık kendini durdurur; şemayı geri almak için 1. adımdaki yedekten geri yükleme gerekir (yedekten sonraki dev verisi kaybolur).

## 4. Sıradaki görevler (2026-12-09)

> **2026-12-17, kullanıcı kararı:** ÇiçekSepeti (INT-CS-01…03), Temu (INT-TEMU-01…03) ve Pazarama (INT-PZR-01…03) Sürüm C'den şimdilik çıkarıldı ve en sona bırakıldı (toplam 41 iş günü). Görevler silinmedi. Sürüm C'de yeni pazaryeri kalmadı. Temu için TR satıcı API erişimi hâlâ doğrulanmadı.

> **2026-12-16, kullanıcı kararı:** Hepsiburada (INT-HB-02, INT-HB-03, INT-HB-01 canlı doğrulaması) ve Amazon TR (INT-AMZ-01…03) plandan şimdilik çıkarıldı ve en sona bırakıldı. Görevler silinmedi. 2027-01-20 açılışı yalnız Trendyol ile. Aşağıdaki kilometre taşlarında Hepsiburada ve Amazon geçen maddeler bu karara tabidir.
>
> **2026-12-16, kullanıcı kararı:** n11 (INT-N11-01…03) de ertelendi; şimdilik yalnız Trendyol ile devam edilir. Görevler silinmedi. Aşağıdaki kilometre taşlarında n11 geçen maddeler bu karara tabidir.

**2026-12-15 / AIE-02 ilk dilim:** [PR #274](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/274), salt-okunur günlük mağaza paneli hazır. Seçili firmanın mevcut stok/maliyet eksikliği ve son 20 içe aktarma kaydı okunur; gerekçe ve kaynak bağlantısı sunulur. Dış LLM veya yazma yok. AIE-02'nin tam sohbet görevi IN-PROGRESS kalır; toplam tamamlanma sayısına yeni görev eklenmez. Merge/deploy yapılmadı.

Tamamlananlar (FKC-04, PRF-01, PRF-02, INT-TY-03a/b, SHP-02, IMP-02, RPT-02, CRM-01, SHP-01, INF-12, IMG-01, FKC-02/03/05/06, EFT-02, OPS-05 kodu) sıradan çıkarıldı; durumları `TASK_REGISTER.md`'de.

| # | ID | Başlık | Bağımlılık / dış onay |
|---|---|---|---|
| 3 | EFT-01 | Tamamlandı (2026-12-16): canlı giriş denemesi başarılı; stage ve e-Arşiv iptal ucu denenmedi | — |
| 5 | FaturaKes prod | Prod Caddy bloğu, DNS, TLS, `FATURAKES_ORIGIN` ayarı | Kullanıcı kararı; prod deploy ayrı onay. Caddy Host başlığını değiştirmeden iletmeli |
| 6 | INT-TY-03c | Kanala durum gönderme, `createCommonLabel`: canlı Trendyol yazması | Her adım kullanıcı onayıyla; BLK-01 stage/IP erişimi |
| 7 | INT-TY-01b-2 | Yeni ürün oluşturma (kod dev'de; ilk canlı deneme tek ürünle, kullanıcı onayıyla) | Prod alan adı + `PUBLIC_IMAGE_BASE_URL` / `LISTING_IMAGE_SECRET` |
| 8 | OPS-03 / 4b | Prod altyapı: WAL/PITR, uzak şifreli kopya, zamanlayıcı; Natro teklifi, sunucu, DNS, kurumsal posta + SenderTR (`PROD_KURULUM_PLANI.md` §15) | Satın alma, DNS, gönderim, altyapı kararı kullanıcıda |
| 9 | OPS-05 | Boş alanlar dolduruldu, başvuru adresi `info@pazarvision.com.tr` (2026-12-15). Hukuki onay 2026-12-18 verildi, `PRIVACY_NOTICE_DRAFT=false`. Kalan: posta kutusu ve sunucunun Türkiye barındırması teyidi (metin bunu iddia ediyor) | Hukuki inceleme, prod kurulumu |
| 10 | USR-18 | `_mig_snapshot_*` temizliği: **yapıldı 2026-12-18** (5 tablo dev DB'den silindi, kullanıcı onayıyla). Silinmeden önce `tm-backups/usr18-snapshots-20261218/snapshots.dump` alındı (`password_md5` içerir; KVKK gereği elle silinmeli). `down.sql` artık çalışmaz | Dump dosyasının silinmesi |
| 11 | Temizlik | Dev DB'deki `fkc06-*@smoke.local` test tenant'ları | Silme için ayrı kullanıcı onayı |

**Dış iş (kullanıcı, hemen):** Trendyol satıcı hesabı, API anahtarı ve stage erişimi / IP whitelist başvurusu — MVP'nin ana dış kapısı, en geç ≈ 2026-12-14 (INT-TY-01 başlangıcı).

## 4a. Dış blokajlar

| ID | Blokaj | Durum (2026-10-29) | Etkilenen görevler | Kim |
|---|---|---|---|---|
| 2026-12-08 | #166 merge `e042fa5`. #163 hedef dalı `docs/faturakes-cloud-plan` olduğu için `604baec` main'e gitmedi (merge öncesi hedef dal kontrol edilmedi); aynı head `2aec25d` ile #167 açılıp kullanıcı onayıyla main'e merge `9e97775`. FKC-01 → DONE-NOT-DEPLOYED; kapanış dev doğrulamasına bağlı. FKC-05 kuralları kullanıcı kararıyla `FATURAKES_CLOUD.md` §7 | #166, #163, #167 | #167 CI `2aec25d` 14/14: unit 930/930, e2e 565 + 7 atlandı, frontend 264/264, integration 17/17, Playwright 23/23, imaj 3/3, compose | yok; dev `daf5ef9` çalışmıyor, migration uygulanmadı |
| BLK-01 | Trendyol satıcı hesabı, API key/secret, satıcı ID; stage ortamı ve IP whitelist | `apigw.trendyol.com` 401 (erişilebilir, kimlik yok) · `stageapigw.trendyol.com` 403 (IP whitelist yok) · projede Trendyol kimlik bilgisi yok. Sırlar sohbette paylaşılmaz; `.env`'e kullanıcı yazar | INT-TY-01…03, SHP-02, kabul senaryosu | Kullanıcı |

**BLK-01 durumu (2026-11-13) — AÇIK, kısmen ilerledi:**

| Alt madde | Durum | Kanıt |
|---|---|---|
| Satıcı hesabı ve API kimlik bilgileri | Edinildi (muhtemelen çözüldü) | Kullanıcı onayıyla tek seferlik salt-okuma testi: canlı `apigw` ürün listesi 200, sipariş listesi 200. Hiçbir şey değiştirilmedi. Anahtarlar hiçbir dosyaya yazılmadı; kullanıcı test sonrası yenileyecek. Kalıcı giriş, kanal hesabı ekranı hazır olunca kullanıcı tarafından yapılacak |
| Stage ortamı ve IP whitelist | Doğrulanmadı | Stage denenmedi; 2026-10-29'da 403 (IP whitelist yok) |
| Resmî istek limiti | Doğrulanmadı | Canlı yanıtlarda rate-limit başlığı yoktu. `SYNC_RATE_TRENDYOL` varsayılanı (10:5) doğrulanmış limit değil; `SYNC_LIVE_CALLS` kapalı |

**BLK-01 resmî doküman okuması (2026-11-22, AÇIK):** stage IP yetkisi 0850 258 58 00 üzerinden satıcı bildirimiyle istenir; stage hesabı ve anahtarları canlıdan farklıdır (`stagepartner.trendyol.com`). IP listesi: yalnız IPv4, en çok 7. Dokümandaki statik IP cümlesi belirsiz, çağrı merkezine sorulmalı. İstek sınırı: uç başına 10 sn'de 50; grup sınırları Türkçe ve İngilizce sayfada çelişkili, hesap kademesine göre teyit gerekir.

BLK-01, stage/IP erişimi ve resmî limit doğrulanmadan kapatılmaz.

## 5. Riskler

Ciddiyet: **Kritik** (veri kaybı, tenant sızıntısı, ödeme) · **Yüksek** (güvenlik açığı veya geniş kesinti) · **Orta** (sınırlı etki) · **Düşük**.

### 5.1 Risk listesi

| ID | Ciddiyet | Risk | Bugünkü durum | Çözüm görevi |
|---|---|---|---|---|
| R-01 | Kritik | Aşama 2 migration'ı `users.is_active`'i kaldırırsa pasif kullanıcı kontrolü kaybolur; `User.tenantId` okuyan eski kod çalışırken uygulanırsa Prisma sorguları kırılır | KAPANDI 2026-12-06 (dev `5e7de12`): migration yalnızca `users.tenant_id`'yi siler, `is_active` korunur (`pending-migrations.spec.ts`); sıra: önce kod deploy, sonra migration; dev DB'ye kod deploy'undan sonra uygulandı | USR-18 (önce kod, sonra migration, onay) |
| R-02 | Kritik | Prod öncesi otomatik yedek, PITR ve geri yükleme tatbikatı yok; şu an yalnızca elle çalışan betik var | Kısmen: dev yedeği ve geri yükleme doğrulandı, temiz kümede DB + nesne geri yükleme tatbikatı (#90, dev verisi), PITR provası sentetik veriyle (#85); zamanlayıcı ve prod altyapısı yok | OPS-03 |
| R-03 | Yüksek | Firma rolü yetki sınırları henüz uygulanmıyor: `user_company_roles` var ama companies modülü firma bazlı izin kontrol etmiyor; davet/kullanıcı yönetimi gelince yetki yükseltme yüzeyi açılır | USR-T7/T8 `main`'de (firma rolü kontrolü var); davet/kullanıcı yönetimi gelince yüzey açılır | USR-T14 |
| R-04 | Yüksek | (Kapandı: PR #10 merge `113b522`; dev'e deploy edildi `f010233`, 2026-10-30) Mağaza değiştirme sırasında Redis çökerse refresh zinciri yeniden kullanım (token hırsızlığı) olarak algılanabilir → sahte audit kaydı ve kullanıcının tüm cihazlardan çıkışı | Açık | INF-18 |
| R-05 | Yüksek | Redis tek nokta: rate limiting ve BFF oturumu fail-closed; Redis kesintisinde kimse giriş yapamaz | Dev'de tek Redis | INF-14 |
| R-06 | Yüksek | Tenant izolasyonu yeni modüllerde ihlal edilebilir (her yeni tablo/sorgu, kuyruk job'ları, ai-engine istekleri) | Prisma eklentisi + izin listesi testi var; job'lar için yok | INF-09, her modülde S testleri, USR-T14 |
| R-07 | Yüksek | Prod ağ/TLS/proxy yapılandırması yanlışsa IP rate limit herkesi birlikte engeller veya backend internete açılır | Azaldı (INF-11, PR #159): yalnızca Caddy port açar, `TRUST_PROXY`/`BFF_TRUST_PROXY=uniquelocal`, deploy giriş zinciri kontrolü; staging'de doğrulandı. Prod yok | INF-17 |
| R-08 | Orta | BFF `forceRefresh` `stillNeeded` yarışı: eşzamanlı isteklerde oturum kapanabilir (kabul edilmiş, düzeltilmedi; MVP'den B'ye ertelendi, pilotta kabul edilmiş risk) | Açık | INF-19 |
| R-09 | Orta | Kayıtta `409` yanıtı e-postanın kayıtlı olduğunu sızdırır (kullanıcı numaralandırma) | Kapanıyor (INF-20 PR; merge sonrası kapanır) | INF-20 |
| R-10 | Orta | CSP `script-src 'unsafe-inline'` | Açık | INF-16 |
| R-11 | Orta | CI var (PR #11); zorunlu kontrol (branch protection) henüz açık değil — depo ayarı, kullanıcı | Kısmen | INF-10 + depo ayarı |
| R-12 | Orta | (Kapandı: 2026-10-30 dev `f010233`'e geçti) Dev ortamı `main`'in gerisinde | Kapandı | — |
| R-13 | Orta | CAPTCHA ve sızmış şifre kontrolü yok | Açık | INF-15 |
| R-14 | Düşük | `origin/HEAD` `feature/backend-setup`'a işaret ediyor, PR'lar `main`'e gidiyor; yerel `main` dalı `origin/main`'in gerisinde — yanlış hedef dal riski | Açık | Depo ayarı: varsayılan dalı `main` yap (kullanıcı) |
| R-15 | Kritik (gelecek) | Pazaryeri / entegratör / ödeme kimlik bilgilerinin sızması | Entegratör bilgileri zarf şifreli, yanıtta maskeli (#164); ödeme henüz yok | INT-01, EFT-01, SUB-02 |
| R-16 | Kritik (gelecek) | Ödeme: çift tahsilat, kart verisinin sisteme girmesi | Henüz kod yok | SUB-02, SUB-03 |
| R-17 | Yüksek (gelecek) | KVKK: pazaryeri müşteri kişisel verileri (ad, adres, telefon) | Henüz kod yok | CRM-01, INT-AMZ-03, OPS-05 |
| R-18 | Yüksek (gelecek) | URL içe aktarmada SSRF | Henüz kod yok | IMP-03 |
| R-19 | Yüksek (gelecek) | ai-engine: prompt injection, tenant arası veri sızıntısı, kontrolsüz maliyet | `ai-engine` çekirdeği, kota ve sızıntı testleri #218'de; `openai-compatible` prod'da açılmadan KVKK yurt dışı aktarım koşulu (`SECURITY.md`) karşılanmalı | AIE-01, AIE-02 |
| R-20 | Orta (takvim) | Dış API/sandbox erişimi ve entegratör sözleşmelerinin gecikmesi | Bekleniyor | Kullanıcı (bkz. `RELEASE_PLAN.md`) |
| R-21 | Orta (takvim) | Tek insan onaylayıcı darboğazı (merge, migration, deploy kapıları) | Yapısal | Toplu onay pencereleri |
| R-23 | Yüksek (takvim) | 2026-10-29 kontrolü: `apigw.trendyol.com` 401 (erişilebilir, kimlik yok), `stageapigw.trendyol.com` 403 (IP whitelist yok); projede Trendyol kimlik bilgisi yok. Trendyol API / stage erişimi gelmezse INT-TY-01…03 ve SHP-02 `BLOCKED`, MVP hedefi kayar. Stage taban URL'i ve başvuru süreci doğrulanmadı; IP whitelist yalnızca IPv4, en fazla 7 IP, süreli | Bekleniyor | Kullanıcı başvurusu (M1'den önce) |
| R-22 | Orta | Prod öncesi performans/yük testi ve izleme/alarm yok | Açık | OPS-01, OPS-02, OPS-06 |
| R-24 | Orta | Playwright yalnızca `next dev` ile koşuyordu; prod benzeri tarayıcı testi yoktu | Kapandı (#89, `4aca721`): CI `integration` işi production frontend build üzerinde yerel TLS ile 23/23; HTTPS koruması değişmedi, test öncesi 308/426/HSTS doğrulanır. Kapsam dışı: backend production modu, gerçek sertifika zinciri, TLS SMTP | — |
| R-26 | Düşük (test) | Katalog yazımları SERIALIZABLE; tam e2e paralel koşarken nadiren bir ürün oluşturma 409 `CONCURRENT_UPDATE` alıyor ve aynı dosyadaki sonraki adımlar zincirleme düşüyor (2026-11-14'te 2 kez görüldü, tekrar koşuda temiz). Üretim davranışı doğru (istemci yeniden dener) | Kapandı (PR #60): `catalogWrite` serileştirme hatasında işlemi en çok 3 kez yeniden dener; iki ardışık tam e2e koşusu temiz | Test yardımcısında 409 için tek yeniden deneme veya katalog e2e dosyalarını sıralı koşma |
| R-25 | Orta (plan) | INT-01 (A) INF-13'e (B, KMS) bağlı; A'da yalnızca yerel anahtarla şifreleme mümkün. Prod öncesi KMS gerekir | Açık | INF-13 (B) |
| R-27 | Düşük | IMG-01: depodan silinemeyen nesneler sahipsiz kalır (anahtar loglanır); süpürücü iş yok. Prod depolamanın genel adresi `STORAGE_ENDPOINT`'ten farklı olursa CSP `img-src` ayrı değişken ister. Yeni tekil indeks `product_variants` yazmalarını oluşturulurken kilitler | Açık | Prod depolama seçimi |
| R-28 | Orta | IMG-01 son inceleme (`fe11e19`, engelleyici yok), 3 MEDIUM: işleme kapısı doluysa 503 gövde okunduktan sonra döner; yüklemede idempotency yok, zaman aşımı sonrası yeniden deneme çift görsel oluşturabilir; 6 eşzamanlı işleme ≈ 850 MB (tahmin, ölçülmedi), bellek sınırı tanımlı değil. LOW: BFF gövde okumasında ayrı zaman aşımı ve eşzamanlılık sınırı yok | Açık | Prod öncesi (OPS-06 yük testi) |
| R-29 | Orta | INT-TY-03b: Trendyol `getClaims` tarih filtresi iadenin **açılış** tarihine bakar (kullanıcı teyidi 2026-11-29); geç kabul edilen iadeler kısa pencerede kaçardı | Kapatıldı (2026-11-29): iade çekme varsayılan 30, en fazla 60 gün geriye 14 günlük dilimlerle bakar | — |
| R-30 | Orta | KEK rotasyonu: eski anahtarı emekliye ayırmak için tüm tenant'ları yeniden saran komut yoktu | Kapandı (#270, merge `6d55750`): `rewrap-keys.cli.js`, adımlar `SECURITY.md` | INF-13 |
| R-31 | Orta | Backend e2e CI'da aralıklı 409: farklı spec'lerde kayıt oluştururken (ürün, içe aktarma, rapor) beklenmeyen 409 Conflict. #119 retry tükenmesini düzeltti, ama hata `ef0754c`'de sürüyor ve retry-tükenme logu yok, yani başka bir kural. Yeniden koşu yeşil; gerçek bir eşzamanlılık hatası gizleyebilir | Kapandı (2026-12-02) | Kök neden: SERIALIZABLE catalog yazmalarında seq scan → geniş predicate lock → P2034. PR #123 (merge `d6981b2`) `SET LOCAL enable_seqscan = off`; CI 3/3 yeşil. #121 kapatıldı |
| R-32 | Orta | Trendyol dokümanı V1 ürün servislerinin 2026-10-15'ten itibaren geçersiz olduğunu yazıyor. `listProducts` ve `findByBarcode` (INT-TY-01a ürün çekme, 02a/02b stok-fiyat) hâlâ V1 `GET /integration/product/sellers/{id}/products` kullanıyor; 2026-11-24 canlı okuması çalıştı, ama her an kapanabilir. Yeni kod (01b) V2 `products/approved` kullanır | Kapatıldı (2026-12-10): #135 merge `b0ebacc`, dev'de. Ürün çekme, stok/fiyat okuma, `findByBarcode` ve bağlantı testi V2 `products/approved` + `unapproved`. Canlı salt-okuma (ayrı süreç, 4 GET, DB yazma yok): hepsi 200, onaylı/onaysız alanlar eksiksiz parse, barkod araması eşleşti. Kalan: 10.000+ ürünlü hesapta `nextPageToken` (desteklenmiyor) | V2 `products/approved` (+ `unapproved`) okumaya geçiş; ayrı görev |
| R-33 | Orta | Audit değiştirilemez: hesap açılış ve davet audit satırlarındaki ad/e-posta, KVKK silme talebinden sonra da kalır | Açık (OPS-05, #148): yeni silme ve dışa aktarma satırları değer içermez; eski satırlar dokunulmaz. Aydınlatma metni ve saklama süreleri taslak | Hukuki onay alındı (2026-12-06); gerekirse audit `after` alanında kişisel veri yerine id yazımı |
| R-34 | Orta | INF-11 açık riskleri: yedek aynı sunucuda ve PITR yok; MinIO root anahtarı = uygulama anahtarı; imaj/Actions digest sabitlenmemiş; secret'lar servis bazında ayrılmamış (`docs/DEPLOY.md` §8) | Kabul edildi (bağımsız inceleme LOW/Orta) | OPS-03 kurulumu |
| R-35 | Orta | Yerel backend e2e testleri dev DB'sine (`ticaret_merkezi`) karşı koşuyor: `e_invoices` migration'ı 2026-12-07 EFT geliştirmesi sırasında onaysız dev'e uygulandı ve test tenant'ları (`ein-a-*`, `fkc01-*`, smoke) dev'de birikiyor. Gerçek fatura yok | Kapandı (2026-12-08) | e2e global setup yerelde `tm_e2e`'ye yönlendirir, `tm_e2e*`/`tm_ci*` dışı veritabanında durur; `database/scripts/prepare-e2e-db.sh`. Tam e2e 571/572 (1 atlandı) koşusunda dev tenant sayısı değişmedi (331) |
| R-36 | Düşük | FKC-05 inceleme (engelleyici değil): (1) kotanın ayrılıp ayrılmayacağına karar veren hesap `mode` değeri transaction dışında okunuyor; tam o arada test→live değişirse canlı fatura kotaya sayılmayabilir. (2) `quota_period` boş bir fatura `resolve` ile `sent` işaretlenirse `used` artmaz | Açık | Mode'u kimlik bilgisi yüklemesiyle aynı okumadan al veya uyuşmazlıkta durdur; `resolve`'da eksik dönemi o ayın kullanımı say |
| R-37 | Orta | AIU-02 arayüzü yok: öznitelik çıkarma ve onaylı uygulama yalnız API; son kullanıcı kullanamaz | Kapandı 2026-12-13: ürün sayfasında "Görselden özellik önerisi" kartı (öneri, düzenleme, onaylı uygulama) | AIU-02 |
| R-38 | Orta | #218 inceleme kalanları: `rule` sağlayıcısı beyaz/çok açık üründe gölge veya logo rengini yüksek güvenle önerebilir (onaysız yazılmaz); görsel kota kontrolünden önce okunur ve ayrı hız sınırı yok; yeni modellerde `max_tokens`/`temperature` uyumu denenmedi; mimari testi `as any` ve `select: { tenant: true }` biçimini yakalamaz | Açık (engelleyici değil) | AIU-02, AIE-01 |
| R-39 | Yüksek (aktivasyonda) | `AI_PROVIDER=openai-compatible` görsel ve ürün metnini dış sağlayıcıya gönderir; KVKK yurt dışı aktarım koşulu karşılanmadan ve canlı deneme yapılmadan prod'da açılmamalı (`SECURITY.md`) | Açık; varsayılan `rule`, etkin değil | OPS, AIE-01 |

### 5.2 Canlıya (production) çıkmadan önce mutlaka düzeltilecekler

1. R-01 — KAPANDI (2026-12-06, dev `5e7de12`). Sıradaki USR takibi: `_mig_snapshot_*` temizliği (KVKK), ayrı onayla.
2. R-02 — OPS-03: otomatik yedek + geri yükleme tatbikatı.
3. R-03 — USR-T14: yetki yükseltme paketi (USR-T7/T8 `main`'de).
4. R-04 — INF-18: Redis hatasında sahte hırsızlık/çıkış.
5. R-05 — INF-14: Redis HA ve alarm.
6. R-06 — her modülde tenant izolasyon testleri; job'larda tenant context zorunluluğu.
7. R-07 — INF-17: TLS, proxy, backend iç ağ.
8. R-08 — INF-19: `forceRefresh` yarışı.
9. R-09 — INF-20: kayıt numaralandırması.
10. R-10, R-13 — INF-16, INF-15: nonce CSP, CAPTCHA, sızmış şifre.
11. R-11 — INF-10: CI zorunlu kontrol.
12. R-15, R-16, R-17 — ilgili modüller canlıya bu korumalarla çıkar.
13. R-22 — OPS-01, OPS-02, OPS-06: izleme, alarm, yük testi.
14. `SECURITY.md` §4 kontrol listesinin tamamı; OPS-07 bağımsız güvenlik denetimi.

## 6. Durum geçmişi

| Tarih | Değişiklik | PR | Test | Deploy |
|---|---|---|---|---|
| 2026-12-20 | **V2.0 arayüz tasarım sistemi (kullanıcı görevi):** renk/yazı tipi token'ları, `MarketplaceBadge` (13 pazaryeri), 16 portallı 5 gruplu daraltılabilir menü, yeni üst bar (arama Ctrl+K, bildirim, CTA), yeni sayfalar `/packing`, `/rules`, `/ui-kit`, `/integrations`, `/system`, `/competitors`, `/finance` (örnek veri, `services/*` katmanı), Siparişler'e klavye kısayolları ve `ops-table`. Yapılmadı: Komuta Merkezi KPI/SLA radarı, Siparişler net kâr/landed cost çekmecesi/toplama listesi, Stok tükenme tahmini, AI sayfalarının yeniden düzeni; backend bağlama notları `docs/design/V2-UI-BACKEND-NOTES.md`. | #339, #340, #341 | CI yeşil; frontend vitest 414/415 (xlsx-to-csv tek başına 8/8), yeni testler 9, tsc ve eslint temiz | Dev'e alınmadı |
| 2026-12-20 | **Kullanıcı kararı: Hepsiburada, Amazon ve n11 erteleme kaldırıldı, bugün başlatıldı.** HB-02, N11-01/02, AMZ-01/02 tamam; HB-03, N11-03, AMZ-03 yalnız sipariş çekme (okuma) dilimi; kargo/iptal/iade yazmaları, Amazon Feeds ile ürün oluşturma yapılmadı. Hiçbirinde canlı pazaryeri çağrısı yapılmadı: uç ve alan adları resmi dokümandan doğrulanmadı, canlı doğrulama gerekli. n11 ve Amazon portal fiyatı yer tutucu (kullanıcı kararı bekliyor). Kodu Claude yazdı (agy dosya değiştirmeden SUCCESS döndü). | #329–#336 | Her PR'da CI yeşil; yerel backend vitest ilgili paketler (HB 54, n11 23, Amazon 57); Amazon için bağımsız CRITICAL inceleme: blocker/high yok, 2 orta bulgu kapatıldı | Dev'de (`723812a`) |
| 2026-12-20 | Ürünler toplu fiyat penceresine 3. kip: hedef kâra göre yaz (alış maliyeti + hedef %, maliyeti olmayan varyant atlanır). Görev ID'si yok; yalnız frontend, migration yok. Kodu Claude yazdı (agy SUCCESS dedi ama dosya değiştirmedi). | #326 (`60f331f`) | CI yeşil (backend, frontend, integration, imaj build, compose); yerel frontend vitest 406/406, typecheck ve eslint temiz | Dev'de (`60f331f`, dev sunucuları kodu canlı alır) |
| 2026-12-20 | Siparişler listesi ve detay yeniden tasarımı (tarih filtresi, etiket/fatura rozetleri, kart düzeni); Ürünler sayfası eski Ürün Portalı düzenine uyarlandı (KPI kartları, kategori çipleri, kolon düğmeleri, sayfalama, maliyet/desi/net kâr kolonları, zarar/hedef marj filtreleri) ve toplu işlemler (fiyat, kategori, desi, silme). Görev ID'si yok; migration yok. | #323 (`c578e22`), #324 (`d30ef90`) | CI 7/7 yeşil (backend, frontend, integration, 3 imaj build, compose); CAT-04 mobil Playwright yerelde 1/1 | Dev'de (`d30ef90`, frontend dev sunucusu kodu canlı alır; backend yeniden başlatıldı) |
| 2026-12-18 | SHP-04 kargo etiketi (100x150 mm, Code 128, `GET /orders/:id/shipping-label`: `orders:read`+`customers:pii`, `PII_READ` audit, dakikada 60 okuma sınırı) ve Siparişler altında toplu etiket/fatura/e-fatura menüsü → DONE-MERGED. CRITICAL: bağımsız inceleme blocker/high yok; orta bulgular (hız sınırı, audit'e sipariş no) ve iptalde istek durdurma düzeltildi. Pasif firma siparişinin etiketi ID ile alınabiliyor (mevcut `get`/`cargo-label` ile aynı). | [#321](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/321) | backend unit 1351/1351, SHP-04 e2e 5/5, frontend 400/400, CI 7/7 (integration ilk turda e-Fatura menü bağlantısı çakışmasıyla düştü, test `exact` yapılıp yeşil) | Dev `257aec0` (backend build + yeniden başlatma, `/api/v1/health` 200; migration yok) |
| 2026-12-18 | Siparişler listesi: onay kutuları, toplu/tekil fatura kes (onay penceresi), fatura indir (entegratör PDF bağlantısı, yeni `GET /orders/:id/invoice-link`), kargo etiketi; pasif firma siparişleri gizli. CRITICAL: bağımsız inceleme blocker/high yok, orta bulgular düzeltildi. Ayrıca #318 sipariş çekme 1/3/7/14 gün seçici, #317 aydınlatma metni hukuki onay (`PRIVACY_NOTICE_DRAFT=false`) | [#319](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/319), #318, #317 | backend unit 1345/1345; frontend 391/391; e-invoice e2e 16/17 (1 başarısızlık `has_table_privilege`, temiz main'de de var); CI yeşil | Dev `dd29542` (2026-12-18); canlı fatura indirme ve kesme denenmedi |
| 2026-12-15 | AIE-02 salt-okunur ilk dilim: firma/oturum ayrımlı günlük öneri paneli, dış LLM ve yazma yok. Bağımsız CRITICAL inceleme: iki P2 kapatıldı, yeniden inceleme temiz. Tam sohbet görevi tamamlanmış sayılmaz. | #274 | İlgili 17/17; frontend 363/363 (yerel 20 sn sınırı); lint 0 hata, mevcut 2 uyarı; typecheck/build geçti; production TLS Playwright 1/1 (mock BFF UI testi, DB/auth kanıtı değil) | Merge/deploy yok |
| 2026-12-14 | OPS-03: gecelik yedek başarısız olursa `ALERT_EMAIL` adresine e-posta (`pazarvision-backup-alert.service`). Mailpit ile denendi; Linux/systemd üzerinde denenmedi. Bağımsız inceleme: engelleyici yok, 4 düşük bulgu kapatıldı. | #272 | monitoring unit 10/10, tsc 0, CI 7/7; merge `ba0c382` (kullanıcı onayıyla) | Dev'de (`ba0c382`); prod yok |
| 2026-12-14 | R-30: tüm mağazalar için KEK rotasyon komutu (`rewrap-keys.cli.js`); e-fatura hesaplarının yeniden sarımı eksikti, eklendi. CRITICAL; bağımsız inceleme, engelleyici yok. Merge `6d55750` (kullanıcı onayıyla). | #270 | unit 1198/1198, e2e rotasyon+kanal 12/12 | Deploy edilmedi |
| 2026-12-14 | Prod compose: frontend container'ı artık backend sırlarını almıyor. | #269 | render edilen config denetimi CI'da; CI 7/7 | Prod yok |
| 2026-12-14 | OPS-03: gece 03:00 yedek zamanlayıcısı, `backup-1`'e `age` ile şifreli ve yalnız-ekleme kopya, geri yükleme adımları. Bağımsız inceleme; 2 engelleyici bulgu kapatıldı. Linux sunucuda denenmedi. Açık: PITR, başarısız yedek uyarısı. | #268 | betikler sahte age/ssh ile denendi | Prod yok |
| 2026-12-14 | Prod secret düzeltmesi: `TOTP_ENCRYPTION_KEY` hiç üretilmiyordu; artık üretiliyor, prod onsuz açılmıyor, deploy önceden denetliyor. Bağımsız inceleme engelleyici bulgu yok. Açık: ortak secrets dosyası frontend container'ına da veriliyor (servis bazında ayrılmalı). | #267 | unit 1198/1198, http-security+ops04-auth e2e 28/28 | Prod yok |
| 2026-12-14 | OPS-04 aşama 5 dev'de (DONE-MERGED): destek erişimi (talep, sahip onayı, salt okunur görünümler, iptal). CRITICAL; bağımsız inceleme; 5 düşük bulgu ve düzeltmede çıkan 1 engelleyici yarış kapatıldı. Tarayıcıda denenmedi. | #265 | unit 1196/1196, ops04+audit e2e 55/55, frontend 346/346; CI 7/7 | Dev `5d90b06` |
| 2026-12-14 | OPS-04 aşama 4 dev'de: portallar tek tek veya topluca test ödemesiyle alınır (yalnız mock sağlayıcı; fiyatlar yer tutucu). İnceleme bulguları kapatıldı: yönetici aç/kapat ücretli dönemi korur, panelsiz pazaryeri açık sayılmaz, her portalı kapanan mağaza yine ödeyebilir, BFF yolları. Tarayıcıda denenmedi. Açık karar: CLI `changeProduct` ile kapatma satışa engel değil. | #262, #263 | unit 1196/1196, ops04+sub03 e2e 29/29, frontend 345/345; CI 7/7 | Dev `ad39ec1` |
| 2026-12-14 | OPS-04 aşama 3 dev'de: platform yöneticisi mağaza listesi, askıya alma/geri açma (yeni TOTP), toplu portal aç/kapat ve `/platform` ekranı (CRITICAL; bağımsız inceleme, 2'si engelleyici 6 + 1 bulgu kapatıldı). Tarayıcıda gerçek yöneticiyle denenmedi. | #259, #260 | unit 1195/1195, frontend 345/345, ops04+audit e2e 39/39; CI 7/7 | Dev `02a3ac8` |
| 2026-12-14 | INT-TY-01b-2 → DONE-MERGED (dev): kategori/özellik çekme, eşleştirme kartı, Trendyol'da ürün oluşturma işi ve imzalı görsel adresi (CRITICAL; bağımsız inceleme 7 + 1 bulgu kapatıldı, sonuç engel yok). Gerçek Trendyol'a istek atılmadı. | #253, #254, #257 | unit 1187/1187, frontend 341/341, 01b-2 e2e 6/6; CI 7/7 | Dev `c9ee809` |
| 2026-12-14 | INT-HB-01 → DONE-PR: Hepsiburada bağlantısı ve listeleme/katalog eşleme (Codex kodladı; bağımsız inceleme, Critical/High yok). Gerçek yanıt şeması ve limitler doğrulanmadı. | #255 | unit 1190/1190; CI backend, frontend, integration yeşil | deploy edilmedi |
| 2026-12-16 | INT-04 → DONE-PR: Trendyol sipariş webhook alıcısı. Bağımsız inceleme: 1 HIGH + 4 MEDIUM + 1 işlevsel bulgu kapatıldı; kalan yalnız LOW (webhook gelmezse yedek periyodik çekme yok). | #285 | unit 1235/1235; INT-04 e2e 3/3; frontend rota 2/2; tam e2e CI | deploy edilmedi |
| 2026-12-16 | IMP-03 → DONE-MERGED: URL'den CSV içe aktarma (SSRF korumalı). Bağımsız inceleme: 1 MEDIUM + 3 LOW kapatıldı. INT-04 de DONE-MERGED. | #285, #286 | unit 1277/1277; CI yeşil | dev `c1523b7` |
| 2026-12-16 | OPS-06 senkron yük ölçümü (5.000 paket 105 s); kritik `cross-spawn` bulgusu kapatıldı (kalanlar ana sürüm değişikliği istiyor, OPS-07); IMP-03 tarayıcı testi. INT-N11-01 Gemini görev dosyası hazır. | #287, #288, #289 | CI yeşil | dev `c85f6cd` |
| 2026-12-16 | EFT-01 → DONE-MERGED: kullanıcı onayıyla dev'de canlı e-Faturam hesabıyla "Bağlantıyı test et" başarılı (yalnız giriş, fatura kesilmedi); `EINVOICE_LIVE_CALLS` deneme sonrası kapatıldı. Açık: stage denemesi ve e-Arşiv iptal ucu doğrulanmadı (`EINVOICE_LIVE_CANCEL` kapalı kalır). | #161, #164 | kod değişmedi, test koşulmadı | dev `c85f6cd` |
| 2026-12-16 | OPS-07 kod denetimi bulguları kapatıldı (yönetici 2FA zorunluluğu, rapor zamanlaması yetkisi, 2FA kurulumunda parola, backend bağımlılıkları). Bağımsız yeniden inceleme CLEAN. OPS-07 IN-PROGRESS: prod sızma testi sunucuyu bekliyor. | #293 | CI 7/7 | dev `e5b741f` |
| 2026-12-16 | Geliştirme paketi açıkları (#295); INF-14 Redis Sentinel desteği, yerel kesinti testi 7,4 sn (#297, IN-PROGRESS: prod kurulumu ve alarm kaldı); 2FA açılınca e-posta uyarısı (#298). | #295, #297, #298 | backend unit 1279/1279, CI yeşil | dev `a1dcdd5` |
| 2026-12-17 | CMP-02 (reklam harcaması içe aktarma) ve AIE-03 (kural tabanlı fiyat otomasyonu) → DONE-MERGED; kullanıcının 15:00'e kadar verdiği onayla merge ve dev deploy | [#300](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/300) [#301](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/301) | CMP-02 e2e 11/11, AIE-03 e2e 10/10; backend unit 1307/1307; frontend 382/382; CI yeşil | merge `d19ba47`, `b561808`; dev `b561808` |
| 2026-12-17 | CMP-03 (salt okunur kampanya önerisi) → DONE-MERGED; kullanıcının 15:00'e kadar verdiği onayla merge ve dev deploy | [#303](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/303) | CMP-03 e2e 6/6; backend unit 1319/1319; CI yeşil | merge `c32e610`; dev `c32e610` |
| 2026-12-17 | IMG-03 (kural tabanlı beyaz fon) → DONE-MERGED; ayrıca sync retry eşzamanlı çift başlatma yarışı kapatıldı; kullanıcının 5 saatlik onay penceresiyle merge ve dev deploy | [#306](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/306) | IMG-03 e2e 6/6, sync e2e 21/21; backend unit 1323/1323; CI yeşil | merge `b708323`; dev `b708323` |
| 2026-12-17 | OPS-07 bulgusu kapandı: CAPTCHA arayüzü (kayıt, giriş), BFF `captchaToken`, CSP kaynakları; bağımsız inceleme: engelleyici yok, 2 düşük bulgu kapatıldı. OPS-07 IN-PROGRESS kalır (prod sızma testi sunucuyu bekliyor) | [#308](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/308) | frontend unit 389/389, typecheck ve lint temiz, CI yeşil; gerçek sağlayıcıyla tarayıcı denemesi yapılmadı | merge `243b1ed`; dev `243b1ed` |
| 2026-12-10 | EFT-03 → DONE-PR (CRITICAL, migration): e-Arşiv 7 gün içinde iptal (`POST /e-invoices/:id/cancel`), tam/kısmi iade faturası taslağı (`POST /e-invoices/:id/credit-note`), iptal sonucu kaydı (`POST /e-invoices/:id/cancel/resolve`). e-Fatura iptali otomatik değil (alıcı onayı; portal + resolve). Belirsiz entegratör sonucu kilidi korur (409 `EINVOICE_CANCEL_UNCERTAIN`), kesin ret bırakır. Canlı iptal `EINVOICE_LIVE_CANCEL` ve canlı iade faturası `EINVOICE_LIVE_CREDIT_NOTE` varsayılan kapalı (uç/yanıt doğrulaması, UBL IADE fatura referansı ve muhasebe teyidi bekliyor). Migration `20261210190000_einvoice_cancel_credit_note`. Kod Gemini (ilk sürüm) + Claude (düzeltmeler); bağımsız CRITICAL inceleme: 2 HIGH, 2 MEDIUM, 3 LOW kapatıldı → APPROVE | #194 | backend unit 1041/1041; e2e e-invoice 15/15; lint çıkış 0, typecheck/build temiz; izole migration provası 13/13 (`tm-backups/rehearse-eft03`) | Deploy yok; dev DB migration kullanıcı onayı bekler |
| 2026-12-10 | Dev deploy `073ca70` (kullanıcı peşin onayıyla): PRF-01 (#189/#190), PRF-02 (#191), PRF-03 (#192) → `DONE-MERGED`. M15 Kârlılık 3/3 (%100). Dev DB migration `20261210150000_profit_cost_profiles` uygulandı (`verify.sql` 6/6, yedek `tm-backups/rehearse-prf01-v2/`). Backend `start-backend-073ca70-live.cmd` (`/health` 200), frontend `/login` 200 | #189, #190, #191, #192 | Tüm PR CI'ları 7/7 yeşil | dev `073ca70` |
| 2026-12-10 | PRF-03 → DONE-PR (STANDARD, yalnız frontend): `/reports/profit` kârlılık raporu UI (ürün/kanal/gün kırılımı, para birimi bazlı özet KPI kartları, eksik maliyet uyarısı, masaüstü tablo + mobil kart, `/reports` bağlantısı, BFF allowlist). PRF-02 (#191) `392b4e8` merge edildi (CI 7/7 yeşil) | (bu PR) | frontend unit, lint, typecheck yeşil | Dev deploy PR merge sonrası |
| 2026-12-10 | PRF-02 → DONE-PR (STANDARD, migration yok): ürün öngörü (`GET /profit/products/:variantId`), sipariş kâr kırılımı (`GET /profit/orders/:orderId`, onaylı iade + iptal hariç) ve dönem/kanal/ürün kârlılık raporu (`GET /profit/report`). PRF-01 dev deploy `905be09` (migration `20261210150000_profit_cost_profiles` uygulandı, verify 6/6, `/health` ok) | (bu PR) | backend build/lint 0 hata; unit + e2e yeşil | Dev `905be09` (PRF-01); PRF-02 PR'da |
| 2026-12-10 | PRF-01 adım 2 → DONE-PR (CRITICAL, migration): `product_variants.desi` (`NUMERIC(8,2) NULL`) + `cost_profiles`, `shipping_brackets`, `category_commissions`, `listing_cost_overrides` (migration `20261210150000_profit_cost_profiles`, `down.sql`, `verify.sql`, `rehearsal-seed.sql`) ve `/api/v1/profit/*` CRUD/effective API. Bağımsız CRITICAL inceleme: 9 bulgu (1 CRITICAL, 2 HIGH, 4 MEDIUM, 2 LOW) kapatıldı → APPROVE | (bu PR) | backend unit 1028/1028; izole e2e profit+db-privileges 39/39; build/lint 0 hata; izole migration provası 15/15 (`rehearse-prf01-v2`) | Deploy yok; dev DB migration kullanıcı onayı bekler |
| 2026-12-10 | R-32 canlı doğrulama (kullanıcı onayıyla, ayrı süreç, yalnız ürün okuma): `testConnection` + `products/approved` (5) + `products/unapproved` (5) + `findByBarcode` = 4 GET, hepsi 200; onaylı 28, onaysız 14 sayfa (sayfa boyu 5); stok kodu, başlık, stok, satış/liste fiyatı, KDV, değişiklik tarihi 5/5 dolu; barkod araması aynı barkodu döndü. DB'ye yazma yok; `SYNC_LIVE_CALLS=false` hiç değiştirilmedi | [#135](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/135) | log `tm-backups/r32-live-b0ebacc.log` | dev `b0ebacc` |
| 2026-12-10 | Dev deploy `b0ebacc` (kullanıcı onayıyla): INF-21 → DONE-MERGED, R-32 kapatıldı. Makine yeniden başlatılmıştı (Docker kapalı); Docker Desktop ve `tm-*` konteynerleri açıldı. Migration yok; backend build + `start-backend-b0ebacc-live.cmd`; frontend değişmedi; `/health` 200, `/login` 200 | [#186](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/186), [#187](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/187), [#135](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/135) | main CI `b0ebacc` yeşil (CI + Images); yalıtılmış smoke 48/48 | dev `b0ebacc` |
| 2026-12-10 | #135 R-32 merge (kullanıcı onayıyla) `b0ebacc`: güncel main ile uzlaştırıldı (çakışma yalnız R-32 doküman satırı); öz-inceleme bulgusu düzeltildi: `findByBarcode` ikinci (onaysız) isteği rate token almadan atıyordu (`c866fc6`). Atlanan 7 e2e: `storage-live` 6 (`skipIf(!endpoint)`; CI `integration` işinde gerçek depolamayla 17/17) + `mail` 1 (Mailpit yok, bilinen) — Trendyol kapsamı dışı | [#135](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/135) | CI `2bfb6e7` 7/7: backend unit 950/950, e2e 574 + 7 atlandı, frontend 290/290, integration 17/17, Playwright 25/25 | dev `b0ebacc` |
| 2026-12-10 | #187 merge `24111f3` (kullanıcı onayıyla): `.gitignore` yerel `deploy/smoke-accounts.json`; INF-21 kaydı | [#187](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/187) | doküman, test yok | dev `b0ebacc` |
| 2026-12-10 | INF-21 → DONE-NOT-DEPLOYED: kullanıcı onayıyla merge. Yalnız `deploy/smoke.mjs`; uygulama kodu değişmedi. `.gitignore`'a yerel `deploy/smoke-accounts.json` eklendi (smoke hesapları, commit edilmez) | [#186](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/186) `62b8556` | PR CI 7/7 yeşil (`b862c8d`) | Deploy yok; sonraki dev deploy ile DONE-MERGED |
| 2026-12-09 | FKC-03 → DONE-NOT-DEPLOYED: kullanıcı onayıyla merge | [#176](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/176) `64bbfc2` | CI 7/7 yeşil | Deploy yok |
| 2026-12-09 | Dev deploy `f865d00` (kullanıcı onayıyla): #176 FKC-03 → DONE-MERGED. Migration yok; backend kök `.env` açıkça yüklendi; `/health` ok; `/login` 200; FKC-03: FaturaKes host markası ve `/e-invoices` yönlendirmesi doğrulandı; FaturaKes origin ile BFF girişi 403 (dev `APP_EXTRA_ORIGINS` tanımsız, fail-closed beklenen). Not: `deploy/smoke.mjs` (repo sürümü) mevcut dev verisinde 37/46 (depo/stok/plan limiti çakışmaları: dolu veri, kod değil); dev betiği `tm-backups/smoke.mjs` 46/46 | #176, #177, (bu PR) | smoke 46/46, FKC-03 host 17/17 | dev `f865d00` |
| 2026-12-09 | FKC-03 dev doğrulaması `f48d585`: FaturaKes origin `http://faturakes.localhost:3000` `APP_EXTRA_ORIGINS`'e eklendi (yalnız dev başlatma betiği); FK origin girişi 200, izinsiz ve listede olmayan origin 403, FK oturumlu sayfalar `/e-invoices`'a, varsayılan host `/dashboard`. Repo `deploy/smoke.mjs` dev'de 37/46 idi: nedeni eski `deploy/smoke-accounts.json` hesapları (dolu depo, plan limiti); 404'ler kanal hesabı oluşturulamadığı için `accId` boş (rotalar API ile aynı). Yalıtılmış DB'de 48/48. Not: izin listesi hostlar arası ortak; varsayılan host FK origin'den girişe izin verir | #178, (bu PR) | origin 11/11, yalıtılmış smoke 48/48 | dev `f48d585` |
| 2026-12-09 | FKC-06 → DONE-PR (CRITICAL): davet ve şifre sıfırlama bağlantısı ürüne göre (`X-TM-Product` + backend sabit listesi `FATURAKES_ORIGIN`/`APP_ORIGIN`). Staging `d1ff8b5`: FaturaKes HTTPS/marka/giriş/yönlendirme ve izinsiz origin 403 doğrulandı; Mailpit'te 4/4 bağlantı doğru adrese. Bağımsız inceleme: CRITICAL/HIGH yok, 4 LOW (PR açıklamasında). Staging-only `Caddyfile.staging`; prod Caddyfile değişmedi. INF-21 kaydedildi | [#182](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/182) | backend unit 948/948, e2e 58/58, frontend unit 290/290; staging smoke 48 | Staging `d1ff8b5` (migration 25→28); dev deploy yok |
| 2026-12-09 | FKC-06 ek: `FATURAKES_ORIGIN` yokken FaturaKes akışı kapalı başarısız (e-posta yok, PazarVision bağlantısı yok); `deploy.sh` ön kontrolü FaturaKes etkin + `FATURAKES_ORIGIN` eksik/hatalıysa çıkış 2. Staging `58a1b01`: iki üründe ayrı test tenant'larıyla davet kabulü, davetli girişi, şifre sıfırlama, yeni şifreyle giriş ve eski şifre reddi 22/22 | [#182](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/182) | backend unit 948/948, e2e 59/59; staging smoke 48, FKC-06 akışları 22/22; ön kontrol 6/6 | Staging `58a1b01`; dev deploy yok |
| 2026-12-09 | FKC-06 → DONE-NOT-DEPLOYED: kullanıcı onayıyla merge `54f047b`. Staging `54f047b` (`deploy.sh`, migration 28→28, smoke 48 ok); uçtan uca 22/22: iki üründe ayrı tenant'larla davet kabulü + davetli girişi, şifre sıfırlama + yeni şifreyle giriş, eski şifre 401. İlk koşuda PazarVision 5 hata: kayıt hesabı arka planda yazdığı için hemen yapılan giriş 401 (test betiği yarışı, ürün hatası değil); betiğe giriş yeniden denemesi eklendi | [#182](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/182) | staging smoke 48, FKC-06 akışları 22/22 | Staging `54f047b`; dev deploy yok |
| 2026-12-09 | FKC-06 → DONE-MERGED: dev'e deploy edildi `4db47b9` (migration yok; backend yeniden derlendi ve başlatıldı, frontend `start-frontend-4db47b9.cmd`). Yalıtılmış DB smoke 48/48. Dev uçtan uca (Mailpit, iki üründe ayrı test tenant'ı): davet kabulü + davetli girişi, şifre sıfırlama + yeni şifreyle giriş, eski şifre 401; bağlantılar doğru ürün adresinde (FaturaKes `faturakes.localhost:3000`, PazarVision `localhost:3000`) 22/22 `tm-backups/fkc06-dev-4db47b9.log`. Dev DB'de `fkc06-*@smoke.local` test tenant'ları kaldı | (bu PR) | yalıtılmış smoke 48/48 | dev `4db47b9` |
| 2026-12-09 | INF-21 → DONE-PR (FAST): `deploy/smoke.mjs` görsel bölümü `fetch('')` ile `TypeError: Failed to parse URL` atıyordu (önkoşul eksikken liste boş, URL `''`). Şimdi önkoşul (tenant A/B oturumu, `product_create`) eksikse 12 görsel kontrolü `skip` ve nedeni yazılıyor; yükleme gerçekten başarısızsa `image_upload` FAIL sayılır, yalnız yüklenen görsele bağlı 7 kontrol atlanır. Yalıtılmış koşular: önkoşul tamam 48 ok / 0 FAIL / 0 skip; Redis ulaşılamaz 3 ok / 25 FAIL (kayıt 503) / 17 skip (12 görsel), çökme yok; depolama ulaşılamaz 40 ok / 1 FAIL (`image_upload` 500) / 7 skip. Loglar `tm-backups/inf21-*.log`. Not: hız sınırı sayaçları test Redis'inde birikip koşuları etkiledi, `flushall` (yalnız `tm-e2e-redis`) ile temizlendi | [#186](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/186) | yalıtılmış smoke (üç koşul, yukarıda) | dev deploy gerekmez (yalnız betik) |
| 2026-12-09 | FKC-03 host kapsamı → DONE-PR (CSRF origin değişikliği nedeniyle mod STANDARD→CRITICAL): `FATURAKES_HOSTS` host'u FaturaKes görünümünü (marka, menü, açılış `/e-invoices`) seçer, proxy kapsam dışı sayfaları yönlendirir; `APP_EXTRA_ORIGINS` CSRF origin listesi (tam eşleşme, fail-closed); giriş ve mağaza değiştirme `/`. Bağımsız güvenlik incelemesi: CRITICAL/HIGH yok, LOW bulgular PR açıklamasında. Host yalnız görünüm; yetki `ProductGuard` | [#176](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/176) | frontend unit 279/279, typecheck/lint temiz; Playwright 25/25 (ilk tam koşu 21/25: 4 hata yerel Redis zaman aşımı / `MailDeliveryError`; `--last-failed` 4/4) | Deploy yok; migration yok; DNS/Caddy kullanıcı kararı |
| 2026-12-08 | Dev deploy `76f9a05` (kullanıcı onayıyla): #173 FKC-02 → DONE-MERGED. Migration yok; backend yeni build ile yeniden başlatıldı (`start-backend-76f9a05-live.cmd`), frontend `npm run dev` main çalışma kopyasından; `/health` ok; `/login` 200; smoke 48/48 `tm-backups/smoke-76f9a05.log` (`SMOKE_PRIVACY_NOTICE_VERSION` verilmeden kayıt 422 — ortam değişkeni, kod değil); geri alma: `start-backend-f970552-live.cmd` + `git checkout f970552` + build | #173, (bu PR) | smoke 48/48 | dev `76f9a05` |
| 2026-12-08 | FKC-02 FaturaKes web ekranları → DONE-PR: backend `pending-orders` (iptal edilmemiş faturası olmayan siparişler), filtreli/sayfalı fatura listesi (durum, gönderim sonucu, mod, tarih), taslak iptali (gönderimdeki/belirsiz/kesilmiş taslak 409). Frontend: `/e-invoices` (faturası kesilmemiş / faturalar sekmeleri, firma seçimi), `/e-invoices/[id]` (kes, iptal, belirsiz sonucu portal numarasıyla çözme), `/companies/[id]/e-invoice` entegratör hesabı (kimlik bilgisi yalnız yazılır), menüde `einvoice:manage` yetkisine göre e-Fatura; BFF allowlist'e e-fatura uçları. Gerçek fatura yok | [#173](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/173) | backend unit 936/936; e2e ayrı koşu orders 20/20, e-invoice 13/13, plans 10/10 (birlikte paralel koşuda yerel 10 sn hook zaman aşımı, R-35 ortamı); frontend unit 272/272, typecheck/lint temiz; Playwright 25/25 (çalışan yerel stack) | Deploy yok; migration yok |
| 2026-12-08 | #171 bağımsız inceleme CLEAN (kota iadesi, tekrar deneme, belirsiz gönderim, tenant izolasyonu); kullanıcı onayıyla merge `f970552`, main CI yeşil; dev deploy `f970552`: FKC-05 → DONE-MERGED. R-36 açıldı (engelleyici olmayan inceleme bulguları) | [#171](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/171) | prova 13/13, verify 5/5, smoke 46/46; dev tenant 331 | Dev `f970552` |
| 2026-12-08 | FKC-05 → DONE-PR: şirket/kullanıcı limiti ürünlere göre (iki üründe yüksek olan, yalnız FaturaKes'te FaturaKes paketi); limit kontrolü öncesi tenant satırı kilitlenir (`tenants.limits_lock`), eşzamanlı istekler son hakkı birlikte alamaz. Aylık canlı fatura kotası `e_invoice_usage` (consumed/used): `sending` geçişiyle aynı transaction'da koşullu artış, başarı used, test/kesin ret iade, belirsiz rezervde. Kilit kapalıyken yarış testi kırmızı (6 istekte 3×201) doğrulandı | [#171](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/171) | unit 936/936; yerel e2e (`tm_e2e`) 575 geçti + 1 atlandı (2 dosya yük zaman aşımı, tek başına 60/60); migration provası 13/13; dev tenant 331 → 331 | Deploy yok; dev migration onay bekler |
| 2026-12-08 | R-35 kapatıldı: yerel e2e izole `tm_e2e` veritabanında (global setup URL'leri yönlendirir, migration'ı yalnız oraya uygular, izole olmayan ad ile durur); `prepare-e2e-db.sh` | (bu PR) | yerel e2e 571 geçti + 1 atlandı (572); `E2E_DB=ticaret_merkezi` → durdu (çıkış 1); dev tenant sayısı 331 → 331 | yok |
| 2026-12-08 | Dev deploy `fef8c16` (kullanıcı onayıyla): EFT-02 ve FKC-01 → DONE-MERGED. Bekleyen tek migration `tenant_products` (izole prova 13/13, yedek geri yükleme 48 tablo eşit) uygulandı; `e_invoices` zaten uygulanmış bulundu (R-35). Dev'de ürün erişimi: yalnız FaturaKes / yalnız PazarVision / iki ürün iki e-fatura ucuna erişir; ürünsüz ve bilinmeyen plan 403; yalnız FaturaKes kategori, ürün ve sipariş oluşturmada 403 `PRODUCT_NOT_SUBSCRIBED`, sipariş okuma 200. Gerçek fatura, canlı çağrı, prod yok | #164, #167 | smoke 46/46, erişim 17/17, verify 4/4 + 6/6 | Dev `fef8c16` |
| 2026-12-08 | FKC-01 ürün bazlı abonelik ve erişim → DONE-PR (CRITICAL). main (#164) ile birleşti; iki e-invoice controller'ı `@Products('pazarvision','faturakes')`. Bağımsız inceleme CLEAN; ek bulgular kapatıldı: ürün değişikliğinde iki sütunlu compare-and-swap (eşzamanlı iki değişiklik tenant'ı ürünsüz bırakamaz), e-invoice-accounts reddi e2e'de, FaturaKes limitleri henüz uygulanmıyor → FKC-05. Migration provası 13/13 (önceki) | [#163](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/163) | CI `c0bad91`: backend unit 930/930, e2e 565 geçti + 7 atlandı, frontend 264/264, integration 17/17, Playwright 23/23, imaj build 3/3, compose | Deploy yok; dev DB'ye migration uygulanmadı (onay bekler) |
| 2026-12-08 | #164, #162, #165 kullanıcı onayıyla merge (CI yeşil: #164 7/7 `d7e491a`, #162 ve #165 3/3): EFT-02 → DONE-NOT-DEPLOYED. EFT-01 IN-PROGRESS (stage denemesi). Dev migration, prod deploy, gerçek fatura yok | #164 `94850e8`, #162 `8844e2b`, #165 `888081a` | PR CI'ları (yeni koşum yok, doküman) | yok; migration uygulanmadı |
| 2026-12-08 | EFT-02 → DONE-PR, EFT-01 kalan iş (şifreli entegratör hesabı, modül bağlama) PR'da; EFT-01 stage denemesi nedeniyle IN-PROGRESS. Sipariş başına tek canlı fatura (partial unique) + koşullu UPDATE; belirsiz sonuç kullanıcı çözene kadar engelli; takılan `sending` 10 dk sonra `unknown`; `tm_app` DELETE yok. Bağımsız inceleme: 3 orta + 1 düşük düzeltildi → CLEAN; 3 düşük risk takipte. Migration izole provası 11/11 (deploy, verify 6/6, eski tablolar, tekrar deploy, down şeması birebir, satır varken down durur). Yerel e2e zaman aşımları kök neden: 4 çekirdekte paralel worker'lar DB işlem beklemesini aşıyor (`--maxWorkers=2` ile 560/566). Gerçek fatura yok; dev migration bu PR'da uygulanmadı (önceki oturumda uygulanmıştı) | [#164](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/164) | CI `73b54fe`: unit 915/915, e2e 559 + 7 atlandı (566), frontend 264/264, integration 17/17, Playwright 23/23, imaj build 3/3, compose | Deploy yok |
| 2026-12-07 | EFT motor çekirdeği (EFT-01/02 ön işi, STANDARD): FaturaKes `invoice.js`/`ubl.js`/`issuance.js`/`efaturam.js` TypeScript + Decimal'e aktarıldı (`backend/src/e-invoice/engine/`, `providers/`), EFT-01 → IN-PROGRESS (arayüz, e-Faturam adaptörü — canlı varsayılan kapalı, sahte sağlayıcı). Bağımsız inceleme: 12 + 4 bulgu kapatıldı → CLEAN (kabul edilen farklar `E_INVOICE_ENGINE.md` §7). PRF-01/02 aktarım planı `docs/PROFIT_ENGINE.md`. Şema/migration yok, gerçek fatura yok; FaturaKes ve Kâr/Zarar değiştirilmedi | [#161](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/161) | e-invoice 55/55; tam sonuçlar PR #161 açıklamasında (CI) | Deploy yok (kod hiçbir modüle bağlı değil) |
| 2026-12-07 | INF-13 + INF-11 → DONE-MERGED: #157 (main ile çakışma: yalnız PROJECT_STATUS, iki satır korundu) ve #159 kullanıcı onayıyla merge; dev deploy `daf5ef9`. LEGACY_REUSE_PLAN onaylandı, EFT hazırlığı (`docs/E_INVOICE_ENGINE.md`), §15 posta/SenderTR planı, Natro talebi gönderime hazır | [#157](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/157), [#159](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/159) | #157 CI `39ba9b0` 3/3: unit 860/860, e2e 549+7 atlandı, frontend 262/262, integration 17/17, Playwright 23/23; #159 CI `ec92445` 7/7 (imaj derleme 3, compose dahil); kod incelenen commit'lerden beri değişmedi (yalnız doküman) → inceleme CLEAN geçerli; dev smoke 46/46; yerel staging `daf5ef9` deploy (`deploy.sh`, migration 25 → 25, smoke 48 ok), Caddy HTTPS yerel CA ile doğrulandı (panel `/login` 200, site 200, `files.` listeleme 403) | Dev `daf5ef9` |
| 2026-12-07 | INF-11 → DONE-PR: backend/migrate/frontend imajları, prod compose (edge/data/session/storage ağları, sertleştirme), Caddy (kurumsal site, panel, `files.` yalnız okuma), Images (PR'da derleme + compose kontrolü) ve onaylı Deploy iş akışı (SSH zorunlu komut, yalnız `main`), doğrulanmış yedek, deploy/rollback (migration uygulanmışsa otomatik geri dönüş yok), yerel staging. BFF prod'da `X-Forwarded-Proto` gönderiyor (önceden prod'da tüm API 426 olurdu). Staging: deploy 48/48 smoke, bozuk sürüm → otomatik geri dönüş, migration sonrası durma (çıkış 3) + rollback reddi (çıkış 2) + `down` sonrası rollback, temiz kümeye geri yükleme 41 tablo. Bağımsız inceleme 3 tur → CLEAN. Ayrıca: INF-13 dev'e worktree'den alındı (dev smoke 46/46); `LEGACY_REUSE_PLAN.md` (öneri) | [#159](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/159) | CI `9a079f5`: unit 860/860, e2e 549+7 atlandı, frontend 264/264, integration 17/17, Playwright 23/23, imaj build 3/3, compose kontrolü | staging (yerel) |
| 2026-12-06 | INF-13 → DONE-PR: açılışta env doğrulaması (`main.ts`, `NestFactory.create` öncesi + `EnvValidationCheck`), production'da zayıf/yer tutucu secret, şifresiz Redis, yanlış DB rolü reddi; BFF aynı kurallar; `deploy/generate-secrets.mjs`; prod e2e rastgele `SESSION_SECRET` + şifreli Redis; CRM-01 kararsız test düzeltildi. Bağımsız inceleme 4 tur → CLEAN | [#157](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/157) | CI `72d259c`: unit 860/860, e2e 549+7 atlandı, frontend 262/262, integration 17/17, Playwright 23/23 | — |
| 2026-12-06 | OPS-03: Natro teklif talebi taslağı (4 vCPU/16 GB/≥200 GB NVMe; gönderilmedi), Türkiye SMTP araştırması (öneri SenderTR), `kvkk@pazarvision.com.tr` planı; staging = yerel dev (kullanıcı kararı). Dev smoke 46/46 (`.env` `SYNC_LIVE_CALLS=false`, `tm-backups/smoke-5e7de12-b.log`) | — | Doküman | Dev `5e7de12` |
| 2026-12-06 | OPS-03: barındırma A (Türkiye VPS) kullanıcı onaylı; 6 sağlayıcı karşılaştırması, alan adı yapısı (apex tanıtım sitesi, `app.` panel), KVKK sağlayıcı aktarım tablosu; INF-11 ve INF-13 → IN-PROGRESS (hazırlık, kod yok). Satın alma/DNS/kurulum yok | [#156](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/156) | Doküman; CI yeşil | — |
| 2026-12-06 | USR-18 → DONE-MERGED: Aşama 2 migration dev DB'ye uygulandı (`users.tenant_id` silindi, `is_active` ve snapshot'lar korundu); #153 e2e kuyruk izolasyonu, #151 KVKK politika taslağı merge | [#154](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/154) | CI `901b442` yeşil (unit 842/842, e2e 549+7 atlandı, frontend 253/253, integration 17/17, Playwright 23/23); prova 12/12; dev verify 4/4, kayıt parmak izleri eşit; smoke 45/46 (SYNC_LIVE_CALLS) | Dev `5e7de12` |
| 2026-12-06 | Dev deploy `21cd4b8`: OPS-05 → DONE-MERGED (#148, #150: davet kabulünde aydınlatma onayı, askıdaki mağaza sahibi silinemez, veri sorumlusu bilgileri, sürüm `2026-12-06-taslak-2`); #146 SUB-02 soyutlaması dev'e çıktı (SUB-02 IN-PROGRESS kalır). #149 merge `c035b95` | [#150](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/150) | CI `cb86166` yeşil (backend/frontend/integration); smoke 45/46 (SYNC_LIVE_CALLS=true yapılandırması) | Dev `21cd4b8` |
| 2026-12-06 | #148 merge (kullanıcı onayıyla): OPS-05 → DONE-NOT-DEPLOYED. Kullanıcı: hukuki onay alındı | [#148](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/148) | CI `fb3a23d` yeşil (önceki satır) | Yok |
| 2026-12-06 | OPS-05 → DONE-PR: kayıtta zorunlu aydınlatma onayı, `GET /auth/me/export`, `POST /auth/me/erase` (anonimleştirme, oturum iptali, davet e-postaları), saklama süreleri; görev sayıları TASK_REGISTER'dan yeniden sayıldı (75/142). Bağımsız inceleme: 1 zorunlu + 7 düşük bulgu, düzeltildi/belgelendi, yeniden inceleme temiz | [#148](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/148) | CI `fb3a23d`: backend unit 833/833, e2e 547 + 7 skip, frontend 252/252, integration 17/17 + Playwright 23/23 | Yok (merge bekliyor) |
| 2026-12-06 | #146 merge (kullanıcı onayıyla): SUB-02 kısmi (ödeme soyutlaması + mock); görev IN-PROGRESS kalır. Kullanıcı kararı: gerçek sağlayıcı **iyzico** | [#146](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/146) | backend unit 818/818 (yerel); e2e yerelde koşulmadı (Docker kapalı); CI ilk koşu 2 e2e zaman aşımı (IMP-02, RPT-01; ilgisiz), yeniden koşu 3/3 | Deploy edilmedi |
| 2026-12-03 | #144 merge (genel onay); SUB-04 → DONE-MERGED; dev deploy `6029902`; `aya` (203 ürün) Deneme limitini aştığı için `business` paketine alındı — kullanıcı kesin paketi belirleyecek | [#144](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/144) | CI 3/3; smoke 46/46 | Dev `6029902` |
| 2026-12-03 | SUB-04 → DONE-PR: paket limitleri (firma, pazaryeri hesabı, ürün, kullanıcı koltuğu = üye + bekleyen davet) eklemede `403 PLAN_LIMIT_REACHED`; test fikstürleri Kurumsal paket | [#144](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/144) | backend unit 804/804, e2e 546+1 atlandı/547 (yerel); CI 3/3 | Deploy edilmedi |
| 2026-12-03 | #142 merge (genel onay); SUB-01 → DONE-MERGED; dev deploy `575627c` | [#142](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/142) | CI 3/3; smoke 46/46 | Dev `575627c` |
| 2026-12-03 | SUB-01 → DONE-PR: paket kataloğu (Deneme/Başlangıç/Profesyonel/Kurumsal), `GET /plan`, `/plan` sayfası, operatör CLI ile audit'li plan değişikliği; migration yok (CRITICAL; bağımsız inceleme engel yok) | [#142](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/142) | backend unit 804/804, plans e2e 4/4; frontend typecheck ok, ilgili 92/92 | Deploy edilmedi |
| 2026-12-03 | INT-TY-03 → DONE-MERGED (kod tamam, dev `c613d19`); kısmi iptal sonrası takip no yazma CANCELLED (Trendyol'da servis yok, sipariş çekme günceller) | — | Kod değişikliği yok | Dev `c613d19` |
| 2026-12-03 | #139 merge (genel onay); INT-TY-03c-2 dosyalı ret → DONE-MERGED; dev deploy `c613d19` | [#139](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/139) | CI 3/3; smoke 46/46 | Dev `c613d19` |
| 2026-12-03 | INT-TY-03c-2 dosyalı iade reddi → DONE-PR (CRITICAL; bağımsız inceleme: engel yok; orta bulgular düzeltildi: büyük gövde yalnız geçerli JWT ile, BFF sayarak okur) | [#139](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/139) | backend unit 801/801, http-security e2e 19/19, trendyol 127/127; frontend typecheck ok, ilgili 111+18 geçti | Deploy edilmedi |
| 2026-12-03 | #136, #137 merge (kullanıcının genel onayı); INT-TY-01b-1 UI → DONE-MERGED; dev deploy `2ce1389` | [#137](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/137) | CI 3/3 geçti; smoke 46/46 | Dev `2ce1389` |
| 2026-12-03 | INT-TY-01b-1 UI → DONE-PR: ürün detayında ad/açıklama gönderme butonu (onaylı), BFF rotası; ürün adı E-Ticaret Merkezi V2.00 (#136 merge `df76042`, deploy edilmedi) | [#137](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/137) | frontend typecheck ok, lint 0 hata, bff-routes+lib 143/143; tam paket CI | Deploy edilmedi |
| 2026-12-01 | #119 `3431469`, #118 `6f9f220`, #120 `ef0754c` merge (kullanıcı onayıyla); order_returns migration dev DB'ye; dev deploy `ef0754c`: SHP-01 → DONE-MERGED | #118–#120 | main CI `ef0754c`: unit 722/722, e2e 529 + 7 skip, frontend 235/235, integration 17/17 (ilk koşuda `stock-thresholds` aralıklı 409, yeniden koşu yeşil); smoke 46/46 | dev `ef0754c` |
| 2026-12-02 | #123 `d6981b2` (R-31 düzeltmesi), #122 `45a7198` merge (kullanıcı onayıyla); #121 kapatıldı; dev deploy `45a7198` | #122, #123 | main CI `45a7198` yeşil (backend, frontend, integration); #123 CI 3/3 koşu yeşil (unit 723, e2e 529 + 7 skip); smoke 46/46 | dev `45a7198` |
| 2026-12-02 | INT-TY-03c-1 Trendyol paket durumu yazma (Picking, Invoiced, tüm paket unsupplied) → DONE-PR | [#125](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/125) | CI `3e57973`: unit 761/761, e2e 530 + 7 skip, frontend 235/235, integration 17/17; bağımsız inceleme engel yok | deploy yok; canlı ilk çağrı kullanıcı onayıyla |
| 2026-12-02 | #124, #125 `fa20851` merge (kullanıcı onayıyla); dev deploy `fa20851`: INT-TY-03c-1 dev'de (canlı çağrı yapılmadı) | #124, #125 | #125 CI `b427903` yeşil; smoke 46/46 | dev `fa20851` |
| 2026-12-02 | INT-TY-03c-2 Trendyol iade bekleyen liste, onay, dosyasız ret (451/1651) → DONE-PR | [#128](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/128) | CI `242a578`: unit 777/777, e2e 531 + 7 skip, frontend 235/235, integration 17/17; bağımsız inceleme engel yok | deploy yok |
| 2026-12-02 | #126, #127, #128 merge (kullanıcı onayıyla); dev deploy `66a7a29`: INT-TY-03c-1 UI ve 03c-2 dev'de (canlı çağrı yapılmadı) | #126–#128 | #128 CI `4211e5e` yeşil, #127 CI yeşil; smoke 46/46 | dev `66a7a29` |
| 2026-12-02 | #129–#133 merge (kullanıcı onayıyla); dev deploy `3aeb97f`: INT-TY-03c-2 UI ve INT-TY-01b-1 → DONE-MERGED. İlk canlı Trendyol okuması (bekleyen iadeler, 30 gün): iki kez `CHANNEL_BAD_RESPONSE` (boş sayfada `content: null`), #132/#133 ile düzeltildi; sonuç 200, bekleyen iade yok. `SYNC_LIVE_CALLS` kapatıldı | #129–#133 | #132, #133 CI yeşil (backend/frontend/integration); yerel unit 790/790; smoke tümü geçti | Dev: deploy edildi |
| 2026-12-01 | SHP-01 → DONE-PR: elle iade (talep, stoğa dönüşlü/dönüşsüz onay, ret), migration `20261201120000_order_returns` (CRITICAL; bağımsız inceleme temiz, prova 14/14). Bağlı pazaryeri siparişinde elle iade yok (INT-TY-03b). Kanala bildirim INT-TY-03c | [#120](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/120) | CI ✓: backend unit 718/718, e2e 529 + 7 skip, frontend 235/235, integration 17/17; lint/tsc temiz | yok; migration dev DB'ye uygulanmadı (onay bekliyor) |
| 2026-11-30 | #117 merge `c0d13f9` (kullanıcı onayıyla); import_jobs migration dev DB'ye; dev deploy `c0d13f9`: INT-TY-03a/03b, SHP-02, CRM-01, CRM-02, IMP-02 → DONE-MERGED | #108–#112, #114, #115, #117 | #117 CI ✓; deploy sonrası `/health` ok, `/login` 200, yeni uçlar oturumsuz 401 (tam smoke koşulmadı) | dev `c0d13f9` |
| 2026-11-27 | INT-TY-03a → DONE-PR: Trendyol sipariş çekme (salt okuma, `POST .../trendyol/orders-pull`), paket başına idempotent sipariş, kanal durumu ORD-02 tablosundan (iptal rezervasyonu bırakır, kargo stok düşer), kargo öncesi siparişte rezervasyon; migration yok. 03b claim, 03c kanala yazma PLANNED | [#108](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/108) | CI ✓: backend unit 676/676, e2e 513 + 7 skip, frontend 218/218, integration 17/17; lint/tsc temiz | yok |
| 2026-11-27 | RPT-02 → DONE-MERGED; #106 merge `e87ae50`; dev deploy + variant_purchase_cost migration (kullanıcı onayıyla) | #103–#106 | smoke 46/46, verify.sql 2/2, `/health` ok | dev `e87ae50` |
| 2026-11-27 | #104, #103, #105 kullanıcı onayıyla merge edildi → RPT-02 DONE-NOT-DEPLOYED | #104 `91a2b5b`, #103 `3e85af3`, #105 `b6f2f2f` | main CI ✓ `b6f2f2f` | yok; migration uygulanmadı |
| 2026-11-27 | RPT-02 → DONE-PR: varyant alış maliyeti arayüzü + `GET /reports/stock` (değer, devir, stoksuz) ve `/reports/stock` sayfası; maliyet yalnız `products:write` firmalarında; bağımsız CRITICAL inceleme → ONAY (yalnız P3 notlar); #103 üstüne kurulu | [#105](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/105) | CI `61fd6a2`: unit 666/666, e2e 507/514 (7 skip), frontend 218/218, MinIO 17/17 | yok |
| 2026-11-25 | INT-TY-02b (Trendyol'a stok+fiyat elle gönderme, kullanıcı kararı A) → DONE-PR; mod CRITICAL'e yükseltildi, bağımsız inceleme 2 tur (1 BLOCKER + 3 HIGH düzeltildi, sonra engelleyici yok) | [#102](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/102) | CI `d7acbf1`: unit 651/651, e2e 492/499 (7 skip), frontend 216/216, MinIO 17/17, Playwright 23/23 | yok |
| 2026-11-25 | #99 → DONE-MERGED, dev deploy; INT-TY-02a canlı okuma tekrarı başarılı (iş `a5fc2425…`: 207 işlendi, 205 fiyat, 139 stok açılışı / 2459 adet, 1 atlandı), SYNC_LIVE_CALLS=false | #99 (merge `4570e31`), #100 (merge `89fb2c1`) | PR CI ✓; dev health ok | dev `4570e31` |
| 2026-11-24 | INT-TY-01a ek: eşleşmeyen Trendyol ürünlerini taslak ürün olarak içe aktarma → DONE-MERGED (dev deploy, canlı içe aktarma 203 taslak ürün) | #97 (merge `b96aa2d`) | PR CI ✓ | dev `b96aa2d` |
| 2026-11-24 | INT-TY-02a stok+fiyat okuma → DONE-MERGED; canlı okuma `SYNC_UNEXPECTED_ERROR` | #98 (merge `3f0c6dc`) | PR CI ✓ | dev `3f0c6dc` |
| 2026-11-25 | INT-TY-02a düzeltmesi: açılış kilidi `TENANT_VIOLATION`, maskeli beklenmeyen hata logu → PR (CRITICAL, bağımsız inceleme temiz) | [#99](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/99) | CI `a9a3a80`: unit 627/627, e2e 492/499 (7 skip), frontend 216/216, MinIO 17/17, Playwright 23/23 | yok |
| 2026-11-22 | OPS-03: prod aday A (DigitalOcean) teknik doğrulaması, `docs/BACKUP.md`; `setup-roles.sql` yönetilen PostgreSQL düzeltmesi (PR). Satın alma, kurulum, veri aktarımı yok; KVKK, anahtar sahipliği, bildirim adresi kararlaştırılmadı | #93 (merge `5b2bd7f`) | rol testi 9/9; Valkey 8/9 ile backend e2e 496 + 1 skip | yok |
| 2026-11-22 | R-24 kapandı (#89, merge `4aca721`); OPS-03 temiz ortam tatbikatı (#90, merge `d07c1fe`), OPS-03 IN PROGRESS | [#89](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/89), [#90](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/90) | #89: CI gerçek MinIO 6/6 + görsel API 11/11, Playwright 23/23; yerel ilk tur 22/23 (Redis zaman aşımı → 503), sonraki iki tur 23/23; inceleme engelleyicisiz. #90: 42 tablo eşit, 6 görsel, 13 nesne, `/health` ok, 34 sn; 5 negatif durum reddedildi; CRITICAL inceleme 3 tur (1 HIGH + MEDIUM bulgular kapandı, açık HIGH/MEDIUM yok). Linux tatbikatı koşulmadı | deploy gerektirmez (dev `ceee47e`) |
| 2026-11-22 | INF-12, IMG-01, USR-T13, USR-T15 → DONE-MERGED; OPS-03 dev dilimi merge edildi (IN PROGRESS); Next.js 16.4.6 | [#84](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/84), [#85](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/85), [#86](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/86), [#87](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/87) | unit 600/600, e2e 496 + 1 skip, fe 215/215, Playwright 23/23, smoke 46/46; IMG-01 üçüncü inceleme: engelleyici yok | dev `ceee47e` |
| 2026-11-22 | Dev deploy: USR-T9, T10, T11, T12, INF-19, INF-20 dev'de; INF-12 → DONE-NOT-DEPLOYED (depolama ayarı yok) | #73–#75, #77–#82 | dev smoke tümü geçti | dev `804886c` |
| 2026-11-16 | USR-T11 kalan dilim → DONE-PR: tenant kapsamlı kullanıcı detayı, liste/detayda global lastLoginAt; CRITICAL bağımsız incelemede bulgu yok | [#80](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/80) | kod 3f42e76, CI 43843739033: unit 571/571, e2e 471 geçti + 1 skip, frontend 206/206; build/lint yeşil. RED dd07458: 4 e2e başarısızlığı; yerel sözleşme 2 RED → 2 GREEN | yok; migration yok |
| 2026-11-15 | USR-T9 kalan B dilimi → DONE-PR; markalı davet HTML/düz metin şablonu. STANDARD öz-inceleme. Görev satırları tekilleştirildi: 142 toplam, 55 DONE-MERGED, 1 DONE-PR, 1 BLOCKED, 85 PLANNED; takvim yeniden hesaplanmadı | [#74](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/74) | kod `df54a82`, CI 43745748422: unit 572/572, e2e 467 geçti + 1 skip, frontend 198/198; build/lint yeşil. Yerel mail/davet 30/30, typecheck/lint temiz | yok; migration yok |
| 2026-10-28 | INF-01…08, USR-01, USR-02, DSH-01 → DONE-MERGED | #1–#5 | — | dev |
| 2026-10-29 | USR-T1…T6, USR-17 → DONE-PR | #6 | unit 184/184, e2e 165/165, fe 81/81 | yok (dev `eda38da`) |
| 2026-10-29 | Yol haritası oluşturuldu | — | — | — |
| 2026-10-29 | MVP Trendyol-only olarak sadeleştirildi (kullanıcı kararı): 18 görev B'ye, USR-T9…T15'ten 6 MVP dilimi, INT-TY-03'e yerel stok iadesi | #7 | — | — |
| 2026-10-29 | USR-T1…T6, USR-17 → DONE-NOT-DEPLOYED (merge `f1be19a`); USR-T7 → DONE-NOT-DEPLOYED (#8, `cc8b72a`); USR-T8 → DONE-NOT-DEPLOYED (#9, `95b5bdb`) | #6, #8, #9 | `main`: unit 211/211, e2e 173/173, fe 81/81, Playwright 13/13 (`next dev`) | yok (dev `eda38da`) |
| 2026-10-30 | USR-T9a (#12 `f9b5889`), USR-T10a (#15 `bc37227`), CAT-01 (#13 `aa02144`), INF-09 (#14 `6fef239`), CAT-02 (#16 `6824f6f`) → DONE-NOT-DEPLOYED | #12–#16 | `main` @ `6824f6f`: unit 283/283, e2e 305/306 (1 skip), fe 84/84 | yok (dev `eda38da`; CAT-01 migration dev DB'ye uygulanmadı) |
| 2026-10-30 | USR-T1…T8, USR-T9a, USR-T10a, USR-17, INF-09, INF-10, INF-18, CAT-01, CAT-02 → DONE-MERGED; CAT-01 migration dev DB'ye uygulandı | #6–#16 | yedek/geri yükleme ok, CAT-01 prova 16/16, smoke 30/30 | dev `f010233` |
| 2026-10-30 | USR-T11a → DONE-PR; OPS-08, USR-21 eklendi (kullanıcı kararı) | [#19](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/19) | CI: unit 283/283, e2e 318/319 (1 skip); yerel users e2e 13/13 ×3; kilitsiz mutasyonda eşzamanlılık testi başarısız (beklenen); bağımsız inceleme 2 tur, açık bulgu yok | yok |
| 2026-10-30 | USR-T11a → DONE-NOT-DEPLOYED (merge `8fc7ae3`) | [#19](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/19) | `main` @ `8fc7ae3`: unit 283/283, e2e 318/319 (1 skip), fe 84/84 | yok (dev `f010233`) |
| 2026-10-30 | USR-T11a → DONE-MERGED | [#19](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/19) | `main` CI (`8fc7ae3`): unit 283/283, e2e 318/319 (1 skip), fe 84/84; dev `/health` ok; smoke bildirildi, çıktı kaydedilmedi, doğrulanamadı | dev `8fc7ae3` (reflog, PID 2404 ve log ile doğrulandı; onay kaydı yok) |
| 2026-10-30 | USR-T12a → DONE-PR | [#22](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/22) | frontend unit 124/124, typecheck ok; CI ✓; bağımsız inceleme 2 tur, açık bulgu yok | yok |
| 2026-10-30 | USR-T12a → DONE-NOT-DEPLOYED (merge `f41c88e`, kullanıcı onayı) | [#22](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/22) | PR CI ✓ (`6fde946`) | yok (dev `8fc7ae3`) |
| 2026-10-30 | USR-T14 → DONE-PR | [#23](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/23) | CI (`42c82e6` sonrası): bkz. PR; ürün kodu değişmedi; bağımsız inceleme 2 tur, 2. turdaki Low bulgular (hata kodu sabitleme, rol geri yükleme) kapatıldı | yok |
| 2026-10-30 | USR-T12a, USR-T14 → DONE-MERGED (#23 merge `0437c16`, kullanıcı onayı) | [#22](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/22), [#23](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/23) | `main` CI (`0437c16`): fe 124/124, unit 283/283, e2e 331/332 (1 skip); dev smoke 43/44 + izolasyon yeniden kontrolü ok | dev `0437c16` (kullanıcı onayıyla) |
| 2026-11-11 | USR-T13a → DONE-PR (merge edilmedi) | [#25](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/25) | CI ✓: unit 283/283, e2e 331/332 (1 skip), fe 132/132 | yok |
| 2026-10-30 | USR-T13a → DONE-PR | [#25](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/25) | frontend unit 132/132, lint ok, typecheck ok; davranış testi USR-T15a (Playwright) | yok |
| 2026-11-11 | USR-T15a → DONE-PR | [#26](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/26) | Playwright (`next dev` :3100, backend :4100) ardışık 2 koşu 16/16, 16/16; frontend unit 132/132, lint ok, typecheck ok | yok |
| 2026-11-11 | USR-T16 → DONE-PR | [#28](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/28) | backend unit 283/283, e2e 331/332 (1 skip; 3. tam koşu, önceki 2 koşuda yük kaynaklı hook zaman aşımları, tekil yeniden koşu PASS), lint ok, build ok; frontend 132/132, lint ok, typecheck ok, `next build` ok; Playwright 16/16 ×2 | yok |
| 2026-11-11 | CAT-03 → DONE-PR | [#27](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/27) | yerel (izole `tm_e2e_cat`): unit 296/296, lint ok; e2e 347/350 (1 skip Mailpit, 2 flaky rate-limit/lockout — tek başına 54/54) | yok; migration dev DB'ye uygulanmadı |
| 2026-11-11 | CAT-05 → DONE-PR | [#29](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/29) | yerel (izole `tm_e2e_cat`): unit 315/315, lint ok; e2e 357/358 (1 skip Mailpit) | yok; migration dev DB'ye uygulanmadı |
| 2026-11-11 | CAT-04 → DONE-PR | [#30](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/30) | frontend unit 164/164, lint ok, typecheck ok; Playwright catalog-mobile 1/1 (izole :4100/:3100) | yok |
| 2026-11-11/12 | USR-T13a, USR-T15a, USR-T16, CAT-03, CAT-05, CAT-04 → DONE-NOT-DEPLOYED | #25 `719aa64`, #26 `eb6baf6`, #28 `8bd98db`, #27 `1db22ae`, #29 `28a03ae`, #30 `6a3eea0` | `main` CI ✓ her merge sonrası | yok; dev `0437c16` |
| 2026-11-12 | USR-T13a, USR-T15a, USR-T16, CAT-03, CAT-05, CAT-04 → DONE-MERGED (dev `5ac1401`, kullanıcı onayı) | #24–#30 | izole prova 11/11; smoke 43/44 + izolasyon yeniden kontrolü ok | dev `5ac1401` |
| 2026-11-12 | INT-01 → DONE-MERGED (merge `7b3c0b9`, dev `7b3c0b9`, kullanıcı onayı) | [#32](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/32) | CI: unit 333/333, e2e 369/370 (1 skip), fe 172/172; bağımsız CRITICAL inceleme 2 tur; dev smoke 43/44 + INT-01 kontrolü | dev `7b3c0b9` |
| 2026-11-12 | CAT-06 → DONE-MERGED (merge `8ee40bb`, dev `8ee40bb`, kullanıcı onayı) | [#34](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/34) | CI: unit 333/333, e2e 380/381 (1 skip), fe 172/172; dev smoke 43/44 + CAT-06 kontrolü | dev `8ee40bb` |
| 2026-11-13 | USR-19 → DONE-MERGED (merge `736cb40`, dev `736cb40`, kullanıcı onayı) | [#36](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/36) | `main` CI ✓; dev USR-19 smoke ok (doğrulama, sıfırlama, eski şifre 401 / yeni 200) | dev `736cb40` |
| 2026-11-13 | INT-02 → DONE-PR (merge edilmedi) | [#38](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/38) | yerel (izole `tm_e2e_sync`): unit 348/348, e2e 411/412 (1 skip Mailpit), lint ok, build ok; bağımsız CRITICAL inceleme 2 tur → APPROVE | yok; migration dev DB'ye uygulanmadı |
| 2026-11-13 | INT-02 → DONE-MERGED (merge `70bae17`, dev `70bae17`, kullanıcı onayı) | [#38](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/38) | CI ✓; izole prova ok; dev smoke 22/22 + USR-19 kontrolü | dev `70bae17` |
| 2026-11-13 | INT-03 → DONE-PR (merge edilmedi) | [#40](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/40) | backend: bağlantı testi e2e 6/6 (sahte Trendyol sunucusu), sync e2e 21/21; frontend unit 177/177, lint ok, typecheck ok. `next build` ve Playwright yerelde koşulmadı (bellek); CI'ye bırakıldı | yok; migration yok |
| 2026-11-14 | INV-04 → DONE-MERGED (merge `cb07e60`, dev `cb07e60`, kullanıcı onayı; API, Sürüm B öne alındı) | [#71](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/71) | unit 569/569; izole e2e 467/468 (1 skip Mailpit); PR CI ✓; dev smoke 32/32 | dev `cb07e60` |
| 2026-11-14 | IMP-04 → DONE-MERGED (merge `dc64348`, dev `dc64348`, kullanıcı onayı; Sürüm B, öne alındı) | [#69](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/69) | unit 569/569; izole e2e 464/465 (1 skip Mailpit); frontend 198/198; PR CI ✓; dev smoke 32/32 | dev `dc64348` |
| 2026-11-14 | DSH-02 → DONE-MERGED (merge `3f45f98`, dev `4c029c0`, kullanıcı onayı; Sürüm B görevi öne alındı) | [#64](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/64) | unit 566/566; izole e2e 461/462 (1 skip Mailpit); frontend 196/196; PR CI ✓; dev smoke 32/32; arayüz kontrolü | dev `4c029c0` |
| 2026-11-14 | USR-19b → DONE-MERGED (merge `cd83fea`, dev `cd83fea`, kullanıcı onayı) | [#62](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/62) | frontend 195/195; PR CI ✓; uçtan uca Mailpit akışı | dev `cd83fea` |
| 2026-11-14 | OPS-01 → DONE-MERGED (`ce85f36`, PR olmadan doğrudan push — süreç sapması; dev `ce85f36`) | — | unit 563/563; izole e2e 458/459; main CI ✓; dev smoke 32/32 | dev `ce85f36` |
| 2026-11-14 | IMP-01 → DONE-MERGED (merge `0568b56`, dev `0568b56`, kullanıcı onayı) | [#57](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/57) | unit 543/543; izole e2e 455/456 (1 skip Mailpit); frontend 188/188; PR CI ✓; dev smoke 32/32; arayüz uçtan uca | dev `0568b56` |
| 2026-11-14 | INV-03 → DONE-MERGED (merge `ad4de17`, dev `ad4de17`, kullanıcı onayı) | [#55](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/55) | unit 536/536; izole e2e 450/451 (1 skip Mailpit); frontend 184/184; prova 12/12; PR CI ✓; dev smoke 32/32; arayüz kontrolü | dev `ad4de17` |
| 2026-11-14 | RPT-01 → DONE-MERGED (merge `633f250`, dev `633f250`, kullanıcı onayı) | [#53](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/53) | unit 536/536; izole e2e 446/447 (1 skip Mailpit); frontend 183/183; PR CI ✓; dev smoke 32/32; arayüz kontrolü | dev `633f250` |
| 2026-11-14 | INV-02 → DONE-MERGED (merge `9d4eb11`, dev `9d4eb11`, kullanıcı onayı) | [#51](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/51) | PR CI ✓; prova 14/14; dev smoke 32/32 | dev `9d4eb11` |
| 2026-11-14 | INV-02 → DONE-PR | [#51](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/51) | unit 531/531; izole e2e 442/443 (1 skip Mailpit); migration 4/4; prova 14/14; bağımsız CRITICAL inceleme 2 tur → APPROVE (kalan Düşük: ship dalında kilit sırası 409 ile güvenli; app.tenant_id tm_app tarafından ayarlanabilir, SECURITY.md) | yok; migration dev DB'ye uygulanmadı |
| 2026-11-14 | ORD-03 → DONE-MERGED (merge `75ce1de`, dev `75ce1de`, kullanıcı onayı) | [#49](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/49) | frontend unit 182/182, lint ok, typecheck ok; PR CI ✓ (2. koşu); dev smoke 26/26; arayüz masaüstü+mobil, konsol hatası yok | dev `75ce1de` |
| 2026-11-14 | ORD-02 → DONE-MERGED (merge `9062bb6`, dev `9062bb6`, kullanıcı onayı) | [#47](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/47) | unit 531/531 (169 geçiş hücresi); izole e2e 432/433 (1 skip Mailpit); PR CI ✓; dev smoke 26/26 | dev `9062bb6` |
| 2026-11-14 | OPS-08 → DONE-MERGED (merge `63bbb94`) | [#45](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/45) | dev yedeğiyle 2 koşu: bekleyen yok → 2/2 çıkış 0; INV-01 bekliyorken 14/14 | betik; INV-01 deploy provasında kullanıldı |
| 2026-11-14 | INV-01 → DONE-MERGED (merge `458ee82`, dev `458ee82`, kullanıcı onayı) | [#44](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/44) | unit 358/358; izole e2e 425/426 (1 skip Mailpit); migration testi 4/4 (tm_app ile kilit beklemesi doğrulanmış eşzamanlılık); bağımsız CRITICAL inceleme 2 tur → APPROVE; prova 14/14; dev smoke 21/21 | dev `458ee82` |
| 2026-11-14 | ORD-01 → DONE-MERGED (merge `93c03b1`, dev `93c03b1`, kullanıcı onayı) | [#42](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/42) | PR CI ✓; izole prova ok; dev smoke 21/21 | dev `93c03b1` |
| 2026-11-14 | ORD-01 → DONE-PR | [#42](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/42) | yerel: unit 353/353; izole `tm_e2e_orders` e2e 421/422 (1 skip Mailpit); migration testi 3/3; lint ok, build ok; bağımsız CRITICAL inceleme 2 tur → APPROVE (kalan 2 Düşük: içe alımda tutar sapma uyarısı, `channel_discount_total` negatif test vakası) | yok; migration dev DB'ye uygulanmadı |
| 2026-11-14 | INT-03 → DONE-MERGED (merge `65fcf85`, dev `65fcf85`, kullanıcı onayı) | [#40](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/40) | PR CI ✓; dev smoke 21/21 | dev `65fcf85` |
| 2026-11-15 | IMP-01 ek: .xlsx içe aktarma (tarayıcıda exceljs 4.4.0 → mevcut CSV doğrulaması; kullanıcı kararı 2026-11-15) → PR | (bu PR) | yerel: frontend unit 206/206 (8 yeni), lint ok (1 eski uyarı), typecheck ok | yok |
| 2026-11-29 | SHP-02 → DONE-PR: `orders` kargo kolonları (migration `20261129100000_order_cargo`, nullable + CHECK, down.sql), Trendyol paket kargo verisi, salt okuma etiket indirme (`SYNC_LIVE_CALLS` kapılı, etiket saklanmaz). CRITICAL bağımsız inceleme: 1 MED + 4 LOW kapatıldı | [#109](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/109) | backend unit 683/683, lint/tsc temiz; migration provası 10/10; e2e 519/520 (1 skip); migration yerel dev DB'de | yok |
| 2026-11-29 | SHP-02b (SHP-02 UI parçası) → PR: sipariş detayında kargo firması/takip no, https takip linki, etiket indirme; BFF dosya relay (yalnızca PDF/text, sabit dosya adı, nosniff) | [#110](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/110) | frontend unit 223/223, typecheck temiz, lint 0 hata | yok |
| 2026-11-29 | INT-TY-03b → DONE-PR: Trendyol claim okuma (salt okuma), kabul edilen claim item başına tek seferlik `return` hareketi (SECURITY DEFINER `stock_return`, migration `20261129180000_channel_returns`). CRITICAL inceleme: 1 MED + 1 LOW + `on_hand` çift sayım kapatıldı | [#111](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/111) | backend unit 691/691, e2e 523/524 (1 skip), prova 10/10; lint/tsc temiz | migration dev DB'ye uygulanmadı (onay bekliyor) |
| 2026-11-29 | INT-TY-03 UI → PR: senkron logunda sipariş çekme ve iade okuma butonları, BFF allowlist, sayaç etiketleri | [#112](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/112) | frontend unit 224/224, typecheck temiz, lint 0 hata | yok |
| 2026-11-29 | #108–#112 → merge (kullanıcı onayı): INT-TY-03a, SHP-02, INT-TY-03b DONE-NOT-DEPLOYED. #111'e merge öncesi iade penceresi düzeltmesi (açılış tarihi; 30/60 gün, 14 günlük dilim) | [#108](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/108)…[#112](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/112) | Her PR'da CI ✓ (backend, frontend, integration); #111 unit 693/693 | dev deploy yok; iki migration yerel dev DB'de |
| 2026-11-29 | CRM-01 → DONE-PR: şifreli müşteri kaydı (zarf şifreleme), maskeli görünüm, `customers:pii` ile audit'li açık görünüm (30/dk), anonimleştirme, Trendyol siparişinden türetme. CRITICAL inceleme: 2 MED + 4 LOW kapatıldı; R-30 eklendi | [#114](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/114) | backend unit 706/706; e2e (izole DB) 523/524 (1 skip); prova 12/12; lint/tsc temiz | migration dev DB'ye uygulanmadı (onay bekliyor) |
| 2026-11-30 | CRM-01 → DONE-NOT-DEPLOYED: #114 kullanıcı onayıyla merge, customers migration dev DB'ye uygulandı | [#114](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/114) `02ca571` | prova 12/12, verify.sql 4/4 | uygulama deploy edilmedi; migration dev DB'de |
| 2026-11-30 | CRM-02 → DONE-PR: `/customers` maskeli liste (yalnız pazaryeri müşteri no ile arama), detay, `customers:pii` ile audit'li açık görünüm (yalnız bileşen state'i), onaylı KVKK anonimleştirme, sipariş geçmişi (`GET /orders?customer_id=`), BFF allowlist; #114 üstüne kurulu | [#115](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/115) | frontend 229/229, typecheck temiz, lint 0 hata; backend unit 706/706; e2e orders 8/8 (izole DB) | yok |
| 2026-11-30 | CRM-02 → DONE-NOT-DEPLOYED: #115 merge (kullanıcının genel merge onayıyla) | [#115](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/115) `a143a97` | CI ✓ backend/frontend/integration | yok |
| 2026-11-30 | IMP-02 → DONE-PR: kuyruklu ürün içe aktarma (10.000 satır), `import_jobs` + lease/fence, kullanıcı adına yazan worker (her üründe rol + üyelik kontrolü), kaldığı yerden devam, CSV hata raporu, UI. Mod CRITICAL'e yükseltildi; bağımsız inceleme 1 HIGH + 6 MED kapatıldı, LOW 4/6/7 kabul | [#117](https://github.com/sarikayadem1983-glitch/E-ticaret-Merkezi-2.0/pull/117) | backend unit imports 22/22, e2e tam 528/529 (1 skip) + import/queue 24/24 son commit; frontend 232/232; prova 12/12 | migration dev DB'ye uygulanmadı (onay bekliyor) |
| 2026-12-12 | IMG-02 → DONE-PR: Trendyol görsel uygunluk kontrolü ve istek üzerine 1200x1800 türev (migration yok) | [#219](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/219) | unit 1104/1104, e2e 612/613 (1 skip, 2 worker), frontend 313/313 | yok |
| 2026-12-12 | IMG-02 → DONE-NOT-DEPLOYED: #219 kullanıcı onayıyla merge | [#219](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/219) `75d4ea2` | PR CI ✓ | yok |
| 2026-12-12 | AIE-01, AIU-02 → DONE-PR: `ai-engine` çekirdeği, görselden özellik çıkarma; Gemini tamamlayamadığı için düzeltmeleri Claude yaptı; bağımsız inceleme 3 tur, APPROVE | [#218](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/218) | unit 1157/1157, e2e 618/619 (1 skip), frontend 315/316 (`xlsx-to-csv` zaman aşımı) | yok |
| 2026-12-12 | AIE-01, AIU-02 → DONE-NOT-DEPLOYED: #218 kullanıcı onayıyla merge; deploy ve canlı sağlayıcı aktivasyonu yapılmadı | [#218](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/218) `1be9c7f` | PR CI ✓ (`ce0143c`) | yok |
| 2026-12-13 | DSH-03 → DONE-PR: bildirim merkezi (yeni migration, dev'e uygulanmadı); Codex teslim etmediği için Claude yaptı | [#222](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/222) | unit 1157/1157, e2e 625/626 (1 skip), frontend 322/323 (`xlsx` zaman aşımı, tek başına 8/8) | yok |
| 2026-12-13 | CRM-03 → DONE-PR: tedarikçi, satın alma siparişi, mal kabul (yeni migration, dev'e uygulanmadı); #222 üstüne kurulu | [#223](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/223) | unit 1157/1157, e2e 630/631 (1 skip), frontend 331/331 | yok |
| 2026-12-13 | ORD-04 → DONE-PR: telefon/manuel siparişte şifreli müşteri kaydı ve anında stok ayırma; #223 üstüne kurulu, migration yok | [#224](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/224) | CI 7/7; yerel unit 1157/1157, e2e 621/623 (session-revocation zaman aşımı, yalnız 15/15; 1 skip), frontend 316/316 | yok |
| 2026-12-13 | DSH-03, CRM-03, ORD-04 → DONE-NOT-DEPLOYED: #222–#224 kullanıcı onayıyla sırayla merge edildi | [#222](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/222) [#223](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/223) [#224](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/224) | merge öncesi CI 7/7 (her PR) | yok; dev migration onay ve izole prova bekliyor |
| 2026-12-13 | Dev deploy `5ae2836`: #218, #219, #222–#224 → DONE-MERGED; #226 prova dosyaları ve betiği düzeltti | [#226](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/226) | izole prova 27/27, smoke 48/48, `/health` 200 | dev deploy edildi |
| 2026-12-13 | AIU-02 arayüzü (R-37 kapandı): ürün sayfasında öneri ve onaylı uygulama; yalnız frontend | bu PR | frontend 335/335, typecheck temiz, lint hata yok | merge sonrası dev frontend güncellenecek |
| 2026-12-13 | OPS-02 → DONE-MERGED: metrik ucu ve e-posta alarmı; AIU-02 arayüzü dev'de denendi | [#229](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/229) [#230](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/230) | unit 1163/1163, e2e 636/637 (1 skip), CI yeşil; dev alarm denemesi başarılı | dev deploy edildi |
| 2026-12-13 | USR-21 → DONE-MERGED: sahiplik devri (uç + diyalog); bağımsız güvenlik incelemesi engelleyici bulgu yok, 4 düşük bulgu PR açıklamasında | [#232](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/232) | unit 1163/1163, e2e 21/21, frontend 335/336 (1 zaman aşımı, tek başına 8/8), CI yeşil; dev'de tarayıcıda denendi | dev deploy edildi |
| 2026-12-13 | OPS-06 (kısmi, IN-PROGRESS): 50 bin siparişlik yük testi; `profit/report` 500 hatası ve yavaşlığı düzeltildi, hedefler `docs/PERFORMANCE.md` | [#234](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/234) | unit 1163/1163, e2e 642/643 (1 skip), CI yeşil | dev deploy edildi |
| 2026-12-13 | OPS-06 (kısmi): sipariş içeri alma yük testi (1.000 paket, 8 paralel 22,9 s); geçici hatada siparişin sessizce ayrılmamış kalması düzeltildi | [#242](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/242) | CI: unit 1168/1168, e2e 640/648 (8 skip), frontend 337/337 | merge `87c878e`, dev `fe6ea34` deploy edildi |
| 2026-12-13 | OPS-02 bakım: alarm e-postası gönderilemezse log teslim kodunu da yazar | [#245](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/245) | monitoring 8/8, CI yeşil | dev `c08c655` deploy edildi |
| 2026-12-13 | OPS-04 aşama 1 (IN-PROGRESS): platform yöneticisi girişi, zorunlu TOTP, CLI, platform denetim kaydı; bağımsız inceleme engelleyici bulgu yok | [#248](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/248) | ops04 e2e 9/9, unit 1170/1170 | merge `e46d243`, dev deploy edildi (prova 15/15) |
| 2026-12-13 | AIE-04 → DONE-MERGED (stok yenileme önerisi, geri test); sipariş detayında ayırma sonrası düğme hatası düzeltildi | [#236](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/236) [#237](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/237) | unit 1168/1168, e2e aie04 2/2, inventory+orders 34/34, frontend 336/336, CI yeşil; dev'de tarayıcıda denendi | dev deploy edildi |
| 2026-12-13 | EFT-05 → DONE-MERGED (aylık fatura dökümü); Excel indirmelerinin 502 hatası düzeltildi (satış/stok raporu da etkileniyordu) | [#239](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/239) [#240](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/240) | e-invoice e2e 16/16, unit 1168/1168, frontend 337/337, CI yeşil; dev'de tarayıcıda indirildi | dev deploy edildi |
| 2026-12-14 | OPS-04 aşama 2 (IN-PROGRESS): mağaza başına portal erişimi (`efatura`, `panel`, `trendyol`), yeni `tenant_modules` tablosu; bağımsız inceleme bulguları kapandı, N4/N5 (düşük) aşama 3–4’e kaldı | [#250](https://github.com/sarikayadem1983-glitch/E-Ticaret-Merkezi-V2.00/pull/250) | unit 1183/1183, e2e 665 geçti + 1 skip (2’si yük altında zaman aşımı, tek başına 4/4) | merge `4711940`, dev `4711940` |
| 2026-12-17 | AIE-02 ikinci dilim (backend): salt-okunur stok soru-cevap `POST /ai-assistant/ask`, `ai-engine.answerQuestion`. Bağımsız CRITICAL inceleme: P1 yok; P2 (her çağrıda tam rapor) 30 sn üye bazlı önbellekle kapatıldı; P2 (kural sağlayıcıda da kota harcanması) spec gereği (kota akışı aynen) bırakıldı, kullanıcıya bildirildi. Sohbet arayüzü yok; görev tamamlanmış sayılmaz. | #310 | Backend birim 1345/1345; AIE-02 e2e 6/6; `nest build` geçti | Merge/deploy yok |
| 2026-12-17 | AIE-02 sohbet arayüzü: asistan sayfasında tanınan konular yerelde, diğer sorular `POST /ai-assistant/ask` ile salt-okunur cevaplanır (BFF izin listesine eklendi). Cevap düz metin. | #312 | Frontend 390/390 (xlsx-to-csv bir koşuda yük zaman aşımı, tek başına 8/8); typecheck geçti; lint 0 hata, 3 mevcut uyarı | Merge/deploy yok |
| 2026-12-17 | AIE-02 ikinci dilim ve sohbet arayüzü dev'e alındı: backend derlendi ve yeniden başlatıldı, frontend dev sunucusu güncel kodu servis ediyor. Yetkili oturumla uçtan uca soru-cevap denemesi yapılmadı; yalnız rota varlığı ve oturumsuz 401 doğrulandı. AIE-02 genel görevi IN-PROGRESS kalır. | #310, #312 | Yeni test koşulmadı (yalnız dağıtım; kod aynı) | Dev `c8ccacf` |
