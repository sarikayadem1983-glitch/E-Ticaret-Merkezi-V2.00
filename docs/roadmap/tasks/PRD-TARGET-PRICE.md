# Görev: Ürünler sayfası — hedef kâra göre fiyat yaz (FAST, yalnız frontend)

Kurallar: `AGENTS.md`, `docs/PROJECT_RULES.md`. git commit/push/merge YAPMA. `.env`, sır, prod'a dokunma. Backend'e dokunma.

## 1. `frontend/src/lib/product-bulk.ts`
`export function priceFromTarget(cost: string | null, targetPct: string): string | null` ekle:
alış maliyetine hedef yüzdeyi ekler (`applyPercent(cost, targetPct)` ile aynı hassasiyet; yarım yukarı yuvarlama). `cost` null, geçersiz veya 0 ise ya da sonuç pozitif değilse `null`.
Testler hazır: `frontend/src/lib/product-bulk.test.ts` (sonundaki blok). Testleri DEĞİŞTİRME.

## 2. Toplu fiyat penceresi (`frontend/src/components/catalog/bulk-actions.tsx`)
Mevcut `set` / `percent` kipine üçüncü kip ekle: "Hedef kâr (alışın %)". Girdi: yüzde. Her varyant için fiyat `priceFromTarget(varyantAlışMaliyeti, yüzde)` ile hesaplanır; maliyeti olmayan varyant atlanır ve mevcut hata/atlanan listesinde "Alış maliyeti yok" nedeniyle görünür. Alış maliyeti kaynağı: `frontend/src/hooks/product-profit.ts` (varyant başına `purchaseCost`) veya katalog verisi; hangisi toplu işleme uygunsa onu kullan, yeni backend ucu EKLEME. `bulkSetPrice` imzasını bozmadan genişlet (`PriceChange` birleşimine `{ mode: 'target'; pct: string }` ve maliyeti geçecek yol).

## 3. CSV dışa aktarma
KAPSAM DIŞI: Araçlar menüsünde `ExportButton kind="products"` zaten var.

## Kabul
`cd frontend && npx vitest run src/lib/product-bulk.test.ts `, `npm run typecheck`, `npm run lint` hatasız. Bittiğinde değiştirdiğin dosyaları listele.
