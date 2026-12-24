# Görev: alış maliyeti bilinmeyen siparişe net kâr yazılmaması

Sorun: kâr motoru maliyeti olmayan satırı 0 maliyetle sayar ve `missingCostItems` döndürür. Siparişe yazılan
`net_profit` / `profit_margin` bu bilgiyi atıyor; sipariş listesi maliyeti bilinmeyen siparişi yeşil "%73" gösteriyor
ve kural motoru aynı yanlış marjı okuyor.

## Kurallar

- KABUK KOMUTU ÇALIŞTIRMA; yalnız dosya araçlarını kullan. Git commit/push/merge yapma. `.env`, sırlar ve prod yok.
- Test dosyalarını (`*.spec.ts`, `*.test.ts`) DEĞİŞTİRME; kabul testleri hazır. Migration yok.
- İlgisiz yeniden biçimlendirme yapma; var olan yorumları silme. Kod yorumları İngilizce ve kısa.

## Değişiklikler

1. `backend/src/profit/profit.service.ts`
   - `recalculateEconomics`: `data.missingCostItems > 0` ve `Number(data.netProfit) >= 0` ise sonuç bilinmiyor:
     `setEconomics`'e `netProfit: null, profitMargin: null` ver. Negatif sonuç yazılmaya devam eder (eksik maliyet
     zararı yalnız büyütür). Yanıta yazılan değerleri ve `missingCostItems` alanını koy. Metot yorumunu güncelle.
   - `backfillEconomics`: `missingCost` sayacı ekle. `excluded` → `skipped`; `netProfit === null` → `missingCost`;
     diğerleri → `updated`. Yanıt sırası: processed, updated, skipped, missingCost, failed, remaining.
     `remaining` formülü değişmez (`remaining - updated`). Yorumdaki "newest" ifadesini yeni sıraya göre düzelt.
2. `backend/src/orders/orders.service.ts`
   - `setEconomics`: `data.netProfit` tipi `string | null`. Davranış aynı; null için zarar istisnası oluşmaz.
   - `idsMissingEconomics`: `orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }]`. Yorum: her deneme satırı güncellediği
     için maliyeti eksik siparişler sona geçer ve diğerlerini engellemez.
3. `backend/src/profit/profit.controller.ts`: backfill yorumundaki "newest 50" ifadesini düzelt.
4. `frontend/src/components/orders/economics-backfill-button.tsx`
   - `BackfillResult`'a `missingCost: number`.
   - `backfillMessage`: `skipped` parçasından sonra, `missingCost > 0` ise
     `${n} siparişte alış maliyeti eksik (maliyeti girip tekrar dene)`. "kaldı, tekrar bas" sayısı
     `remaining - missingCost`; yalnız 0'dan büyükse yazılır. Test beklentilerine birebir uy.
5. `frontend/src/app/(app)/orders/page.tsx`: net kâr `null` hücresinin `title` metni
   `Hesaplanmadı veya alış maliyeti eksik; dökümü açmak için tıkla`.
6. `docs/API_DOCUMENTATION.md`: `GET /api/v1/profit/orders/:orderId` maddesinin altına
   `POST /api/v1/profit/orders/:orderId/economics` ve `POST /api/v1/profit/economics/backfill` için yanıt alanlarını ve
   maliyet eksikse değerin null kaldığını anlatan kısa iki madde.
