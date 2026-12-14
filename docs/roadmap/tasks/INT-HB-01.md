# Görev: INT-HB-01 — Hepsiburada bağlantısı ve listeleme/katalog eşleme (Codex)

Worktree: `C:\Users\xy_yx\tm-hb`, dal: `feature/int-hb-01`. Mod: STANDARD, ancak kimlik bilgisi saklama kısmı CRITICAL sayılır (Claude bağımsız inceleme yaptırır).

Önce oku: `AGENTS.md`, `docs/PROJECT_RULES.md`, `docs/ARCHITECTURE.md` (Entegrasyonlar), `docs/SECURITY.md`, `docs/roadmap/PARALLEL_WORK.md` (2026-12-14 bölümü).

## Kapsam

1. `backend/src/channels/channel-adapter.ts` içine `hepsiburada` kanal tanımı (kimlik alanları resmî dokümana göre; gizli alanlar `secret: true`).
2. `HepsiburadaAdapter`: `testConnection` ve listeleme/katalog uçları. Trendyol örneği: `backend/src/channels/trendyol.adapter.ts`, `backend/src/trendyol/`.
3. Yeni modül `backend/src/hepsiburada/`: listeleme ve katalog eşleme senkron işleri. Kayıt örneği: `backend/src/sync/sync.module.ts`, `backend/src/trendyol/trendyol.module.ts`.
4. Portal: `backend/src/plans/modules.catalog.ts` içinde `MODULES` ve `CHANNEL_MODULES` listelerine `hepsiburada`; controller'larda `@RequireModule('hepsiburada')`. Testleri genişlet. Migration gerekmez.
5. Frontend: kanal hesabı ekleme formu kanal tanımından geliyorsa ek iş yok; gelmiyorsa yalnız Hepsiburada alanlarını ekle.

Kapsam dışı: stok/fiyat (INT-HB-02), sipariş/kargo/iade (INT-HB-03).

## Kurallar

- Uç, alan ve kimlik doğrulama bilgisi **yalnız resmî Hepsiburada geliştirici dokümanından** alınır. Doğrulayamadığını uydurma; raporda "doğrulanmadı" diye listele.
- Canlı ve test (SIT) ortamına **çağrı yapılmaz**; testler yerel sahte HTTP sunucusuyla koşar. Canlı çağrı, `SYNC_LIVE_CALLS=false` iken kapalı kalır. Taban URL ortam değişkeniyle değiştirilebilir olur (örnek: `TRENDYOL_API_BASE`).
- Kimlik bilgisi yalnız `ChannelsService.credentialsFor` ile çözülür; loglanmaz, yanıtta dönmez.
- Her tenant sorgusu `tenant_id` ile filtrelenir. Modül başka modülün tablosuna erişmez.
- Commit, push, merge ve PR **yapma**. `.env`, sır, dev veritabanı ve prod'a dokunma.
- Yeni bağımlılık ekleme; gerekiyorsa raporda iste.
- `TASK_REGISTER.md`, `PROJECT_STATUS.md`, `.github/**`, `deploy/**`, `backend/src/{queue,tenancy,database,auth,audit,mail,platform}/**` değiştirme.

## Kabul

- Yanlış kimlik `INVALID_CREDENTIALS`, erişilemeyen servis `UNAVAILABLE` döner.
- Kimlik bilgisi veritabanında şifrelidir; hiçbir yanıtta ve logda görünmez.
- Başka tenant'ın hesabı 404; kapalı portal 403.
- Listeleme işi aynı ürünü iki kez oluşturmaz.
- `cd backend && npm ci && npm test && npx tsc --noEmit -p tsconfig.build.json && npm run lint` temiz. E2E dosyası yazılır (`backend/test/int-hb01-*.e2e-spec.ts`), ancak koşmaz: `.env` yok; Claude koşar.

## Rapor

Değişen dosyalar, koşulan testler (geçen/toplam), doğrulanmayan varsayımlar, açık riskler. Raporu `docs/roadmap/tasks/INT-HB-01-rapor.md` dosyasına yaz.
