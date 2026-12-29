# Görev: Panelden Trendyol müşteri sorusu yanıtlama

Mod: STANDARD. Migration yok. Çalışma dizini bu worktree. Yalnız dosya düzenle: kabuk komutu, test, git ve paket kurulumu çalıştırma; `node_modules`, `.env` ve çalışma dizini dışını okuma. Test ve `docs/` dosyalarına dokunma (Claude yazar).

## Resmi API (developers.trendyol.com, "Müşteri Sorularını Cevaplama")

- `POST /integration/qna/sellers/{sellerId}/questions/{id}/answers`, gövde `{ "text": "..." }`, 10–2000 karakter.
- Yalnız `WAITING_FOR_ANSWER` durumundaki soru yanıtlanır; yanıtlanan soru yeniden yanıtlanamaz. Düzenleme belgelenmemiştir.
- Başarı `200`. Gövde belgelerde çelişkili (`{"answerId":0}` veya düz metin): **gövde okunmaz ve ayrıştırılmaz**.
- Yanıt yasaklı kelime denetiminden geçer; takılırsa soru yeniden bekleyene döner.

## Backend

1. `backend/src/channels/trendyol.adapter.ts`
   - `export const QUESTION_ID = /^\d{1,19}$/;`, `ANSWER_MIN = 10`, `ANSWER_MAX = 2000`.
   - `async answerQuestion(credentials, questionId: string, text: string): Promise<void>`: metni `trim` eder; kimlik veya uzunluk geçersizse istek yapmadan `SyncError('SYNC_INVALID_PAYLOAD','permanent')`. `request` metoduna, 2xx gövdesini okumadan iptal edip `null` dönen isteğe bağlı bir parametre ekle; diğer çağrıların davranışı değişmez.
   - `listQuestions` yorumundaki "not implemented here" ifadesini `answerQuestion`'a yönlendir.
2. `backend/src/channel-questions/channel-questions.service.ts`
   - Liste görünümüne `channelAccountId` ekle.
   - `findForAnswer(companyId, channelAccountId, id)`: `{ id, externalId, status } | null`. Üç alan da `where` içinde olmalı.
   - `markAnswered(id, answerText, answeredAt): Promise<boolean>`: yalnız `status: 'WAITING'` satırı `updateMany` ile `ANSWERED` yapar, metni ve tarihi yazar; `count > 0` döner.
3. Yeni `backend/src/trendyol/trendyol-questions.controller.ts`, `TrendyolClaimsController` kalıbıyla (`trendyol-claims.controller.ts`); `trendyol.module.ts`'e ekle.
   - `@RequireModule('trendyol')`, `@Controller('companies/:companyId/channel-accounts/:accountId/trendyol/questions')`, `@Post(':questionId/answer')`, `200`, `@RequirePermissions(MANAGE)`. Üç parametre de UUID (geçersizse 404). `questionId` yerel kayıt kimliğidir.
   - Kurucu sırası: access, audit, channels, questions, sync, limiter, hits, adapter.
   - Dışa aktarılan `parseAnswerBody(raw): { text }`: tek anahtar `text`, metin, trim sonrası 10–2000 karakter; değilse 422 `VALIDATION_ERROR` (alan `text`).
   - Sıra: gövde doğrulama → `assertCompanyPermission(user, companyId, 'orders:write')` → hesap Trendyol mu (`CHANNEL_NOT_SUPPORTED`) → `isActive` false ise 422 `CHANNEL_ACCOUNT_INACTIVE` → canlı çağrı açık mı (`SYNC_LIVE_CALLS_DISABLED`) → soru yoksa 404 `NOT_FOUND` → durum `WAITING` değilse 409 `QUESTION_NOT_WAITING` → `credentialsFor` → `questions-answer:${user.sub}` 20/dk → hesap hız kovası (`take`) → `questions-answer:${accountId}:${questionId}` 1/dk → adaptör.
   - Canlı yazma ASLA otomatik yeniden denenmez.
   - `SyncError` eşlemesi: `kind`/türü transient olan her hata (zaman aşımı, 5xx) → 504 `CHANNEL_RESULT_UNKNOWN`, "Trendyol yanıt vermedi; yanıt gitmiş olabilir. Yeniden göndermeden önce soruları Trendyol'dan çekin". Pazaryeri hız sınırı → 429 `CHANNEL_RATE_LIMITED`. Diğerleri → 502, kendi kodu, "Trendyol yanıtı kabul etmedi; soru yanıtlanmış veya süresi dolmuş olabilir". Pazaryeri hata metni dönmez.
   - Başarıdan sonra `markAnswered`; ardından denetim kaydı (`UPDATE`, modül `trendyol`, `entityType: 'ChannelQuestion'`, `entityId: questionId`, `after: { accountId, answerLength }`). Yanıt metni ve soru metni loglanmaz, denetime yazılmaz. İkisinden birinin hatası yazmayı hataya çevirmez; yalnız kimlikle loglanır.
   - Yanıt: `{ data: { id, status: 'ANSWERED', answer, answeredAt } }` (`answeredAt` ISO).

## Frontend

1. `src/server/bff-routes.ts`: `POST ${ACCOUNT}/trendyol/questions/${UUID}/answer`, `body: true`. Üstteki "no write/answers" yorumunu düzelt.
2. `src/services/channel-questions.ts`: `ChannelQuestion.channelAccountId: string`, `ANSWER_MIN = 10`, `ANSWER_MAX = 2000`, `answerTrendyolQuestion(companyId, accountId, questionId, text)` ve dosya başındaki "yanıtlama yapılmaz" yorumu.
3. `src/hooks/queries.ts`: `useAnswerTrendyolQuestion()`; hem başarıda hem hatada (`onSettled`) `CHANNEL_QUESTIONS_KEY` geçersiz kılınır. `retry` yok.
4. Yeni `src/components/questions/answer-form.tsx` (`AnswerForm`, prop: `question: ChannelQuestion`):
   - "Yanıtla" düğmesi metin alanını açar (etiketi "Yanıtınız", `maxLength` 2000, sayaç `n/2000`). Trim sonrası 10 karakterin altında "Önizle" kapalıdır ve nedeni yazılıdır.
   - "Önizle" bir `Dialog` açar: soru, gidecek yanıtın tam metni ve "Bu yanıt Trendyol'a gönderilir ve müşteri görür. Gönderdikten sonra buradan değiştiremezsiniz." uyarısı. Düğmeler "Vazgeç" ve "Trendyol'a gönder". İstek yalnız "Trendyol'a gönder" ile gider; sürerken iki düğme de kapalıdır ve pencere kapanmaz.
   - Başarıda pencere kapanır, `toast.success`. Hatada pencere açık kalır, hata pencerede `role="alert"` ile gösterilir, yazılan metin silinmez.
   - `CHANNEL_RESULT_UNKNOWN` hatasında "Trendyol'a gönder" bu pencerede kapalı kalır (çift gönderim olmasın).
5. `src/app/(app)/qa-reviews/page.tsx`: `AnswerForm` yalnız `q.channel === 'trendyol' && q.status === 'WAITING'` ve kullanıcının (`useSession`) `*` ya da (`channels:manage` ve `orders:write`) yetkisi varsa görünür. "Yanıtlar şimdilik Trendyol satıcı panelinden verilir" uyarısını kaldır, yerine: "Trendyol yanıtları yayından önce denetler. Yasaklı kelime bulursa soru yeniden bekleyenlere döner."

Mevcut kod stiline uy; kapsam dışı değişiklik yapma; yeni paket ekleme.
