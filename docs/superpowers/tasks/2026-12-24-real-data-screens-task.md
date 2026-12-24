# Görev: gerçek mağaza verisinin gösterdiği üç ekran hatası

## Kurallar

- KABUK KOMUTU ÇALIŞTIRMA; yalnız dosya araçlarını kullan. Git commit/push/merge yapma. `.env`, sırlar ve prod yok.
- Test dosyalarını (`*.spec.ts`, `*.test.ts`) DEĞİŞTİRME; kabul testleri hazır. Migration yok.
- İlgisiz yeniden biçimlendirme yapma; var olan yorumları silme. Kod yorumları İngilizce ve kısa.

## Değişiklikler

1. **SLA Radarı** kargo son tarihi bilinmeyen siparişleri "0 geciken" diye gizliyor.
   - `backend/src/orders/orders.service.ts` `slaRadar`: aynı kapsam ve `UNSHIPPED` durumlarıyla, `slaDeadline: null`
     olan siparişleri `prisma.order.count` ile say; yanıta `noDeadline` ekle. Kapsam filtresini bir kez hesapla,
     iki sorguyu `Promise.all` ile çalıştır. Saf `slaRadar` fonksiyonunu değiştirme.
   - `frontend/src/components/dashboard/sla-exceptions.tsx`: `Radar`'a `noDeadline: number`. `BUCKETS` anahtar tipi
     dört kovayla sınırlı kalsın. `noDeadline > 0` ise kovaların altında, amber uyarı kutusu:
     `{n} siparişin kargo son tarihi pazaryerinden okunmuyor; bu sayılara dahil değil.`
     Kutu sınıfları `frontend/src/components/orders/landed-cost-drawer.tsx`'teki amber `<p>` ile aynı olsun.
2. **Kâr-Zarar** ekranı alış maliyeti yokken uyarmadan kâr gösteriyor.
   - `frontend/src/services/finance.ts`: `ProfitChannelRow`'a `missingCostItems: number` (uç zaten döndürüyor);
     `buildPnl` yalnız TRY satırlarının toplamını `missingCostItems` olarak döndürür.
   - `frontend/src/app/(app)/finance/page.tsx`: değer > 0 ise net kâr satırının altında aynı amber kutu:
     `{n} sipariş kaleminde alış maliyeti girilmemiş; ürün maliyeti eksik hesaplandı, gerçek kâr daha düşük olabilir.`
3. **Entegrasyonlar** sayfası firma yüklenmeden `companies//channel-accounts` istiyor (404).
   - `frontend/src/hooks/queries.ts` `useChannelAccounts`: `enabled: !!companyId`.
4. `docs/API_DOCUMENTATION.md`: `dashboard/kpis` maddesinin yanına `GET /api/v1/dashboard/sla-radar` için tek madde
   (alanlar: under1h, under4h, under8h, overdue, noDeadline; noDeadline = kargolanmamış ve son tarihi bilinmeyen).
