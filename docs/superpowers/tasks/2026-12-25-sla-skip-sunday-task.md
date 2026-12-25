# Görev: 24 saatlik kargo süresinde pazar günü sayılmaz

Kullanıcı kararı (2026-12-25): kargoya teslim süresi 24 saat, pazar günü sayılmaz. Cumartesi sayılır.
Resmî tatil ayrımı yok. Gün sınırları İstanbul saatidir (sabit UTC+3).

## Kurallar

- KABUK KOMUTU ÇALIŞTIRMA; yalnız dosya araçlarını kullan. Git commit/push/merge yapma. `.env`, sırlar ve prod yok.
- Test dosyalarını (`*.spec.ts`, `*.e2e-spec.ts`) DEĞİŞTİRME; kabul testleri hazır. Migration yok, yeni bağımlılık yok.
- İlgisiz yeniden biçimlendirme yapma; var olan yorumları silme (yalnız `shipByDeadline` yorumu yeni kurala göre
  güncellenir). Kod yorumları İngilizce ve kısa.

## Değişiklikler

1. `backend/src/ops-engines/order-economics.ts`, `shipByDeadline(orderedAt)`: imza aynı, girdi değişmez.
   - Sipariş İstanbul'da pazar günüyse süre pazartesi 00:00'da başlar, 24 saat sonra (salı 00:00) biter.
   - Aksi halde bitiş `orderedAt + 24 saat`; bitiş pazar 00:00'dan sonraya düşüyorsa 24 saat daha eklenir.
     Tam pazar 00:00'da biten süre uzamaz.
   - Sunucunun saat dilimine bağlı `getDay()` / `getHours()` kullanma; +3 saat kaydırıp UTC yöntemlerini kullan.
2. `docs/API_DOCUMENTATION.md`, `GET /api/v1/dashboard/sla-radar`: "sipariş zamanı + 24 saat olarak yazılır"
   cümlesine pazar gününün (İstanbul) sayılmadığını ekle.
