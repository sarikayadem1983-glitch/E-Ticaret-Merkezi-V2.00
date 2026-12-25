# Görev: istisna kuyruğu kargo süresini okuma anında değerlendirsin

`GET /dashboard` istisna kuyruğu (`OrdersService.listExceptions`) yalnız kayıtlı `exceptionType` değerini okuyor. Bu değer
yalnız net kâr hesabında (`setEconomics`) yazılıyor. Sonuç: süresi sonradan dolan sipariş kuyruğa düşmüyor, kargolanan
sipariş kuyrukta "SLA kritik" kalıyor.

## Kurallar

- KABUK KOMUTU ÇALIŞTIRMA; yalnız dosya araçlarını kullan. Git commit/push/merge yapma. `.env`, sırlar ve prod yok.
- Test dosyalarını DEĞİŞTİRME; kabul testleri `backend/src/orders/orders.economics.spec.ts` içinde hazır.
- Migration yok, veritabanına yazma yok (yalnız okuma sorgusu değişir). Frontend değişmez.
- İlgisiz yeniden biçimlendirme yapma; var olan yorumları silme. Kod yorumları İngilizce ve kısa.

## Değişiklikler (`backend/src/orders/orders.service.ts`)

1. `setEconomics` içindeki "hangi istisna geçerli" kararı (`detectException` çağrısı + `keep` kuralı) özel bir yardımcıya
   alınabilir; `setEconomics`'in davranışı ve yazdığı alanlar birebir aynı kalır.
2. `listExceptions`:
   - `now` bir kez alınır. `where`: firma kapsamı ve mevcut `status: { notIn: [...] }` aynen kalır; `exceptionType` koşulu
     yerine `OR: [{ exceptionType: { not: null } }, { status: { in: UNSHIPPED }, slaDeadline: { lt: now + 1 saat } }]`.
   - `orderBy`: önce `{ slaDeadline: { sort: 'asc', nulls: 'last' } }`, sonra `{ orderedAt: 'desc' }`. `take: 500` kalır.
   - Her satır için tür ve not okuma anında hesaplanır: `STOCK_CONFLICT` ve `MISSING_ADDRESS` kayıtlı haliyle kalır;
     `RULE_FLAG` yalnız `detectException` bir şey bulmazsa kalır; diğerlerinde `detectException` sonucu geçerlidir.
     Sonuç yoksa satır kuyruktan çıkar. `total` bu süzmeden sonra sayılır.
3. `docs/API_DOCUMENTATION.md`: istisna kuyruğu ucunun maddesi varsa SLA durumunun okuma anında hesaplandığını tek
   cümleyle ekle; yoksa `dashboard/sla-radar` maddesinin altına tek cümle ekle.
