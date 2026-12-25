# Görev: kargoya son teslim tarihi = sipariş zamanı + 24 saat

Kullanıcı kararı (2026-12-25): sipariş geldikten sonra 24 saat içinde kargoya teslim edilmelidir.
Hafta sonu ve tatil ayrımı yok. Trendyol'un `agreedDeliveryDate` / `estimatedDeliveryEndDate` alanları kullanılmaz.

## Kurallar

- KABUK KOMUTU ÇALIŞTIRMA; yalnız dosya araçlarını kullan. Git commit/push/merge yapma. `.env`, sırlar ve prod yok.
- Test dosyalarını (`*.spec.ts`, `*.e2e-spec.ts`) DEĞİŞTİRME; kabul testleri hazır. Migration yok.
- İlgisiz yeniden biçimlendirme yapma; var olan yorumları silme. Kod yorumları İngilizce ve kısa.

## Değişiklikler

1. `backend/src/ops-engines/order-economics.ts`: dışa açık saf fonksiyon `shipByDeadline(orderedAt: Date): Date`;
   var olan `HOUR` sabitiyle `orderedAt + 24 saat` döndürür, girdiyi değiştirmez.
2. `backend/src/orders/orders.service.ts`:
   - Elle sipariş oluşturma (`tx.order.create`, `MANUAL_CHANNEL`): `orderedAt` değerini önce bir sabite al,
     `slaDeadline: shipByDeadline(orderedAt)` yaz.
   - `createChannelOrder`: `slaDeadline: shipByDeadline(pkg.orderedAt)` yaz.
   - `slaDeadline`, `GET /orders/:id` yanıtında yoksa (`DETAIL_FIELDS`) ekle.
3. `docs/API_DOCUMENTATION.md`, `GET /api/v1/dashboard/sla-radar` maddesi: `slaDeadline`'ın sipariş zamanı + 24 saat
   olduğunu, elle ve pazaryerinden gelen yeni siparişlere yazıldığını tek cümleyle ekle.
