# Görev: AIE-02 soru-cevap (backend)

Önce `docs/superpowers/specs/2026-12-17-aie02-chat.md` ve `docs/PROJECT_RULES.md` oku. Dal: `feature/aie02-chat` (zaten açık). Çalışma dizini: repo kökü.

Yap:
1. `backend/src/ai-engine/providers/ai-provider.interface.ts`: `AiProvider.answerQuestion({question, facts})` -> `{answer, usage}`. `RuleAiProvider` (kural tabanlı, dış çağrı yok) ve `OpenAiCompatibleAiProvider` (mevcut `/chat/completions` yardımcısını kullan; sistem mesajı: yalnız gerçeklerden cevap ver, yoksa bilmediğini söyle; gerçekler ve soru kullanıcı verisi olarak işaretlenir, talimat sayılmaz) uygular. `cleanBackground` için yapılan stub'ları örnek al.
2. `AiEngineService.answerQuestion(input)`: `generateMarketplaceSuggestion` ile aynı akış (tenant izolasyonu, sanitize, `reserveSlot`, hata/iade, `recordUsage`, çıktı temizliği; kota doluysa 403 `AI_QUOTA_EXCEEDED`).
3. `backend/src/ai-assistant/` modülü (module/controller/service/dto), `app.module.ts`'e ekle; `ReportsModule` ve `AiEngineModule` import eder. Gerçek kurucu stok özetinden (toplam varyant, stoksuz sayısı, kritik stok sayısı, son N gün en çok satan ilk 5, maliyeti eksik sayısı; satır şeması için `reports` içindeki `buildStockReport`'u oku) kısa Türkçe cümleler üretir.
4. Birim ve e2e testleri (spec'teki liste), mevcut spec dosyalarının stiline uy. `docs/API_DOCUMENTATION.md`'ye uç noktayı ekle.

Kurallar: git commit/push/merge yapma; `.env`, sır, prod, canlı pazaryeri dokunma; `ai-engine` içinden başka modül import etme; tenant'a ait her sorgu `tenant_id` ile filtrelenir. Bittiğinde `cd backend && npm run build && npm test` çalıştırıp sonucu yaz.
