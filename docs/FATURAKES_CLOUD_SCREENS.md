# FaturaKes Cloud — sipariş ve fatura ekranları geliştirme planı (FKC-02)

Tarih: 2026-12-07. Durum: **plan** (kod yok). Üst belge: `docs/FATURAKES_CLOUD.md`. Görev: FKC-02 (STANDARD).
Bağımlılıklar: EFT-02 (PR #164), FKC-01 (PR #163). Gerçek fatura kesilmez; geliştirme ve E2E sahte sağlayıcıyla.

## 1. Kapsam

Masaüstü FaturaKes akışlarının web karşılığı. Kesilen fatura firmanın tüm kullanıcılarına her cihazdan görünür;
çift kesim engeli backend'dedir (veritabanı kısıtı + koşullu UPDATE), ekran yalnızca durumu gösterir.

| # | Ekran | Yol (Next.js App Router) | Masaüstü karşılığı |
|---|---|---|---|
| E1 | Faturası kesilmemiş siparişler | `/invoices/pending` | Sipariş listesi + "faturası yok" filtresi |
| E2 | Fatura taslağı ve onay (tekil) | `/invoices/[id]` | Taslak önizleme, "Kes" |
| E3 | Toplu taslak ve toplu gönderim | `/invoices/pending` (seçim + yan panel) | Toplu kesim |
| E4 | Kesilen faturalar ve durumları | `/invoices` | Fatura geçmişi |
| E5 | Sonucu belirsiz faturalar | `/invoices?state=unknown` + E2 içinde çözüm kutusu | Portal kontrolü |
| E6 | Entegratör ayarları | `/companies/[id]/e-invoice` | Ayarlar > Entegratör |

Kullanıcı yönetimi mevcut `/users` ekranıyla yapılır (yeni ekran yok).

## 2. Ekran ayrıntıları

**E1 Faturası kesilmemiş siparişler.** Firma seçici, tarih aralığı, kanal (Trendyol/HB/Pazarama/Temu/manuel),
arama (sipariş no). Sütunlar: sipariş no, kanal, tarih, alıcı (maskeli ad), tutar, uyarı rozetleri (alıcı vergi/TC
eksik, para birimi TRY değil, iptal edilmiş). Satır eylemi "Taslak oluştur"; çoklu seçim E3'ü açar. Sayfalı
(cursor), 50 satır.

**E2 Taslak ve onay.** Satırlar (ad, SKU, adet, birim fiyat, KDV oranı, tutar), kargo ve indirim satırları,
toplamlar (net/KDV/brüt) backend'in hesapladığı değerlerden gösterilir; ekranda tutar hesaplanmaz. Alıcı ve satıcı
özeti (doğrulama hataları alan bazında). Profil seçimi (e-Arşiv / Ticari e-Fatura). "Kes" düğmesi:
- Hesap test modundaysa düğme "Test gönderimi" yazar ve sayfada kalıcı "TEST — yasal fatura değil" bandı görünür.
- Gönderim sürerken düğme kilitli; çift tık ve ikinci sekme backend'de 409 alır, ekran "Gönderiliyor" durumunu
  sorgulayıp (polling, 2 sn) gösterir.
- `EINVOICE_OUTCOME_UNKNOWN` → E5 çözüm kutusu; `EINVOICE_REJECTED` → hata metni + "Tekrar dene".
- Taslak iptali (yeni uç, §3) — yalnızca gönderilmemiş taslakta.

**E3 Toplu.** Seçili siparişler için sırayla taslak oluşturma, sonra onay listesi ve "Hepsini kes". İstemci
paralel gönderim yapmaz: backend toplu işi kuyruğa alır (§3), ekran ilerlemeyi gösterir (n/N, başarısız/belirsiz
sayısı). Sayfa kapansa da iş sürer; dönünce durum görünür.

**E4 Kesilen faturalar.** Filtre: durum (taslak, gönderiliyor, kesildi, test, başarısız, belirsiz, iptal),
tarih, kanal, mod (test/canlı). Sütunlar: fatura no (entegratör), ETTN, sipariş no, tür (e-Arşiv/e-Fatura), tutar,
durum rozeti, kesen kullanıcı, tarih. Satırdan E2 (salt okunur). CSV dışa aktarma (EFT-05 öncesi basit liste).

**E5 Belirsiz sonuç.** Açıklama: "Entegratör portalında bu ETTN'i arayın." Seçenekler: "Portalda kesilmiş"
(portal fatura no zorunlu; yalnızca canlı hesapta etkin) / "Portalda yok" (yeniden gönderilebilir hale gelir).
ETTN kopyalama düğmesi.

**E6 Entegratör ayarları.** Sağlayıcı, mod (test/canlı), e-posta, parola (yalnızca yazılır; maskeli gösterim),
e-Arşiv/e-Fatura seri önekleri, "Bağlantıyı test et". Canlı moda geçiş onay kutusu ister ve sunucuda
`EINVOICE_LIVE_CALLS` kapalıysa uyarı gösterir. Kesilmemiş taslağı olan hesabı silme/pasife alma backend'de 409
döner; ekran nedenini gösterir.

## 3. Backend eksikleri (FKC-02 içinde, e-invoice modülünde)

Modül sınırı: e-invoice modülü `orders` tablosunu doğrudan okumaz; `OrdersService` arayüzü kullanılır.

1. `GET /companies/:companyId/e-invoices/pending-orders` — faturası olmayan siparişler: `OrdersService` sayfalı
   listesi + e-invoice tablosundan o sayfadaki sipariş id'lerinin canlı faturası (anti-join servis içinde).
2. `GET /companies/:companyId/e-invoices` — mevcut uca filtre (durum, tarih, kanal, mod) ve cursor sayfalama
   (bugün `take: 200`).
3. `POST /e-invoices/:id/cancel-draft` — gönderilmemiş taslağı `cancelled` yapar (partial unique'i serbest
   bırakır); `issue_state` `sending`/`unknown` iken 409.
4. `GET /e-invoices/:id/preview` — UBL'den HTML önizleme (`buildUbl` + XSLT ya da sunucu tarafı şablon); gerçek
   gönderim yok.
5. `POST /e-invoices/bulk-issue` — id listesi; kuyruğa alınır (mevcut Queue altyapısı), her fatura tekil `issue`
   kurallarıyla; idempotent iş anahtarı. `GET /e-invoice-jobs/:id` ilerleme.
6. İnceleme bulgusundan kalanlar (PR #164 riskleri): kiracı başına hız sınırı (`issue`, `test-connection`);
   sağlayıcı hata metninin temizlenmesi; taraf anlık görüntüsü (EFT-02b, CRITICAL, ayrı PR).
7. Yetkiler: plan belgesi `einvoice:read`, `einvoice:issue`, `einvoice:settings` öngörüyor; PR #164 tek
   `einvoice:manage` kullanıyor. FKC-02'de üçe bölünür (rol kataloğu + controller), FaturaKes rolleri (ör.
   "Fatura operatörü": read + issue) eklenir. Bu yetki değişikliği olduğu için o adım CRITICAL incelemeye girer.
8. FKC-01 ile birleşme: e-invoice controller'larına `@Products('pazarvision','faturakes')`; siparişler FaturaKes'e
   salt okunur.

## 4. Frontend yapısı

- `src/lib/e-invoice.ts` (tipler, durum → rozet/metin eşlemesi, saf yardımcılar; unit test).
- `src/hooks/e-invoice.ts` (TanStack Query: liste, taslak, gönder, çöz, ayarlar; gönderimden sonra ilgili
  sorguların invalidation'ı; `sending` iken polling).
- `src/components/e-invoice/` (durum rozeti, tutar tablosu, test bandı, belirsiz-sonuç kutusu, toplu ilerleme).
- Navigasyon: `src/lib/navigation.ts`'e "Faturalar" grubu; FKC-03 gelene kadar ürün kapsamı plan yanıtındaki
  `products` alanına göre gösterilir/gizlenir.
- Para gösterimi `src/lib/money.ts`; tarih Europe/Istanbul.

## 5. Test planı

- Backend: yeni uçlar için e2e (sahte sağlayıcı) — pending anti-join doğruluğu, kiracı/firma yalıtımı, taslak
  iptali sonrası yeniden taslak, toplu gönderimde aynı faturanın iki kez işlenmemesi, hız sınırı.
- Frontend unit: durum eşlemesi, test bandı koşulu, hata kodu → mesaj.
- Playwright (sahte sağlayıcı, test modu): E1 → taslak → E2 "Test gönderimi" → E4'te görünür; ikinci sekmeden
  aynı faturaya gönderim 409 ve ekran tutarlı; belirsiz sonuç çözümü; mobil görünüm (E1, E2).
- Gerçek entegratör: yalnızca stage test hesabıyla, ayrı ve kullanıcı onaylı deneme.

## 6. Sıra ve tahmin

| Adım | İş | Mod | Tahmin (gün) |
|---|---|---|---|
| 1 | Backend §3.1–3.3 (pending, filtre/sayfalama, taslak iptali) + e2e | STANDARD | 1 |
| 2 | E6 ayarlar + E1 liste + E2 taslak/onay + E5 | STANDARD | 1,5 |
| 3 | E4 kesilen faturalar + CSV | STANDARD | 0,5 |
| 4 | §3.4 önizleme | STANDARD | 0,5 |
| 5 | §3.5 toplu gönderim (kuyruk) + E3 | STANDARD | 1 |
| 6 | §3.7 yetki bölme + FaturaKes rolleri | CRITICAL | 0,5 |
| 7 | Playwright akışları, mobil | STANDARD | 0,5 |

Toplam ≈ 5,5 gün (görev kaydındaki 5 günlük tahmine yakın). Her adım ayrı PR; adım 6 bağımsız inceleme ister.

## 7. Açık kararlar

- Toplu gönderimde üst sınır (ör. tek seferde 100 fatura) ve FaturaKes plan limitleriyle ilişkisi (FKC-01 limitleri
  yer tutucu).
- Önizleme biçimi: GİB XSLT ile birebir görünüm mü, sade HTML mi.
- Test modundaki faturaların listede varsayılan olarak gizlenmesi.
