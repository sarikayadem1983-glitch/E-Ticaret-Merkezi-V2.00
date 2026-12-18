# SHP-04 — Yazdırılabilir kargo etiketi (kendi şablonumuz)

Mod: CRITICAL (müşteri adı, telefonu, adresi = kişisel veri). Dal: `feature/shp-04-kargo-etiketi`.

## Amaç
Sipariş listesinde / detayında "Kargo etiketi oluştur" denince pazaryerinden gelen müşteri bilgileri ve kargo barkodu çekilir; "Yazdır" denince tek şablonla (100x150 mm) etiket basılır. SHP-02'deki "Kargo etiketi indir" (Trendyol PDF) olduğu gibi kalır; bu görev ek, kendi şablonumuz.

## Etiket şablonu (üstten alta)
1. Rozet: `<KANAL ADI> GÖNDERİSİ` (kutulu, italik kalın) + dikey çizgi + sağda kargo firması adı (`order.cargoProvider`).
2. Çerçeveli ana kutu:
   - Başlık satırı: "Kargo Barkodu" (sol), "Sipariş: <externalOrderNo>" (sağ).
   - Code 128 barkod (SVG) ve altında `trackingNo` metni (kalın, geniş harf aralığı).
   - "Müşteri Adı" kutusu: ad soyad (büyük harf, kalın) + `Tel: <telefon>`.
   - "Teslimat Adresi" kutusu: adres; son satır kalın `<İlçe> / <İL>`.
   - "Ürün Bilgileri" kutusu: her kalem için ürün adı (kalın) ve "Adet" kutusu içinde miktar.
3. Alt satır (ortalı, küçük): `<firma adı> · <kalem sayısı>`.

## Veri akışı ve güvenlik
- Backend: `GET /orders/:id/shipping-label` (yalnız okuma). Gerekli izin: `orders:read` **ve** `customers:pii` (siparişin firması için). Eksikse 403.
- Müşteri verisi `CustomersService` üzerinden alınır (orders modülü customers tablosuna doğrudan girmez). `CustomersService`'e `shippingForLabel(user, customerId)` benzeri bir metot eklenir: şifreyi çözer, `PII_READ` audit yazar (`after: { fields: [...] }` yalnız alan adları, değer yok), değeri loglamaz.
- Yanıt: `{ data: { channel, cargoProvider, trackingNo, externalOrderNo, companyName, customer: { name, phone }, address: { text, district, city }, items: [{ name, quantity }] } }`.
- `Cache-Control: no-store`. Yanıt hiçbir yerde saklanmaz.
- 422 `CARGO_TRACKING_MISSING`: `trackingNo` yok ("pazaryeri henüz kargo takip numarası atamadı; siparişleri yeniden çekin").
- 422 `SHIPPING_ADDRESS_MISSING`: müşteri/adres yok veya anonimleştirilmiş.
- Manuel siparişlerde (`channel = manual`) takip no yoksa aynı 422.
- Tenant: tüm sorgular tenant bağlamında (`TenantPrismaClient`); başka tenant'ın siparişi 404.
- Kişisel veri log, hata mesajı, audit before/after, sync istatistiği ve URL'de bulunmaz. Toplu yazdırmada kimlikler URL'de değil, tek tek istenir (sayfa içinde sırayla `GET`).

## Frontend
- `frontend/src/lib/code128.ts`: bağımlılıksız Code 128 (B alt kümesi, gerekirse C) kodlayıcı; çıktı çubuk genişlikleri dizisi + SVG üretici. Geçersiz karakterde hata. Birim testli (bilinen değerlerle: `PZ00822009437`, sağlama toplamı).
- `frontend/src/components/orders/shipping-label.tsx`: yukarıdaki şablon, saf sunum bileşeni (props = yanıt `data`). Metin taşmasında kısaltma yok; uzun adres küçülmeden satıra sarılır.
- Yazdırma: `@media print` ile `@page { size: 100mm 150mm; margin: 0 }`, her etiket ayrı sayfa, ekran süslerini gizle.
- Giriş noktaları: sipariş listesi satır menüsü "Kargo etiketi oluştur" (tekil) + toplu eylem; sipariş detayındaki `CargoSection` içinde "Etiketi yazdır" düğmesi. Menü, takip no yoksa devre dışı ve neden yazılı.
- Yazdır sayfası `/orders/label?ids=` YOK (kimlik URL'de taşınmaz); onun yerine istemci durumunda (Zustand) seçili sipariş kimlikleri tutulur ve `/orders/print-labels` sayfası bunları sırayla çeker. En çok 50 sipariş.
- Çekilen veri sayfa kapanınca atılır; `localStorage`/`sessionStorage`'a yazılmaz.
- Tüm metinler Türkçe, kontrast ve klavye erişimi bozulmaz.
- BFF: `frontend/src/app/api/bff/[...path]/route.ts` allowlist'ine `orders/:id/shipping-label` (GET) eklenir.

## Kabul testleri
Backend (unit + e2e):
1. `orders:read` + `customers:pii` olan kullanıcı 200 alır; `PII_READ` audit yazılır, audit `after` içinde değer yok.
2. `customers:pii` yok → 403; `orders:read` yok → 403/404; başka tenant → 404.
3. `trackingNo` yok → 422 `CARGO_TRACKING_MISSING`; müşteri yok/anonim → 422 `SHIPPING_ADDRESS_MISSING`.
4. Yanıt `Cache-Control: no-store` içerir; log çıktısında telefon/adres yok.
Frontend:
5. `code128` bilinen vektörlerde doğru modül dizisi; boş/geçersiz girdide hata.
6. `ShippingLabel` render: rozet metni, barkod SVG, ad/telefon/adres/ürün-adet, alt satır görünür.
7. Menü: takip no yoksa devre dışı; BFF allowlist testi.
Doğrulama komutları: backend `npm test`, `npm run test:e2e`; frontend `npm test`, `npm run lint`, `npm run typecheck`.

## Kapsam dışı
Kargo firması API'siyle yeni barkod üretmek (SHP-03), PDF üretimi sunucuda, Trendyol dışı kanalların sipariş çekimi (ertelendi).
