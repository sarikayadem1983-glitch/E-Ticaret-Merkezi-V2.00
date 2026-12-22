# Görev: Kural motoru, "Şimdi uygula" (yalnız istisna işareti)

Mod: CRITICAL (migration + gerçek sipariş kaydını değiştirir). Dal: `feature/rule-apply`.

## Amaç

Kural motoru bugün yalnız deneme (`simulate`) yapıyor. Etkin kurallardan yalnız `FLAG_EXCEPTION` aksiyonunu, kullanıcı düğmeye basınca, yerel siparişe uygula. Otomatik/zamanlanmış çalıştırma yok.

## Yasaklar

- Kabuk/terminal komutu çalıştırma; yalnız dosya araçları. Git işlemi yapma. `.env` ve sırlara dokunma.
- `HOLD_INVOICE`, `SET_CARRIER`, `RAISE_PRICE_PERCENT`, `ADD_TITLE_SUFFIX` uygulanmaz; yanıtta "desteklenmiyor" diye sayılır.
- Pazaryeri, kargo, e-fatura çağrısı ve kuyruk işi yok. Sipariş `status`, stok, fiyat, tutar değişmez.
- Mevcut migration dosyaları değiştirilmez. Dosya silinmez. İlgisiz kod düzenlenmez.

## Veritabanı

Yeni migration `20261222170000_rule_flag_exception` (`migration.sql`, `down.sql`, `verify.sql`, `rehearsal-seed.sql`; örnek biçim: `20261222140000_channel_buybox`):

- `orders_exception_type_known` CHECK'i düşürülüp aynı adla, mevcut dört değer + `RULE_FLAG` ile yeniden eklenir. Başka değişiklik yok.
- `down.sql`: `RULE_FLAG` satırı varsa `RAISE EXCEPTION` ile durur; yoksa eski dört değerli CHECK'i aynen geri koyar.
- `verify.sql`: satır biçimi `ad|t/f|detay`; CHECK'in `RULE_FLAG` içerdiğini ve hiçbir siparişin `RULE_FLAG` olmadığını doğrular.
- `rehearsal-seed.sql`: tenant, firma ve `RULE_FLAG` işaretli bir sipariş ekler (yalnız atılacak prova kopyası).

## Backend

1. `ops-engines/order-economics.ts`: `ExceptionType`'a `RULE_FLAG` ekle; `sortExceptions` sırasında en az acil tür olsun.
2. `OrdersService.setEconomics`: bugün `STOCK_CONFLICT`/`MISSING_ADDRESS` korunuyor. `RULE_FLAG` için: yeni bulunan istisna varsa (SLA, zarar) o yazılır; yoksa `RULE_FLAG` ve notu korunur (silinmez).
3. `OrdersService.recentForRules`: `companyId`, `exceptionType` ve siparişin hâlâ gönderilmemiş olup olmadığı bilgisini de döndür. Yazma çağrısı için okuma kapsamı yetmez: kapsam `orders:write` olan firmalardır (izin parametresi ekle, varsayılan bugünkü davranış).
4. `OrdersService.flagByRule(orderId, note, tx)`: yalnız `exceptionType` null ve durum gönderilmemişken yazan koşullu `updateMany`; yazıldıysa `true` döner. Yarışta mevcut istisnanın üstüne yazmaz.
5. `OrdersService.clearRuleFlag(user, orderId)`: yalnız `RULE_FLAG` temizler; siparişin firmasında `orders:write` ister; başka tür veya yoksa `404`; denetim kaydı yazar.
6. `RuleEngineService.apply(user)`: `assertWriter` ile tenant düzeyi `orders:write`; son 100 gönderilmemiş sipariş; etkin ve silinmemiş kurallar; `companyId` dolu kural yalnız o firmanın siparişine uygulanır (aynı süzgeci `simulate` için de uygula, bugün eksik). Bir siparişte ilk (öncelikli) kuralın notu yazılır.
   - Aynı kural + sipariş için daha önce gerçek (`isDryRun=false`) günlük varsa tekrar işaretlenmez; böylece kullanıcının kaldırdığı işaret geri gelmez.
   - İşaret, `rule_engine_logs` satırı ve denetim kaydı aynı işlemde yazılır. `rule_engine_logs` yalnız SELECT/INSERT yetkilidir.
   - Not en çok kolon uzunluğu kadar kesilir; not yoksa kural adı kullanılır.
   - Yanıt: `{ data: { rules, orders, flagged, alreadyFlagged, skippedByLog, unsupportedActions } }`.
7. Uçlar: `POST /rule-engine/apply` (200) ve `POST /orders/:id/clear-rule-flag` (200). Mevcut denetleyici, izin dekoratörü ve hata biçimini izle.

## Frontend

- Kural sayfasına "Şimdi uygula" düğmesi: onay penceresi "Etkin kurallar son 100 gönderilmemiş siparişe bakar ve yalnız istisna işareti koyar. Fatura, kargo ve fiyat değişmez." Sonuç sayıları bildirimde gösterilir. İşlem sürerken düğme kapalıdır.
- İstisna listesinde `RULE_FLAG` etiketi "Kural uyarısı" ve satırda "İşareti kaldır" düğmesi. Bilinmeyen tür sayfayı bozmamalı.
- `bff-routes.ts`'e iki uç; BFF testi.
- Uygulanmayan aksiyonların yanında "henüz uygulanmaz" metni.

## Testler

- Birim: sıralama; `setEconomics` koruma/ezme; firma süzgeci (`simulate` ve `apply`); desteklenmeyen aksiyon sayımı; öncelik.
- e2e: 401; şirket düzeyi üye 403; tenant yalıtımı; işaret + günlük + denetim yazılır; ikinci çağrı `flagged: 0`; mevcut istisna ezilmez; gönderilmiş sipariş işaretlenmez; temizlenen işaret geri gelmez; başka tür temizlenemez; pasif kural uygulanmaz.
- Testler davranış bozulunca gerçekten düşmeli; koşullu `expect` yazma.

## Doküman

`docs/API_DOCUMENTATION.md` ve `docs/DATABASE.md` güncellenir. `docs/roadmap` dosyalarına dokunma.
