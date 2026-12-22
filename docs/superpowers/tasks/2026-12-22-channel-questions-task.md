# Görev: Trendyol müşteri sorularını okuma (Soru-Cevap ekranı gerçek API)

Mod: CRITICAL (migration + tenant verisi). Çalışma dizini bu worktree'dir.

## Yasaklar

- Git commit/push/merge yapma. `.env`, sır, prod veya canlı pazaryeri işlemine dokunma.
- Migration'ı hiçbir veritabanına uygulama, `prisma migrate` çalıştırma.
- Pazaryerine YAZMA kodu ekleme: `answers` uç noktası bu görevde yok.
- Kapsam dışı dosyaları biçimlendirme veya değiştirme. `node_modules` içine yazma.

## Resmi API (developers.trendyol.com, "Müşteri Sorularını Çekme")

`GET /integration/qna/sellers/{sellerId}/questions/filter`

- Sorgu: `startDate`, `endDate` (epoch ms), `page` (0 tabanlı), `size` (rehberde en çok 50), `status`, `orderByField` (`CreatedDate` | `LastModifiedDate`), `orderByDirection`.
- Tarih aralığı en çok 2 hafta.
- Yanıt: `{ content: [...], page, size, totalElements, totalPages }`.
- Soru: `id`, `text`, `status`, `creationDate` (ms), `productName`, `productMainId`, `webUrl`, `imageUrl`, `answer: { text, creationDate }` (olmayabilir), `customerId`, `userName`, `public`.
- Durumlar: `WAITING_FOR_ANSWER`, `ANSWERED`, `REPORTED`, `REJECTED`, `UNANSWERED`.

## Backend

Önce oku ve desenini izle: `backend/src/trendyol/trendyol-claims.sync.ts` ve spec'i, `backend/src/trendyol/trendyol.controller.ts` (`claimsPull`), `backend/src/channels/trendyol.adapter.ts` (`listClaims`, `parseClaimPage`), `backend/src/access/access.service.ts` (`companyScope`) ve onu kullanan bir liste servisi.

1. **Migration** `database/prisma/migrations/20261222110000_channel_questions/` (`migration.sql`, `down.sql`, `verify.sql`, `rehearsal-seed.sql`; desen: `20261211220000_stl01_settlements` ve `20261221150000_ledger_entries`). Yalnız ekleme. Tablo `channel_questions`:
   - `id`, `tenant_id`, `company_id`, `channel_account_id` (hepsi NOT NULL), `channel` VARCHAR(50), `external_id` VARCHAR(40), `status` VARCHAR(20), `question_text` TEXT, `product_name` VARCHAR(500) NULL, `product_ref` VARCHAR(120) NULL, `product_url` VARCHAR(1000) NULL, `answer_text` TEXT NULL, `asked_at` TIMESTAMPTZ, `answered_at` TIMESTAMPTZ NULL, `created_at`, `updated_at`.
   - Status CHECK: `WAITING`, `ANSWERED`, `REPORTED`, `REJECTED`, `UNANSWERED`.
   - UNIQUE (`tenant_id`, `channel_account_id`, `external_id`); index (`tenant_id`, `company_id`, `status`, `asked_at` DESC).
   - FK'ler: tenant; (`tenant_id`,`company_id`) → companies; (`tenant_id`,`company_id`,`channel_account_id`) → channel_accounts. ON DELETE RESTRICT.
   - `tm_app`: yalnız SELECT, INSERT, UPDATE. `down.sql` tablo doluysa durur.
   - Müşteri kimliği, adı (`customerId`, `userName`) SAKLANMAZ (KVKK veri minimizasyonu).
2. **Prisma** modeli `ChannelQuestion` ve karşı ilişkiler.
3. **Adapter**: `listQuestions(credentials, start, end, page, size)` + dışa açık `parseQuestionPage`. Bozuk kayıtlar `invalid` sayılır, atılır. Metinler kolon sınırına kırpılır. `webUrl` yalnız `https:` ve ana makinesi `trendyol.com` veya `*.trendyol.com` ise tutulur, aksi halde null. Bilinmeyen durum geçersiz sayılır. `customerId` ve `userName` dönen tipte yer almaz, loglanmaz.
4. **Modül** `backend/src/channel-questions/` (tablonun tek sahibi):
   - `ChannelQuestionsService.upsertMany(ctx bilgisi, items)` → `{ created, updated, unchanged }`. Tekrar çalıştırma çift kayıt üretmez (unique anahtar). ANSWERED kayıt, eski bir yanıtla WAITING'e dönebilir (Trendyol yanıtı reddedebilir): kaynak her zaman Trendyol'dur.
   - `GET /channel-questions?status=&page=&per_page=&company_id=`: izin `orders:read`, `companyScope` ile yetkili firmalar; başka firmanın verisi dönmez. Yanıt `{ data: [...], meta: { page, per_page, total, waiting } }`; `waiting` = kapsamdaki WAITING toplamı (sayfadan ve status filtresinden bağımsız). Sıra: `askedAt` desc, `id`. Alanlar camelCase: `id, channel, companyId, status, question, productName, productRef, productUrl, answer, askedAt, answeredAt`.
5. **Sync türü** `trendyol.questions.pull` (`backend/src/trendyol/trendyol-questions.sync.ts`): `days` 1–30, varsayılan 14; 14 günlük pencereler, `size` 50, `MAX_PAGES`, `ctx.takeRate()` her çağrıdan önce ve transaction dışında, `usesLiveApi: true`, `liveCallsAllowed` kontrolü claims ile aynı.
6. **Uç** `POST companies/:companyId/channel-accounts/:accountId/trendyol/questions-pull` (`claimsPull` gibi; ek izin yalnız `orders:write`).
7. `backend/test/helpers.ts` silme listesine `channel_questions` ekle (`channel_accounts` satırından önce); `db-privileges.e2e-spec.ts` tablo listesine ekle.

## Frontend

1. `frontend/src/server/bff-routes.ts` + testi: `GET channel-questions` (query: `status`, `page`, `per_page`, `company_id`) ve `POST .../trendyol/questions-pull`.
2. Yeni `frontend/src/services/channel-questions.ts` (`bff` istemcisi, desen: `services/ledger.ts`) ve testi.
3. `storefront.ts` içinden soru ve yorum mock'larını kaldır (Buybox ve mağaza sağlığı kalır); testini güncelle.
4. `qa-reviews/page.tsx`: gerçek liste (yükleniyor / hata / boş durum), durum rozeti, "Trendyol'da aç" bağlantısı (`rel="noopener noreferrer"`), "Bekleyenler / Tümü" süzgeci ve sayfalama. Yanıtlama düğmesi YOK; "Yanıtlar şimdilik Trendyol satıcı panelinden verilir" notu. Boş durumda soruların Entegrasyonlar sayfasından çekildiğini söyle. Yorum bölümü: sahte veri yok, "Trendyol satıcı API dokümanında yorum uç noktası bulunmadığı için yorumlar gösterilemiyor" bilgisi. "Örnek veri" notunu kaldır.
5. `alert-bell.tsx`, `sidebar-nav.tsx`: rozet `meta.waiting` değerinden; hata olursa rozet gizli, sayfa bozulmaz. "AI önerisi" metnini kaldır.
6. `frontend/src/lib/integrations.ts`: `trendyol.questions.pull` etiketi. Entegrasyonlar ekranında sipariş çekme düğmesinin olduğu yere aynı desende "Soruları çek" düğmesi.

## Testler (Vitest)

- `parseQuestionPage`: geçerli, bozuk, bilinmeyen durum, yabancı/`javascript:` URL, müşteri adı/kimliği sızmıyor, boş sayfa.
- Sync: pencere bölme, sayfalama, canlı çağrı kapalıyken hiç istek yok, yanlış kanal, payload sınırları.
- `backend/test/channel-questions.e2e-spec.ts` (gerçek DB, mevcut e2e deseni): tenant izolasyonu, firma kapsamı, izin yoksa 403, `waiting` sayısı, tekrar upsert çift kayıt üretmez, süzgeç ve sayfalama. Sen çalıştırma; Claude çalıştıracak.

## Doküman

`docs/API_DOCUMENTATION.md` ve `docs/DATABASE.md` içine kısa bölüm ekle.

## Bitince

Backend `npx tsc --noEmit -p tsconfig.json`, ilgili birim testleri; frontend `npx tsc --noEmit` ve ilgili testler. Değişen dosyaları ve gerçek çıktıyı bildir.
