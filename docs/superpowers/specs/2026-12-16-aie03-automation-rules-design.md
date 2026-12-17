# AIE-03 Kural tabanlı otomasyonlar (2026-12-16)

Akış: kural (kullanıcı tanımlar) → değerlendir (elle) → öneri → onay → uygula. LLM yok; hesap belirlenimlidir. Onaysız hiçbir veri değişmez.

## Modül

`automations` (yeni). `ai-engine` içinde değildir: kural katalog ve stok servislerini okur, `ai-engine` ise diğer modüllerden bağımsız kalmak zorundadır. `automations` yalnızca kendi tablolarına dokunur; fiyatı `ProductsService`, stoğu `InventoryService` üzerinden okur/yazar.

## Kural

Firma bazlıdır: satış kanalı (`list` olamaz; ör. `trendyol`), stok koşulu (`lte` / `gte`, eşik adet ≥ 0), yüzde (`-50` … `100`, en çok 2 ondalık).

Koşul: varyantın satılabilir stoğu (tüm depolar, `eldeki − rezerve`) eşiği sağlar. Hedef: **kanal fiyatı = liste fiyatı × (1 + yüzde/100)**, kuruşa yarım-yukarı yuvarlanır. Kural tabanı (liste fiyatı) değiştirmez; bu yüzden tekrar değerlendirme fiyatı katlayarak artırmaz.

Kural parametreleri değiştirilemez; yalnızca açılıp kapatılır (değişiklik için yeni kural). Silme yok.

**Stok:** hiçbir kural stok adedi yazmaz (stok fiziksel gerçektir; yalnızca hareketle değişir). Stok, fiyat önerisinin koşuludur. Uygulanan fiyat yereldir; pazaryerine mevcut elle "Trendyol'a gönder" akışıyla gider. Bu modül pazaryeri çağrısı yapmaz; zamanlayıcı yoktur.

## Koruma sınırları

Öneri üretilmez (sayılır): liste fiyatı yok; fiyat `TRY` değil; stok bilinmiyor (hareket yok — asla 0 sayılmaz); koşul sağlanmıyor; hedef mevcut fiyata eşit; hedef ≤ 0 veya sütun sınırını aşıyor; mevcut kanal fiyatı varsa hedef onun 2 katından büyük veya yarısından küçük. Deposu olmayan firmada değerlendirme `409 STOCK_NOT_TRACKED`. Yüzde sınırı DB `CHECK` ile de korunur.

## Öneri durumu

`pending` → `applied` | `rejected` | `stale`. Aynı kural + varyant için tek `pending` (kısmi tekil indeks). Yeniden değerlendirme kuralın eski `pending` önerilerini `stale` yapar ve yenilerini yazar; kural satırı kilidi eşzamanlı değerlendirmeleri sıraya sokar.

## Onay ve uygulama

Tek `SERIALIZABLE` transaction (`catalogWrite`): öneri `pending` iken sahiplenilir, koşullar yeniden doğrulanır (kural açık, firma aktif, varyant aktif, liste fiyatı ve kanal fiyatı önerideki değerlerle aynı, stok koşulu hâlâ sağlanıyor), fiyat yazılır. Biri tutmazsa öneri `stale` olur, fiyat yazılmaz, `409 SUGGESTION_STALE` döner.

- Idempotent: `applied` öneriyi yeniden onaylamak `200` döner, ikinci yazma ve audit yok.
- Eşzamanlı onay: fiyat bir kez yazılır.
- `rejected` / `stale` onaylanamaz: `409 SUGGESTION_NOT_PENDING`.

## Yetki ve audit

Okuma `products:read`, kural/değerlendirme/onay/ret `products:write`; ikisi de firmadaki rolden veritabanından okunur (rol yok `404`, izin yok `403`). Audit: kural `CREATE`/`UPDATE`, öneri onay/ret/bayat `UPDATE` (modül `automations`), fiyat `CREATE`/`UPDATE` (modül `catalog`, onaylayan kullanıcı).
