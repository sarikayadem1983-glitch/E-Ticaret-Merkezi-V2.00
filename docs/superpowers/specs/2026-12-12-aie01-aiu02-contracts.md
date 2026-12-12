# AIE-01 (`ai-engine` Çekirdeği) & AIU-02 (Görselden Özellik Çıkarma) — Eksik Analizi ve Sözleşme Tasarımı

**Tarih:** 2026-12-12  
**Dal / Worktree:** `feature/aie01-ai-engine` (`C:\Users\xy_yx\tm-aie01`)  
**Kapsam:** `AIE-01` (CRITICAL) + `AIU-02` (STANDARD)  
**Koordinasyon Notu (Claude ile ortak sınır):** Bu değişiklik `payments`, `auth`, `catalog/images*`, `storage`, `config/env.validation.ts` dosyalarına dokunmaz ve **yeni DB migration'ı gerektirmez**.

---

## 1. Mevcut `AIU-01` / `AIU-03` Kodu ile Görev Kaydı (`TASK_REGISTER.md`) Arasındaki Fark

### Mevcut durum (`backend/src/ai-upload/`)
- `ai-prompt.engine.ts`: Trendyol/Hepsiburada/N11/generic kuralları, temel prompt injection + yasaklı ifade temizliği, sabit `rule-engine-v1` metin önerisi ve kuruş tahmini.
- `ai-upload.service.ts`: `ai_usage_ledger` (aylık tenant kotası, `AI_MONTHLY_REQUEST_LIMIT`, varsayılan 100) + `ai_product_suggestions` (`pending` → `confirm: true` ile `applied` / `rejected`) + `bulkEnrich`.
- **Eksikler (`AIE-01` & `AIU-02`):**
  1. `backend/src/ai-engine/` modülü mevcut değil.
  2. Sağlayıcı soyutlaması (`AiProvider`, fail-closed config, harici LLM adaptörü) yok; her şey `rule-engine-v1`'e sabit.
  3. Kota ve maliyet takibi (`ai_usage_ledger`) `AiUploadService` içinde gömülü ve eşzamanlı isteklerde atomik kota tüketimi (`requestsCount < limit` koşullu artış) yok.
  4. Veri sızıntısı (DLP: e-posta, IBAN, kart, JWT/API anahtarı, etiketli TCKN/VKN) maskelemesi ve çıktı taraması yok.
  5. Cross-tenant veri koruması (istek gövdesinde farklı `tenantId` veya `tenants/<other-uuid>/` nesne anahtarı reddi) yok.
  6. `ai-engine` için mimari izolasyon testi (başka modül tablolarına erişmeme / başka domain modüllerini import etmeme) yok.
  7. `AIU-02` (görselden renk, materyal, kategori önerisi + düşük güven skoru işaretlemesi + onaylı uygulama) henüz uygulanmamış.

---

## 2. Claude ile Koordinasyon & Modül Sınır Sözleşmesi

1. **Veritabanı / Migration:** Yeni migration **yoktur**. `ai-engine`, mevcut `ai_usage_ledger` tablosunu (`20261211210000_aiu01_ai_suggestions`) ortak kota ve maliyet defteri olarak kullanır.
2. **Modül İzolasyonu (`ai-engine`):**
   - `backend/src/ai-engine/` yalnızca `ai_usage_ledger` tablosuna erişir.
   - Başka hiçbir domain modülünü (`catalog`, `orders`, `inventory`, `customers`, `companies`, `payments`, `storage`, `auth`, `channels`, `e-invoice`, `reports`, `settlements`, `campaigns`, `imports`, `ai-upload`) import etmez ve tablolarına erişmez.
   - `TenantContext.runAsSystem()` ve ham SQL kullanmaz.
   - Bu sınır `ai-engine.architecture.spec.ts` ile otomatik zorlanır.
3. **Paralel Geliştirme Koruması (`IMG-02`, `USR-21`, `ORD-04`):**
   - `backend/src/catalog/images.*`, `backend/src/storage/*`, `backend/src/payments/*`, `backend/src/auth/*`, `backend/src/config/env.validation.ts` dosyalarına dokunulmaz.
   - `AIU-02`, `ai-upload` katmanında `ProductImage` metaverisini (tenant + firma yetkisiyle) okuyup açık DTO sözleşmesiyle `AiEngineService.extractImageAttributes(...)`'e aktarır.
4. **Ortam Değişkenleri (geriye dönük uyumlu):**
   - `AI_PROVIDER`: `rule` (varsayılan) | `openai-compatible`
   - `AI_MONTHLY_REQUEST_LIMIT`: pozitif tam sayı (varsayılan `100`, mevcut `AIU-01/03` ile aynı)
   - `AI_REQUEST_TIMEOUT_MS`: `1000..60000` (varsayılan `15000`)
   - `AI_API_KEY`, `AI_MODEL`, `AI_API_BASE_URL` (yalnızca `AI_PROVIDER=openai-compatible` iken zorunlu; HTTPS-only + SSRF/özel IP reddi).

---

## 3. Public Servis & API Sözleşmeleri

### `AiEngineService` (`backend/src/ai-engine/ai-engine.service.ts`)
- `generateMarketplaceSuggestion(input, options?)`: `AIU-01` ve `AIU-03` tarafından kullanılır.
- `extractImageAttributes(input)`: `AIU-02` tarafından kullanılır; renk, materyal, kategori önerisi, alan bazlı ve genel `confidence` (`0..1`), `lowConfidence` (`< 0.70`), `reviewRequired` ve Türkçe uyarılar döner.
- `getUsage(period?)`: Tenant'ın aylık kota ve maliyet özetini döner.

### Yeni HTTP Uçları (`AIU-02`, `ai-upload` modülü)
- `POST /api/v1/companies/:companyId/ai-upload/image-attributes/extract` (`products:write`)
  - İstek: `{ productId, imageId?, hints? }`
  - Çıktı: öneri + güven skorları + `lowConfidence` + `reviewRequired` + `usage`. Ürün kaydını **değiştirmez**.
- `POST /api/v1/companies/:companyId/ai-upload/image-attributes/apply` (`products:write`)
  - İstek: `{ productId, confirm: true, categoryId?, color?, material?, appendToDescription? }`
  - `confirm !== true` ise `422 CONFIRMATION_REQUIRED`. Yalnızca açık kullanıcı onayıyla `Product` güncellenir ve `audit` kaydı yazılır.
