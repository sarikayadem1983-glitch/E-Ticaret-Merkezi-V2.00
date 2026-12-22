# e-Fatura ortak motoru (EFT-01…05) — hazırlık

Tarih: 2026-12-07. Durum: **çekirdek aktarıldı** (`backend/src/e-invoice/engine/`, §4 adım 2; servis/şema yok). Plan onayı: `docs/roadmap/LEGACY_REUSE_PLAN.md` (kullanıcı onayı
2026-12-07). Görevler: `TASK_REGISTER.md` EFT-01…05.

## 1. Sınırlar

- **Bağımsız FaturaKes uygulaması korunur.** `~/Documents/Varsayılan Proje/FaturaKes` dosyalarına yazılmaz; yalnızca
  `lib/` ve `test/` okunur. `data/`, `yedekler/`, `veri/`, `tools/gizli/`, `.env`, `%APPDATA%\FaturaKes\anahtar.bin`
  okunmaz, kopyalanmaz. Müşteri verisi ve kimlik bilgisi taşınmaz.
- Kod **kopyalanıp TypeScript'e uyarlanır**; ortak npm paketi şimdi yapılmaz (FaturaKes müşteri paketini etkiler).
- `e-invoice` modülü diğer modüllerin tablosuna erişmez. Sipariş verisi ORD servis arayüzünden, iade SHP-01
  servis arayüzünden, kanal iletimi `ChannelAdapter` üzerinden alınır.
- Prod'a, DNS'e, entegratör canlı hesabına dokunulmaz. Canlı entegratör çağrısı `SYNC_LIVE_CALLS` benzeri ayrı bir
  bayrakla (`EINVOICE_LIVE_CALLS=false` varsayılan) ve kullanıcı onayıyla açılır.

## 2. Kaynak parmak izi (aktarımın taban sürümü)

FaturaKes `package.json` sürümü `1.0.0`; git deposu yok. SHA-256 ilk 12 karakter (2026-12-07):

| Dosya | SHA-256 | V2 hedefi |
|---|---|---|
| `lib/invoice.js` | `f207a6ab9d2e` | `engine/invoice-calc.ts` |
| `lib/ubl.js` | `d4a31c9a06f5` | `engine/ubl-builder.ts` |
| `lib/issuance.js` | `fdf965eb5f57` | `engine/issuance-state.ts` |
| `lib/efaturam.js` | `8fb8024b828b` (2026-12-07 öğleden sonra; ilk ölçüm `5eceb3408e62`, FaturaKes'te önek/ETTN düzeltmesi) | `providers/trendyol-efaturam.provider.ts` |
| `lib/mpsend.js` | `b4aea1c61398` | EFT-04, kanal adaptörü (`sendInvoiceLink`) |

FaturaKes'te bu dosyalardan birinde hata düzeltilirse yeni özet bu tabloya yazılır ve düzeltme V2'ye elle taşınır.

## 3. Modül yapısı (öneri)

```
backend/src/e-invoice/
  engine/                 # saf, I/O yok, Decimal; FaturaKes çekirdeğinin TS uyarlaması
    invoice-calc.ts       # normalizeVatRate, computeInvoiceLines, round (ROUND_HALF_UP, satır bazında)
    ubl-builder.ts        # UBL-TR 1.2 XML (xmlEscape, taraf, vergi grupları, satırlar)
    issuance-state.ts     # sending → succeeded | failed | unknown; kesin ret (4xx) ayrımı
  providers/
    e-invoice-provider.ts # arayüz: taxpayerLookup, issue, status, cancel
    trendyol-efaturam.provider.ts
    fake.provider.ts      # test ve dev
  e-invoice.service.ts    # tenant + firma kapsamı, audit, kuyruk (EFT-02)
```

Bellek içi kilit (`issuance.js` `_locks`) **aktarılmaz**: çift gönderim DB'de `(tenant_id, order_id)` tekil kısıtı ve
satır kilidiyle engellenir (EFT-02 migration'ı, CRITICAL prova).

## 4. Aktarım sırası

1. **EFT-00 (hazırlık, bu belge):** spec, parmak izi, altın test listesi. Kod yok.
2. **Yapıldı (2026-12-07, `feature/eft-engine-core`):** `engine/invoice-calc.ts`, `ubl-builder.ts`,
   `issuance-state.ts` + `engine.golden.spec.ts` (FaturaKes `test/invoice`, `test/ubl`, `test/issuance` örnekleri,
   sahte veri; 29 test). Taban: §2 özetleri (yeniden ölçüldü, değişmedi). Bellek kilidi ve `protectMany`
   aktarılmadı; durum fonksiyonları girdiyi değiştirmez, yeni durum döner. `createFromOrder`/numara/UUID üretimi
   EFT-02 servisine kalır. Dış bağımlılık yok → entegratör sözleşmesi beklenmeden yapılabilir. Mod: STANDARD
   (şema/kimlik bilgisi yok).
3. EFT-01 adaptör + kimlik bilgisi şifreleme (CRITICAL) — entegratör sözleşmesi ve test hesabı gerekir.
4. EFT-02 şema + migration + kuyruk (CRITICAL, prova + dev DB onayı).

## 5. Float → Decimal kuralı

FaturaKes `round2(n)` JS `Number` ile yuvarlar. V2'de tüm tutarlar `Prisma.Decimal`; yuvarlama `ROUND_HALF_UP`,
satır bazında, sonra toplam. Altın testlerde FaturaKes ile fark çıkmadı (2026-12-07). Fark çıkarsa örnek ve kural bu bölüme yazılır; FaturaKes davranışı
değiştirilmez.

## 6. Açık kararlar (kullanıcı)

- İlk entegratör: Trendyol e-Faturam (FaturaKes'te kullanımda) — sözleşme/test hesabı durumu.
- e-Faturam IP kısıtı: prod `app-1` çıkış IPv4'ü portala tanımlanacak (sunucu satın alındıktan sonra).

## 7. Bağımsız inceleme sonrası kabul edilen farklar (2026-12-07, PR #161)

FaturaKes davranışı değiştirilmedi; V2 bilinçli olarak şu noktalarda ayrılır:

- **%1 KDV:** FaturaKes `0 < x ≤ 1` değerini kesir sayıp `1` → `%100` yapıyordu. V2'de yalnız `0 < x < 1` kesirdir.
- **Boş/null oran:** FaturaKes %0 sayıyordu; V2 firma varsayılan oranına düşer.
- **NaN/Infinity/≥1e12:** 0 sayılır; UBL'e `NaN` yazılmaz. Para birimi `^[A-Z]{3}$` dışında reddedilir.
- **Yuvarlama:** Decimal half-up kesindir; FaturaKes float'ta `.xx5` sınırında ~%3 örnekte 1 kuruş aşağı yuvarlıyordu
  (ör. 47.01 / 1.2 → V2 net 39.18, FaturaKes 39.17). Brüt her zaman aynı.
- **İndirim dağıtımı:** pay aşağı yuvarlanır, kalan kuruş sondan başa satır brütünü aşmadan dağıtılır; pay negatif olmaz,
  paylar toplamı = indirim (FaturaKes'te son satır negatif olabiliyordu).
- **Durum makinesi:** 408/425 belirsiz (`unknown`); sonuç yalnız `sending` durumuna yazılır; iptal edilmiş fatura
  gönderilemez; açılış kurtarması yalnız `startedAt` üzerinden 10 dk geçmiş `sending` kayıtlarını işaretler.
- **EFT-02 engelleyici gereksinim:** motor karşılıklı dışlama sağlamaz. Gönderim başlangıcı atomik koşullu UPDATE
  (`issue_state NOT IN ('sending','unknown','sent')`) ve `(tenant_id, order_id)` tekil kısıtıyla yazılmalı.

## 8. EFT-01 adaptörü (2026-12-07, PR #161)

`providers/e-invoice-provider.ts` (arayüz, `ProviderError`), `trendyol-efaturam.provider.ts` (FaturaKes `efaturam.js`
uyarlaması), `fake.provider.ts`. Farklar: global oturum yok (örnek başına önbellek), `fetch` enjekte, kuruş çevrimi
Decimal, **canlı ortam yalnız `allowLive: true` ile** (varsayılan kapalı; `EINVOICE_LIVE_CALLS` + kullanıcı onayı).
Testler sahte `fetch` ile (ağ yok, gerçek fatura yok). Kalan EFT-01 işi: kimlik bilgisinin şifreli saklanması
(CRITICAL), Nest modülüne bağlama, stage test hesabıyla bağlantı denemesi (sözleşme + IP tanımı gerekir).

## 9. İptal ve iade faturası (EFT-03, 2026-12-10)

- **e-Arşiv:** 7 gün (İstanbul takvim günü) içinde `POST /e-invoices/:id/cancel`; önce satırda iptal kilidi (`cancelReason`) alınır, sonra entegratör çağrılır.
  - Kesin ret (`ProviderError` `phase: 'prepare'` veya 4xx): kilit bırakılır, fatura geçerli kalır.
  - Belirsiz sonuç (zaman aşımı, 5xx, ağ): kilit korunur; iade faturası açılamaz. Kullanıcı portalı kontrol edip `POST /e-invoices/:id/cancel/resolve` ile `cancelled` veya `active` işler. Böylece iptal edilmiş olabilecek faturaya iade faturası kesilmez ve fatura takılı kalmaz.
- **e-Fatura:** iptal alıcı onayı gerektirir (TTK m. 21/2: 8 gün alıcının itiraz süresi). Sistem otomatik iptal etmez (422 `EINVOICE_CANCEL_MANUAL_REQUIRED`; adaptör de `phase: 'prepare'` ile reddeder). Portalda yapılan iptal `/cancel/resolve` `{ result: 'cancelled', reason }` ile kaydedilir.
- **Canlı iptal ayrı bayrakla:** `EINVOICE_LIVE_CANCEL` (varsayılan kapalı; `EINVOICE_LIVE_CALLS` tek başına açmaz). Kapalıyken canlı hesapta `/cancel` 422 `EINVOICE_CANCEL_LIVE_DISABLED`; iptal portaldan yapılır ve `/cancel/resolve` `{ result: 'cancelled', reason }` ile kaydedilir. Açmadan önce: e-Faturam e-Arşiv iptal ucu (`/api/invoice/documents/earchive/cancel`) stage'de doğrulanmalı ve adaptör yanıt gövdesinde açık başarı işaretini kontrol etmeli (şu an her 2xx "iptal edildi" sayılır).
- **Süren iptal:** kilit alındıktan sonra 2 dk (`CANCEL_CLAIM_GRACE_MS`, giriş + iptal 30'ar sn zaman aşımından uzun) `/cancel/resolve` 409 `EINVOICE_CANCEL_IN_PROGRESS`. Entegratör iptali kabul ettiği sırada yerel durum değiştiyse (sonuç işlendi veya iade faturası açıldı) güncelleme geri alınır, 409 `EINVOICE_CANCEL_STATE_CHANGED` ve audit kaydı.
- **Kimlik bilgisi/hesap hatası** kilit alınmadan önce yakalanır (ör. 422 `EINVOICE_ACCOUNT_INACTIVE`); belirsiz sayılmaz.
- **Kota ve hesap modu:** aylık kota kararı gönderimden önce okunan hesap moduna göre verilir. Kimlik bilgisi okunduğunda mod değişmişse (test/canlı) fatura gönderilmez: 409 `EINVOICE_ACCOUNT_MODE_CHANGED`, durum `failed`, ayrılmış kota geri verilir, yeniden denenebilir. Her denemenin modu `issueMode` alanına yazılır: test denemesi, hesap sonradan canlıya alınsa da `/resolve` ile kesilmiş sayılamaz (409 `EINVOICE_STATE`); canlı deneme, hesap teste alınsa da işaretlenebilir. Modu ve kota ayı kaydedilmemiş eski belirsiz bir fatura `/resolve` ile `sent` işaretlenirse gönderim ayının kullanımına (`consumed` ve `used`) bir eklenir; fatura zaten kesildiği için plan sınırı bunu engellemez.
- **Canlı iade faturası ayrı bayrakla:** `EINVOICE_LIVE_CREDIT_NOTE` (varsayılan kapalı); kapalıyken canlı hesapta IADE `/issue` 422 `EINVOICE_CREDIT_NOTE_LIVE_DISABLED`. Açmadan önce: UBL-TR IADE için zorunlu orijinal fatura referansı (BillingReference: fatura no + tarih) `IssueRequest` ve e-Faturam yüküne eklenmeli ve muhasebe teyidi alınmalı.
- **Muhasebe teyidi bekliyor:** nihai tüketici iadesinde satıcının `IADE` tipli e-Arşiv düzenlemesi ve e-Fatura mükellefi alıcıda iade faturasını kimin keseceği mali müşavirle teyit edilecek; o zamana kadar iade faturası canlıda kesilmez.

