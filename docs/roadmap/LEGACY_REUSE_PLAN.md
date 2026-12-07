# Eski Projelerden Yeniden Kullanım Planı (LEGACY_REUSE_PLAN)

Tarih: 2026-12-06. Durum: **onaylandı (kullanıcı, 2026-12-07)**. Görev ID'leri `TASK_REGISTER.md` ile aynıdır; yeni
öneriler "öneri" olarak işaretlidir ve onaylanmadan kayda eklenmez.

## 0. Kurallar (kullanıcı kararı)

- **Bağımsız FaturaKes uygulaması korunur.** Hiçbir dosyası değiştirilmez, taşınmaz, silinmez. V2'ye alınan
  kod **kopyalanıp TypeScript'e uyarlanır**; FaturaKes'in kendi sürüm döngüsü ve müşteri paketleri etkilenmez.
- **Müşteri verisi ve API anahtarı taşınmaz.** `data/`, `yedekler/`, `veri/`, `localStorage` kayıtları,
  `%APPDATA%\FaturaKes\anahtar.bin`, `tools/gizli/` ve `.env` dosyaları okunmaz, kopyalanmaz. Yalnızca kaynak kod
  ve test dosyaları (sahte verili) kullanılır. Müşteriler V2'de kimlik bilgilerini yeniden girer (INT-01 şifreleme).
- **Prod'a dokunulmaz.** Bu plan yalnızca kod aktarımını tanımlar.
- Aktarılan her parça V2 kurallarına uyar: tenant + firma kapsamı, `decimal` tutarlar (float yok), audit kaydı,
  modüller arası doğrudan tablo erişimi yok, kimlik bilgisi `ChannelAdapter`/INT-01 şifrelemesiyle.

## 1. İncelenen kaynaklar

| Kaynak | Konum | Teknoloji | Büyüklük | Test |
|---|---|---|---|---|
| FaturaKes | `~/Documents/Varsayılan Proje/FaturaKes` | Node 18+ CommonJS, bağımlılıksız, JSON dosya deposu, tek kullanıcı/yerel | `lib/` 19 dosya, 4.084 satır | `node --test`: **69/69 geçti** (2026-12-06) |
| Kâr/Zarar Hesabı | `~/Yeni klasör/kar-zarar-hesabi` (2026-12-07 düzeltildi; aktarım planı `docs/PROFIT_ENGINE.md`) | Tek dosya `index.html` (~7.200 satır JS) + PowerShell sunucu, `localStorage` | `hesapla()` ~60 satır, gider profilleri, kargo baremi | PowerShell testleri (`testler/calistir.ps1`, sahte Trendyol) |
| Buybox Takip | `~/Yeni Nesil E-Ticaret/buybox-takip` | Tek `index.html` (17 KB) + `sunucu.ps1` (58 satır, Amazon proxy) | `onerilen()`, `sahipBenMi()`, `amzIlkTeklif()` | Yok |
| Diğer (Ürün Listeleme, Toplu Ürün, Soru-Cevap…) | `~/Yeni Nesil E-Ticaret`, `~/Urun-Listeleme` | PowerShell + HTML | — | Bu planın kapsamı dışı |

## 2. Kod → görev eşlemesi

Değerlendirme: **A** = mantık doğrudan uyarlanır (saf fonksiyon, testli), **B** = akış/alan bilgisi
uyarlanır, kod yeniden yazılır, **C** = kullanılmaz (V2'de karşılığı var veya mimariye uymuyor).

### 2.1 FaturaKes

| Dosya | İçerik | Değer | Hedef görev |
|---|---|---|---|
| `lib/invoice.js` (330) | Satır hesaplama, KDV oranı normalizasyonu, yuvarlama, mükellef profili (e-Fatura/e-Arşiv), not metni | **A** (float → `Decimal`) | EFT-02 |
| `lib/ubl.js` (174) | UBL-TR 1.2 XML üretimi (taraf, vergi grupları, satırlar) | **A** | EFT-01 (çıktı biçimi), EFT-02, EFT-05 (XML dışa aktarım) |
| `lib/issuance.js` (136) | Çift gönderim kilidi, `sending/unknown/failed/succeeded` durum makinesi, kesin ret ayrımı (4xx), kesintide kurtarma | **A** (bellek kilidi → DB tekil kısıt + satır kilidi) | EFT-02 (çift fatura kabul kriteri) |
| `lib/efaturam.js` (275) | Trendyol e-Faturam istemcisi: giriş, mükellef sorgusu (alias), kuruş tutar, gönderim | **A** (ilk entegratör adaptörü) | EFT-01, EFT-02 |
| `lib/gib.js` (294) | GİB e-Arşiv Portal: giriş → taslak → SMS → imza | **B** (SMS onayı insan etkileşimi; SaaS'ta yalnızca "taslak oluştur" + kullanıcı onayı) | EFT-01 (ikinci adaptör, isteğe bağlı) |
| `lib/mpsend.js` (67) | Fatura linkini Trendyol'a iletme (`sendInvoiceLink`, paket kimliği bulma) | **A** | EFT-04 |
| `lib/teknosa.js` (150) | Mirakl OR11 sipariş okuma, sipariş dönüştürme | **B** | Yeni öneri: INT-TKN-01 (Teknosa/Mirakl); kayıtta yok |
| `lib/mpfetch.js` (424), `lib/marketplaces.js` (224), `lib/mpcheck.js` (118) | HB, Temu, Pazarama, N11, Amazon sipariş çekme ve bağlantı testleri (toleranslı alan okuma) | **B** (alan eşlemeleri ve hata mesajları) | INT-HB-03, INT-TEMU-03, INT-PZR-03, INT-N11-03, INT-AMZ-03 (sipariş eşleme kısmı) |
| `lib/csv.js` (562) | Pazaryeri CSV/Excel sipariş içe aktarma, ayraç/başlık algılama, hazır şablonlar | **A** | ORD-04 (manuel/toplu sipariş girişi) |
| `lib/printpage.js` (215) | Fatura yazdırma HTML'i | **B** | EFT-02 (PDF görünümü) |
| `lib/secrets.js`, `auth.js`, `store.js`, `license.js`, `subscription.js`, `backup.js`, `update.js` | Yerel şifreleme, kullanıcı, JSON depo, lisans, yedek, güncelleme | **C** | V2'de karşılığı var: INT-01, AUTH/USR, Prisma, SUB-02, yedekleme |
| `test/*.test.js` (13 dosya, 69 test) | invoice, ubl, issuance, gib, fatura-guvenligi, csv vd. | **A** (altın örnek) | EFT-01/02/03 testlerine sahte verili örnek olarak aktarılır |

### 2.2 Kâr/Zarar Hesabı

| Parça | Değer | Hedef görev |
|---|---|---|
| `hesapla(sku, liste)`: komisyon, ödeme komisyonu, işlem bedeli, desi kargo baremi, düşük tutar ek ücreti, beklenen iade/ceza, paketleme, depolama, reklam, alış → net kâr, marj | **A** (float → `Decimal`, `durum` global → servis girdisi) | PRF-02 |
| Gider profili modeli (`varsayilanProfil`, `giderProfilleri[pazaryeri]`, ürün bazlı "özel" geçersiz kılmalar), kargo baremleri, kategori komisyon sözlüğü | **A** (veri modeli) | PRF-01 |
| Hedef kâr kuralı (`%minKarOrani`, `hedefFiyat`, yalnızca altındakileri yükselt) | **A** | Yeni öneri: PRC-02 (fiyat önerisi) |
| Rapor (`raporVerisi`), kalem dökümü arayüzü | **B** | PRF-03 |
| Sipariş/iade/etiket/fatura/soru akışları, pazaryeri proxy'leri | **C** (V2'de ORD/SHP/INT var) | — |
| `veri/*.json`, `localStorage` | **Taşınmaz** | — |

### 2.3 Buybox Takip

| Parça | Değer | Hedef görev |
|---|---|---|
| `onerilen(u)`: buybox fiyatı benim fiyatımdan düşük ve tabanın üstündeyse `max(taban, buybox − 0,01)` | **A** (para birimi adımı `Decimal`) | Yeni öneri: PRC-02 |
| `sahipBenMi(u)`: buybox sahibinin satıcı kimliğiyle karşılaştırılması | **A** | Yeni öneri: PRC-01 |
| `amzIlkTeklif(veri)`: SP-API teklif yanıtından ilk teklifi bulma | **B** | INT-AMZ-02 / PRC-01 |
| `sunucu.ps1` Amazon proxy'si, tarayıcıda saklanan kimlik | **C** (kimlik INT-01'de şifreli, istek sunucu tarafında) | — |

## 3. FaturaKes ortak motoru → EFT-01…05 entegrasyon planı

**Yaklaşım:** V2'de `backend/src/e-invoice/` modülü. FaturaKes'in saf çekirdeği (`invoice`, `ubl`, `issuance`,
`efaturam`, `mpsend`) TypeScript'e çevrilip `e-invoice/engine/` altına konur. Bağımsız FaturaKes aynı kalır.
İki kod tabanı ayrıldığında hata düzeltmeleri elle taşınır. Ortak npm paketi ileride (EFT-02 kararlı olunca)
ayrıca değerlendirilir. Şimdi yapılmaz, çünkü FaturaKes müşteri paketini etkiler.

| Görev | FaturaKes'ten gelen | V2'de yeni yazılan | Bağımlılık / dış bekleme |
|---|---|---|---|
| **EFT-01** Adaptör soyutlaması + ilk entegratör | `efaturam.js` istemcisi → `TrendyolEfaturamProvider`; `ubl.js` → `UblBuilder`; `gib.js` akışı ikinci adaptör taslağı | `EInvoiceProvider` arayüzü (`taxpayerLookup`, `issue`, `status`, `cancel`); kimlik bilgisi INT-01 envelope şifrelemesi; tenant/firma kapsamı; sabit çıkış IPv4 gereksinimi (e-Faturam IP kısıtı → prod `app-1` IP'si portala tanımlanır) | INT-01, ORD-02 (DONE). Sözleşme + test hesabı gerekir (dış bekleme) |
| **EFT-02** Siparişten fatura | `invoice.js` satır/KDV hesabı (Decimal), `issuance.js` durum makinesi, `printpage.js` görünüm, `invoice/ubl/issuance/fatura-guvenligi` testleri altın örnek | `invoices` + `invoice_lines` şeması (migration, CRITICAL prova), `(tenant_id, order_id)` tekil kısıtı ile çift fatura engeli, `unknown` durumunda yeniden gönderim yasağı + kullanıcı çözümü, seri/numara, audit, BullMQ işi | EFT-01. Migration provası + dev DB onayı |
| **EFT-03** İptal ve iade faturası | `issuance.js` ret/belirsiz ayrımı; UBL iade faturası tipi (`IADE`) `ubl.js` genişletmesi | Yasal süre kuralı (e-Arşiv iptal penceresi), iade kalemi SHP-01 bağı | EFT-02, SHP-01 |
| **EFT-04** Pazaryerine iletme | `mpsend.js` (Trendyol `sendInvoiceLink`, paket kimliği) | Kalıcı fatura URL'i (signed değil, IMG-02 benzeri kalıcı HTTPS), HB karşılığı | EFT-02, INT-TY-03 (DONE) |
| **EFT-05** Muhasebe dışa aktarımı | `ubl.js` (UBL-TR XML zaten bir dışa aktarım biçimi), `csv.js` yazım yardımcıları | Logo/Mikro/Paraşüt şablonları | EFT-02 |

Ortak kabul: FaturaKes `test/` altındaki sahte verili örnekler V2 testlerinde **aynı tutarları** üretmeli (altın test).
Fark varsa float → Decimal yuvarlamasından kaynaklandığı belgelenir.

## 4. Buybox ve kâr-zarar aktarım planı

### 4.1 Kâr-zarar (PRF-01…03)

1. **PRF-01**: `cost_profiles` (tenant + firma + kanal), `shipping_brackets` (desi → tutar), ürün/listeleme
   bazlı geçersiz kılma alanları; kategori komisyon tablosu. Kâr/Zarar `varsayilanProfil()` alanları birebir
   alan listesi olarak kullanılır (kargo varsayılanı 110 TL dahil; tenant ayarı olur).
2. **PRF-02**: `ProfitCalculator` saf servis = `hesapla()` uyarlaması (Decimal). Sipariş bazlı hesap için
   gerçekleşen sipariş tutarları ORD'den, iade/iptal SHP-01'den okunur (servis arayüzüyle, tablo erişimi yok).
   Eski uygulamadan üretilen **sahte** örnek ürünlerle "elle hesapla birebir" kabul testi.
3. **PRF-03**: kalem dökümü (`kalemler[]`) aynı sırayla UI'da; rapor ürün/kanal/dönem.

### 4.2 Buybox (yeni öneri görevleri; kayda eklenmesi onay bekler)

| Öneri ID | Görev | Kaynak | Bağımlılık | Tahmin |
|---|---|---|---|---|
| PRC-01 | Buybox/rakip fiyat izleme: kanal adaptöründen teklif okuma (Amazon SP-API `getItemOffers`, Trendyol buybox servisi varsa), sahiplik tespiti, geçmiş tablosu | `sahipBenMi`, `amzIlkTeklif` | INT-AMZ-02 / INT-TY-02, INT-01 | 4 |
| PRC-02 | Fiyat önerisi: taban fiyat (PRF-02 kâr eşiği ile), buybox − bir adım, hedef kâr oranı; yalnızca öneri, otomatik gönderim yok | `onerilen`, hedef kâr kuralı | PRC-01, PRF-02 | 2 |
| PRC-03 | (Sürüm C) Onaylı otomatik fiyat güncelleme, kural başına üst/alt sınır, audit | — | PRC-02, INT-TY-02 | 3 |

## 5. Güncellenen iş süreleri (iş günü)

Yöntem: mevcut tahminden, aktarılan parçanın kapsadığı iş (mantık + testler) düşülür. Spec, V2 şeması,
migration provası, tenant izolasyonu, inceleme ve dış bekleme **düşülmez**.

| Görev | Eski tahmin | Yeni tahmin | Kazanç | Gerekçe |
|---|---|---|---|---|
| EFT-01 | 4 | 3 | 1 | e-Faturam istemcisi + UBL hazır; arayüz, şifreleme, IP kısıtı yeni |
| EFT-02 | 5 | 3,5 | 1,5 | KDV/satır hesabı, çift gönderim durum makinesi ve testleri hazır; şema + migration + kuyruk yeni |
| EFT-03 | 3 | 2,5 | 0,5 | Ret/belirsiz ayrımı hazır; yasal süre ve iade akışı yeni |
| EFT-04 | 2 | 1 | 1 | Trendyol gönderimi hazır |
| EFT-05 | 4 | 3 | 1 | UBL-TR XML hazır |
| PRF-01 | 3 | 2,5 | 0,5 | Alan modeli hazır |
| PRF-02 | 4 | 2,5 | 1,5 | Hesap formülü hazır ve kullanımda doğrulanmış |
| PRF-03 | 3 | 2,5 | 0,5 | Kalem dökümü tasarımı hazır |
| ORD-04 | 2 | 1,5 | 0,5 | CSV ayrıştırıcı ve şablonlar hazır |
| **Toplam (mevcut görevler)** | **30** | **22** | **8** | ≈ %27 |
| PRC-01…03 (yeni öneri) | — | 9 | — | Kaynak mantık küçük; değer çoğunlukla kanal API'sinde |

Not: `TASK_REGISTER.md` tahminleri 2026-12-07'de bu tabloya göre güncellendi. PRC-01…03 öneri olarak kalır (kayda ayrıca onayla eklenir).

## 6. Riskler

| Risk | Önlem |
|---|---|
| Kod ayrışması (FaturaKes ↔ V2) | Aktarım commit'inde FaturaKes sürümü/dosya özeti not edilir; hata düzeltmesi iki tarafa elle |
| Float → Decimal farkı | Altın testlerde fark çıkarsa kural belgelenir (yuvarlama `ROUND_HALF_UP`, satır bazında) |
| e-Faturam IP kısıtı | Prod çıkış IPv4'ü (app-1) portalda tanımlanmalı; staging'den test için ayrı IP gerekebilir |
| GİB portal SMS akışı SaaS'a uygun değil | Yalnızca taslak + kullanıcı onayı; imza özel entegratörde |
| Gizli veri sızıntısı | Aktarımda yalnızca `lib/` ve `test/` okunur; `data/`, `yedekler/`, `tools/gizli/` hariç tutulur, PR'da `git diff` kontrolü |
| Lisans/sahiplik | Kaynaklar aynı sahibin; üçüncü taraf kod yok (FaturaKes bağımlılıksız) |

## 7. Sıradaki adımlar (onay sonrası)

1. Bu planın onayı → `TASK_REGISTER.md` tahmin güncellemesi ve PRC-01…03 / INT-TKN-01 öneri satırları.
2. Hazırlık başladı: `docs/E_INVOICE_ENGINE.md` (kaynak parmak izi, modül yapısı, aktarım sırası). EFT-01 başlangıcı: entegratör sözleşmesi ve test hesabı (dış bekleme) netleşince.
3. PRF-01/02, dış bağımlılığı olmadığı için EFT'den önce başlayabilir.
