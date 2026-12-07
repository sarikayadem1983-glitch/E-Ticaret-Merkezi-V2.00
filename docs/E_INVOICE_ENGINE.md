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
| `lib/efaturam.js` | `5eceb3408e62` | `providers/trendyol-efaturam.provider.ts` |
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
