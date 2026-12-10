# Kâr motoru (PRF-01 / PRF-02) — aktarım planı

Tarih: 2026-12-07. Durum: adım 1 merge edildi (`4fc6be4`, PR #189); adım 2 kodlandı (2026-12-10, migration `20261210150000_profit_cost_profiles`, izole prova 15/15); adım 3 (PRF-02) plan. Üst plan: `docs/roadmap/LEGACY_REUSE_PLAN.md` §2.2, §4.1 (onaylı).

## 1. Kaynak (salt okunur)

- Uygulama: `~/Yeni klasör/kar-zarar-hesabi/index.html` (8.886 satır, SHA-256 ilk 12: `f41e001aca02`, 2026-12-07).
  LEGACY_REUSE_PLAN'daki `~/Yeni Nesil E-Ticaret/kar-zarar-hesabi` yolu güncel değil; doğru yol budur.
- Motor: `varsayilanProfil()` (≈1620), `kargoBul()`, `komisyonVarsayilaniGetir()`, `hesapla(sku, liste)` (≈1911–1975),
  `hedefFiyat()` / `fiyatYuvarla()` (hedef kâr, ≈1980).
- Testler: `testler/calistir.ps1` + `sahte-trendyol.ps1` (PowerShell, sahte Trendyol).
- `veri/`, `wwwroot/`, `localStorage`, API anahtarları (`durum.trendyol`) **okunmaz, taşınmaz**. Uygulamaya yazılmaz.
- Ayrıca bulunan: `efatura-adapter.js`, `qnb-esolutions.js` (QNB eSolutions e-fatura istemcisi) — EFT için ikinci
  entegratör adayı; ayrı inceleme gerekir (bu plan kapsamı dışı).

## 2. Hesap kuralları (eski motor, birebir)

Girdi: `sku { alisFiyati, desi, kategoriId }`, `liste { pazaryeri, satisFiyati, ozel* }`, pazaryeri gider profili.
Öncelik: **listeleme özel değeri → (yalnız komisyonda) kategori oranı → profil varsayılanı**.

| Kalem | Formül |
|---|---|
| Komisyon | `satış × komisyon% / 100` (özel % → kategori % → profil %) |
| Ödeme komisyonu | `satış × ödeme% / 100` |
| İşlem bedeli | sabit |
| Kargo | `kargoBul(baremler, desi)`: artan sıralı baremlerde `desi ≤ maxDesi` olan ilk; aşılırsa son barem; barem yoksa 0 |
| Düşük tutar ek ücreti | `ekÜcret > 0 && 0 < satış < eşik` ise `ekÜcret` |
| Beklenen iade | `iade% / 100 × (profil.iadeKargoBedeli ?? kargo varsayılanı)` |
| Beklenen ceza | `ceza% / 100 × cezaBedeli` |
| Paketleme, depolama, reklam payı | sabit |
| Ürün maliyeti | `alisFiyati` |

`netKar = satış − Σ gider`, `marj% = netKar / satış × 100` (satış 0 ise 0).
Varsayılan profil: komisyon %15, ödeme %0, işlem 5, kargo `[{maxDesi:30, tl:110}]`, düşük tutar eşik 300 / ek 0,
iade %5, ceza %0, paketleme 3, depolama 0, reklam 0 → V2'de **tenant ayarı**, kod sabiti değil.

Hedef fiyat: `netKar(p) ≥ alış × hedef%` sağlayan en düşük `p` (ikili arama), `,90`'a yukarı yuvarlama; yalnız öneri.

## 3. V2 tasarımı

- **PRF-01 (şema; migration provası + dev DB onayı):** `cost_profiles (tenant_id, company_id, channel, kalemler
  NUMERIC(12,2), oranlar NUMERIC(5,2), valid_from)`, `shipping_brackets (profile_id, max_desi NUMERIC(8,2), amount)`,
  `category_commissions (tenant_id, channel, category_id, rate, valid_from)` (tarih aralıklı komisyon),
  `listing_cost_overrides` (null = devral). Tüm sorgular `tenant_id` ile.
- **PRF-02 (`backend/src/profit/engine/profit-calc.ts`, saf, Decimal):** `calculateProfit(input) → { items[], netProfit,
  marginPct }`; `items` eski `kalemler` sırasıyla, her kalemde `source: 'override' | 'category' | 'profile'`.
  Kalem bazında ROUND_HALF_UP 2 hane; net = yuvarlanmış kalemlerin toplamı.
  Sipariş bazlı hesap: gerçekleşen tutarlar ORD servis arayüzünden, iade/iptal SHP-01'den (tablo erişimi yok);
  beklenen iade/ceza yalnız ürün öngörüsünde, siparişte gerçekleşen iade kullanılır.
- `hedefFiyat` → PRC-02 (öneri; otomatik fiyat gönderimi yok). Kapalı form:
  `p = (alış×hedef% + sabit giderler) / (1 − (komisyon% + ödeme%)/100)`; düşük tutar eşiği için iki aday denenir.

## 4. Altın testler

1. Eski `hesapla()` motor fonksiyonları scratch dizinine kopyalanıp sahte 20 ürün × 3 pazaryeri ile çalıştırılır;
   beklenen değerler JSON'a yazılır (gerçek veri yok, uygulama dosyası değişmez).
2. `profit-calc.spec.ts` aynı girdilerle kuruş eşitliği; float kaynaklı 1 kuruş farklar burada "kabul edilen fark".
3. Kenar: barem yok, desi barem üstü, satış 0, `satış == eşik` (ek yok), özel değer `0` (devralmaz),
   `iadeKargoBedeli` null.

## 5. Sıra ve tahmin

| Adım | İş | Mod | Gün |
|---|---|---|---|
| 1 | Altın örnekler + `profit-calc.ts` + spec (şemasız) | STANDARD | 1 |
| 2 | PRF-01 şema/migration + profil CRUD API | STANDARD (+ migration provası) | 1,5 |
| 3 | PRF-02 sipariş bazlı hesap (ORD/SHP arayüzleri) | STANDARD | 1,5 |

Adım 1 dış bağımlılık olmadan hemen yapılabilir.

## 6. Adım 1 uygulaması (2026-12-10)

- `backend/src/profit/engine/profit-calc.ts`: `calculateProfit(input)` → `{ items[], netProfit, marginPct }`,
  `shippingForDesi()`, `defaultCostProfile()` (eski `varsayilanProfil()`; yeni tenant profilinin başlangıcı).
  Alan adları İngilizce: `commissionPct`, `paymentCommissionPct`, `transactionFee`, `shippingBrackets[{maxDesi, amount}]`,
  `lowAmountThreshold/Surcharge`, `returnRatePct`, `returnShippingFee` (null = barem), `penaltyRatePct/Fee`,
  `packagingFee`, `storageFee`, `adShare`. Kalem `source`: `input | override | category | profile`.
- Eski motorla bilinen ve korunan davranış: beklenen iade kargosu listelemedeki özel kargo bedelinden değil, baremden alınır.
- Altın veri `profit.golden.json`: eski motorun 1620–1631 ve 1911–1977. satırları (SHA `f41e001aca02`) scratch'te
  çalıştırıldı; 20 sahte ürün × 3 pazaryeri + 11 kenar vaka = 71. Üreteç uygulama dosyasına yazmaz, gerçek veri yok.
- Sonuç: 71/71 vaka kalemde ≤ 0,005, netde ≤ 0,06 farkla eşit; kural testleriyle 78/78.
- **Mevcut altyapı kullanılır, yeniden yazılmaz:** ürün maliyeti `product_variants.purchase_cost` (RPT-02, #103/#105,
  `catalog/variant-costs.service.ts`), satış fiyatı `variant_prices` (CAT-05), sipariş tutarları `orders`/`order_items`
  (ORD-01, ORD servis arayüzü), iadeler `order_returns` (SHP-01).
- **Eksik:** varyantta desi alanı yok (kargo baremi için gerekli). Adım 2'de `product_variants.desi NUMERIC(8,2) NULL`
  önerilir (null = 0 desi; eski motorla aynı). Komisyon tablosu ve profil şeması da adım 2'dir (migration: izole prova +
  dev DB için kullanıcı onayı).

## 7. PRF-02 bağımlılıkları (2026-12-10)

| Bağımlılık | Durum | Not |
|---|---|---|
| PRF-01 adım 1 (motor) | Bu PR | Saf hesap |
| PRF-01 adım 2 (profil, komisyon, desi şeması) | Bekliyor | Migration; dev DB için kullanıcı onayı |
| SHP-01 iade/iptal | DONE-MERGED | Sipariş bazlı hesapta gerçekleşen iade `order_returns`'tan (servis arayüzüyle) |
| ORD-01 sipariş tutarları | DONE-MERGED | `orders.shipping_total`, `order_items.unit_price` (kanalın bildirdiği, KDV dahil) |
| Gerçekleşen komisyon/kargo kesintisi | Yok | Trendyol sipariş API'si komisyon vermez; gerçek kesinti hakediş (STL-01/02) ile gelir. O zamana dek sipariş kârı profil/kategori oranıyla **tahmini** gösterilir |
| Satış anındaki alış maliyeti | Yok | `purchase_cost` güncel maliyettir, tarihsel COGS değil; geçmiş siparişte bu fark etiketlenir |
