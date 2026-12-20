# Görev: INT-HB-02 — Hepsiburada stok ve fiyat senkronu (Gemini)

Worktree: `C:\Users\xy_yx\tm-hb02`, dal: `feature/int-hb-02`. Mod: STANDARD.

Önce oku: `AGENTS.md`, `docs/PROJECT_RULES.md`, `docs/ARCHITECTURE.md` (Entegrasyonlar), `docs/SECURITY.md`, `docs/roadmap/tasks/INT-HB-01.md` ve `INT-HB-01-rapor.md`.

## Kapsam

Kalıp: Trendyol'un `backend/src/trendyol/trendyol-stock-price.sync.ts` (okuma/içe aktarma) ve `trendyol-stock-price-push.sync.ts` (yazma), adaptör tarafı `channels/trendyol.adapter.ts`. Mevcut HB: `channels/hepsiburada.adapter.ts`, `backend/src/hepsiburada/`.

1. `HepsiburadaAdapter`: listing'lerden stok ve fiyat OKUMA (mevcut listeleme sayfalaması yeterliyse onu kullan) ve stok+fiyat YAZMA (Hepsiburada listing envanter güncelleme ucu; uç ve gövde alanları yalnız resmî Hepsiburada geliştirici dokümanından).
2. `backend/src/hepsiburada/`: iki senkron işi: `hepsiburada.stock-price.import` (okuma: yerel varyantla eşleşen listing'in stok/fiyatını kaydeder, kalıp: Trendyol import) ve `hepsiburada.stock-price.push` (yazma: seçili varyantlar, en çok 50; yalnız HB listing'ine bağlı varyantlar; miktar = satılabilir yerel stok; fiyat koruması: yerel fiyat HB mevcut fiyatından 2 kattan fazla uzaksa gönderilmez, `priceGuard` sayılır).
3. Controller: kalıp `trendyol` stok/fiyat uçları; `@RequireModule('hepsiburada')`, izinler Trendyol karşılığıyla aynı.
4. Yazma yalnız kullanıcı tetiklemeli (otomatik itme yok). `SYNC_LIVE_CALLS=false` iken kapalı.

Kapsam dışı: sipariş/kargo/iade (INT-HB-03), ürün oluşturma, frontend ekranı (BFF allowlist gerekiyorsa `frontend/src/server/bff-routes.ts` ekle).

## Kurallar

- Hepsiburada'ya **canlı çağrı yapılmaz**; testler yerel sahte HTTP sunucusuyla koşar.
- Doğrulanamayan alan uydurulmaz; raporda "doğrulanmadı" yazılır.
- Kimlik bilgisi yalnız `ChannelsService.credentialsFor` ile çözülür; loglanmaz.
- Her tenant sorgusu `tenant_id` ile filtrelenir. Modüller birbirinin tablosuna doğrudan erişmez (servis üzerinden).
- Commit, push, merge, PR **yapma**. `.env`, sır, dev DB, prod'a dokunma. Yeni bağımlılık ekleme.
- Değiştirme: `TASK_REGISTER.md`, `PROJECT_STATUS.md`, `.github/**`, `deploy/**`, `backend/src/{queue,tenancy,database,auth,audit,mail,platform}/**`, migration.

## Kabul

- İçe aktarma aynı kaydı iki kez oluşturmaz; yazma yalnız bağlı varyantları gönderir; koruma tetiklenince varyant gönderilmez.
- Başka tenant'ın verisine erişilemez.
- `cd backend && npm test && npx tsc --noEmit -p tsconfig.build.json && npm run lint` temiz. Birim testleri yaz (sahte HTTP sunucusu). E2E dosyası `backend/test/int-hb-02-*.e2e-spec.ts`; Claude koşar.

## Rapor

`docs/roadmap/tasks/INT-HB-02-rapor.md`: değişen dosyalar, koşulan testler (geçen/toplam), doğrulanmayan varsayımlar, riskler.
