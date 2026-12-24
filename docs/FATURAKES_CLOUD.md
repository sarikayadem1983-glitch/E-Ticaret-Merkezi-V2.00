# FaturaKes Cloud — mimari plan

Tarih: 2026-12-07. Durum: **plan** (kod yok). Kullanıcı kararı 2026-12-07: FaturaKes masaüstü programı olarak
çoğaltılmaz; bulutta, E-Ticaret Merkezi V2 (PazarVision) altyapısında bağımsız abonelik ürünü olarak sunulur.
Görevler: `docs/roadmap/TASK_REGISTER.md` EFT-01…05, FKC-01…04. Motor: `docs/E_INVOICE_ENGINE.md`.

## 1. Neden bulut

Masaüstü kopyalar fatura kaydını paylaşmaz: iki bilgisayarda aynı sipariş iki kez faturalanabilir. Bulutta tek
veritabanı vardır; kesilen fatura firmanın her kullanıcısına, her cihazdan görünür ve çift kesim veritabanı
düzeyinde engellenir (EFT-02).

## 2. Sınırlar

- **Masaüstü FaturaKes korunur.** `~/Documents/Varsayılan Proje/FaturaKes` dosyalarına yazılmaz; mevcut
  müşteriler kullanmaya devam eder. Yeni satış bulut ürünüyle yapılır. Masaüstüne yalnızca hata düzeltmesi gelir.
- **Gerçek fatura kesilmez.** Geliştirme ve testlerde sahte sağlayıcı (`fake.provider.ts`) ya da entegratör test
  hesabı kullanılır. `EINVOICE_LIVE_CALLS=false` varsayılandır; canlı çağrı kullanıcı onayıyla açılır.
- **Prod ve DNS değişikliği yapılmaz.** `faturakes.pazarvision.com.tr` bu belgede yalnızca planlanır.
- Müşteri verisi ve kimlik bilgisi masaüstünden otomatik taşınmaz (bkz. FKC-04).

## 3. Mimari

```
                 pazarvision.com.tr            faturakes.pazarvision.com.tr
                 (PazarVision paneli)          (FaturaKes Cloud paneli)
                         │                               │
                         └──────────── Next.js ──────────┘
                                 (aynı frontend, ürün kapsamı host'tan)
                                          │
                                   NestJS backend (tek)
                ┌──────────────┬──────────┴───────┬────────────────┐
             access/        entitlement        e-invoice/       orders / integrations
         (tenant, kullanıcı,  (ürün aboneliği,   (ortak motor +     (pazaryeri siparişleri,
          rol, RBAC)           FKC-01)           sağlayıcılar,      servis arayüzüyle)
                                                 EFT-01/02)
                                          │
                            PostgreSQL (tenant_id her tabloda) + Redis
```

1. **Ortak e-Fatura motoru.** `backend/src/e-invoice/` tek kod tabanıdır. FaturaKes Cloud ve PazarVision E-Fatura
   modülü aynı servisi çağırır; ayrı kopya yoktur. Hesap, UBL ve durum makinesi `engine/` altında saftır.
2. **Bağımsız ürün.** FaturaKes Cloud aynı tenant/kullanıcı altyapısını kullanır, ama ayrı satılır. Bir firma
   yalnızca FaturaKes'e, yalnızca PazarVision'a ya da ikisine abone olabilir.
3. **Alan adı.** `faturakes.pazarvision.com.tr` aynı frontend'e yönlenir. Frontend host adına göre ürün
   kapsamını seçer: menü, marka ve açılış sayfası yalnızca FaturaKes ekranlarını gösterir. Backend kapsamı
   host'tan değil abonelikten (FKC-01) belirler; host yalnızca görünümdür. Oturum çerezi alt alan adına özeldir.
4. **Çoklu firma, kullanıcı, rol.** Mevcut `access` modülü (tenant, firma, RBAC) kullanılır. Yeni yetkiler:
   `einvoice:read`, `einvoice:issue`, `einvoice:settings`. Entegratör bilgisini yalnızca yönetici rolü değiştirir.
5. **Şifreli entegratör bilgileri (EFT-01).** Her firma kendi entegratör hesabını girer. Parola/anahtar AES-256-GCM
   ile, INT-01'deki kimlik bilgisi saklama düzeniyle şifrelenir; API yanıtında ve loglarda hiç dönmez.
6. **Çift fatura engeli (EFT-02).** `e_invoices` tablosunda `(tenant_id, order_id)` tekil kısıtı (iptal/iade için
   ayrı belge türü). Gönderim, durum `sending`'e koşullu güncelleme ile alınır; `unknown` durumundaki belge yeniden
   gönderilmeden önce entegratörden sorgulanır. Bellek kilidi kullanılmaz.
7. **Ekranlar (FKC-02).** Masaüstü ekranları web'e uyarlanır: sipariş listesi (faturası kesilmemiş), toplu/tekil
   fatura taslağı ve onay, kesilen faturalar ve durumları, firma/entegratör ayarları, kullanıcılar.
8. **Abonelik ve erişim (FKC-01).** SUB-01 plan modeline ürün boyutu eklenir (`product: pazarvision | faturakes`).
   Her istek, tenant'ın ilgili ürüne aktif aboneliği var mı diye guard ile kontrol edilir. Limitler (aylık fatura
   sayısı, kullanıcı, firma) SUB-04 feature gating ile uygulanır. Ödeme SUB-02 (iyzico) üzerinden.

### 3.1 Host kapsamı (FKC-03)

- `FATURAKES_HOSTS` (frontend sunucu ortamı, virgülle ayrılmış; varsayılan `faturakes.pazarvision.com.tr`)
  listesindeki host'lar **FaturaKes görünümünü**, diğer tüm host'lar PazarVision görünümünü açar. Port ve büyük/küçük
  harf yok sayılır. Staging ve yerel deneme için listeye ek host yazılır (örn. `faturakes.localhost`).
- FaturaKes görünümünde: marka "FaturaKes Cloud", sekme başlığı FaturaKes, açılış sayfası `/e-invoices`; menüde
  yalnızca e-Fatura, Firmalar, Kullanıcılar, Paket, Profil. Bu sayfaların dışındaki adresler (`/dashboard`,
  `/products`, `/orders` …) `/e-invoices`'a yönlendirilir.
- Abonelik menüyü daraltır: PazarVision host'unda yalnızca FaturaKes aboneliği olan hesap da FaturaKes menüsünü görür
  (aksi hâlde her sayfa 403 döner).
- Host yalnızca görünümdür; yetkiyi her istekte backend `ProductGuard` abonelikten belirler. Host başlığı sahte
  olabilir, bu bir güvenlik sınırı değildir.
- Oturum çerezi `__Host-tm_sid` (prod) `Domain` taşımaz; her alt alan adının oturumu ayrıdır.
- Ters vekil `Host` başlığını korumalıdır (Caddy `Host {host}`); `X-Forwarded-Host` okunmaz. Vekil Host'u
  `localhost:3000` yaparsa görünüm sessizce PazarVision'a düşer. Önüne önbellek konursa yönlendirmeler `Vary: Host`
  veya `Cache-Control: no-store` taşımalıdır.
- FaturaKes host'u için `deploy/Caddyfile` site bloğu henüz yok; DNS ve prod açılışı bu görevin dışındadır
  (kullanıcı kararı). Blok eklenene kadar `FATURAKES_HOSTS` ve `APP_EXTRA_ORIGINS` prod'da etkisizdir.

### 3.2 Prod açılış planı (Caddy, DNS, TLS, origin) — uygulanmadı

Durum (2026-12-09): yalnız plan. Prod ayarı, DNS kaydı ve `deploy/Caddyfile` değişikliği **yapılmadı**; her adım
kullanıcı onayıyla ayrı uygulanır. Dev doğrulaması `f48d585` (origin 11/11), bkz. `docs/roadmap/PROJECT_STATUS.md`.

**1. Caddy.** `deploy/Caddyfile`'a yeni site bloğu; aynı `frontend:3000`'e gider, backend yine yayınlanmaz:

```caddyfile
{$FATURAKES_DOMAIN:faturakes.pazarvision.com.tr} {
	import common
	reverse_proxy frontend:3000
}
```

- Caddy `reverse_proxy` gelen `Host`'u değiştirmeden iletir; `header_up Host` yazılmaz (yazılırsa görünüm PazarVision'a
  düşer). `X-Forwarded-Host` okunmadığı için ek başlık gerekmez.
- `FATURAKES_DOMAIN` `app.env`'e yazılır (Caddy servisi `app.env`'i `env_file` ile okur; compose değişmez), örneği
  `deploy/app.env.example`'a eklenir.
- `(common)` bloğu sayesinde HSTS, sıkıştırma ve `-Server` aynıdır. HSTS ilk hafta `HSTS_MAX_AGE=300` kalır.

**2. DNS** (`docs/PROD_KURULUM_PLANI.md` §4 tablosuna eklenecek):

| Kayıt | Değer | Not |
|---|---|---|
| `A` `faturakes.pazarvision.com.tr` | `app-1` IPv4 (`app.` ile aynı) | TTL 300 sn; doğrulamadan sonra 3600 |
| `AAAA` | yalnız `app.` için AAAA varsa aynısı | IPv6 yoksa eklenmez (yanlış AAAA sertifika almayı bozar) |
| `CAA` | mevcut `0 issue "letsencrypt.org"` alt alanı da kapsar | Yeni kayıt gerekmez |

**3. TLS.** Let's Encrypt, Caddy otomatik (HTTP-01/TLS-ALPN-01; 80 ve 443 açık olmalı). Sertifika DNS yayıldıktan
sonra ilk istekte alınır; DNS'ten önce Caddy yeniden yüklenirse yalnız bu blok için ACME hatası loglanır, diğer siteler
etkilenmez. Staging sertifikası `*.$D` içerir; staging'de ek sertifika gerekmez.

**4. Origin ve ortam** (`app.env`, frontend servisi):

- `FATURAKES_HOSTS=faturakes.pazarvision.com.tr` (varsayılanla aynı; açık yazılır).
- `FATURAKES_ORIGIN=https://faturakes.pazarvision.com.tr` (backend, FKC-06 e-posta bağlantıları).
- `APP_EXTRA_ORIGINS=https://faturakes.pazarvision.com.tr` — tam origin, `https`, port yok, sonda `/` yok. Prod'da `https`
  olmayan değer açılışı durdurur.
- `APP_ORIGIN`, `FRONTEND_URL`, `CORS_ORIGINS` değişmez: tarayıcı backend'e değil BFF'e (aynı origin) gider.
- Bilinen sınır: CSRF izin listesi host'lar arası ortaktır; `app.` host'una FaturaKes origin'inden gelen istek de kabul
  edilir. İki origin de bizim; düşük risk (dev'de doğrulandı).
- FKC-06: davet ve parola sıfırlama bağlantıları işlemin başladığı ürünün adresine döner. BFF, isteğin host'unu
  `FATURAKES_HOSTS` ile eşleştirip backend'e `X-TM-Product: faturakes` gönderir; backend yalnız bu tam değeri tanır ve
  adresi kendi sabit listesinden seçer: FaturaKes akışı için `FATURAKES_ORIGIN`, diğerleri için `APP_ORIGIN`.
  `FATURAKES_ORIGIN` yoksa FaturaKes akışı kapalı başarısız olur (e-posta gönderilmez, davet `delivery: failed`,
  log `LinkOriginMissingError`); PazarVision bağlantısı hiç verilmez. `deploy.sh` ön kontrolü: `FATURAKES_DOMAIN`,
  `FATURAKES_HOSTS` veya `APP_EXTRA_ORIGINS` tanımlıyken `FATURAKES_ORIGIN` yoksa, https origin değilse veya
  `APP_EXTRA_ORIGINS` içinde değilse deploy çıkış 2 ile durur. Adres hiçbir zaman
  istekten alınmaz; sahte başlık yalnız iki bizim adresimiz arasında seçim yaptırır. Prod'da `FATURAKES_ORIGIN=https://faturakes.pazarvision.com.tr`.
  E-posta doğrulama ve "hesap zaten var" e-postaları `APP_ORIGIN`'de kalır.

**5. Açılış sırası** (her adım onaylı):

1. Staging: `FATURAKES_DOMAIN=faturakes.$D`, aynı env; `deploy.sh deploy <sha>`; aşağıdaki doğrulama.
2. Prod `app.env`'e iki değişken + Caddy bloğu (PR, CI yeşil, kullanıcı onayı); `deploy.sh deploy <sha>`.
   Bu aşamada DNS yok: `app.` etkilenmemeli (`deploy.sh` kontrolleri + smoke).
3. DNS `A` kaydı (kullanıcı, TTL 300). Yayılınca sertifika alınır.
4. Doğrulama; bir hafta sorunsuzsa TTL 3600, ardından HSTS planı (`app.` ile birlikte).

**6. Doğrulama** (gerçek fatura kesilmez, canlı entegratör çağrısı yapılmaz; `EINVOICE_LIVE_CALLS` kapalı kalır):

- `curl -sI https://faturakes.pazarvision.com.tr/login` → 200, geçerli Let's Encrypt sertifikası, HSTS başlığı.
- Sayfada "FaturaKes Cloud"; oturumsuz `/dashboard` → `/login?next=…`.
- Test hesabıyla giriş (FaturaKes origin) 200; `/`, `/dashboard`, `/orders` → `/e-invoices`; `/e-invoices` 200.
- İzinsiz origin ile `/api/auth/login` → 403.
- `https://app.pazarvision.com.tr` davranışı değişmedi: giriş 200, `/dashboard` 200; `deploy.sh` smoke yeşil.

**7. Geri alma.** DNS kaydı silinir veya Caddy bloğu kaldırılıp `deploy.sh deploy <önceki sha>`; env değişkenleri
kalsa da zararsızdır (blok yokken etkisiz). Migration yoktur. HSTS uzun süreye çıkmadan önce geri alma serbesttir.

**Açık kararlar (kullanıcı):** DNS kaydının zamanı; IPv6.

## 4. Sıra

| Adım | Görev | Mod | Not |
|---|---|---|---|
| 1 | EFT-01 kalan: şifreli entegratör bilgileri, modül bağlama | CRITICAL | Bağımsız inceleme |
| 2 | EFT-02 şema + migration + çift kesim engeli + servis | CRITICAL | Prova (`backup-and-rehearse.sh`), dev DB için kullanıcı onayı |
| 3 | FKC-01 ürün bazlı abonelik ve erişim | CRITICAL | Yetki; bağımsız inceleme |
| 4 | FKC-02 FaturaKes web ekranları | STANDARD | Sahte sağlayıcıyla E2E |
| 5 | FKC-03 alan adı/host kapsamı | STANDARD | Yalnızca kod ve staging; DNS kullanıcı kararı |
| 6 | EFT-03, EFT-04 | CRITICAL / STANDARD | İptal/iade, pazaryerine iletim |
| 7 | FKC-04 masaüstünden taşıma aracı (isteğe bağlı) | CRITICAL | Müşteri onayıyla, veri migration'ı |

Her adımda CI yeşil olmadan ve CRITICAL adımlarda bağımsız inceleme bulguları kapanmadan `DONE-PR` yazılmaz.

## 5. Açık kararlar

- FaturaKes Cloud fiyatı ve plan limitleri (aylık fatura adedi, kullanıcı sayısı).
- Masaüstü müşterilerine geçiş teklifi ve masaüstü desteğinin bitiş tarihi.
- İlk entegratör dışındaki entegratörler (sözleşme gerekir).
- DNS ve prod açılış tarihi (sunucu teklifi bekleniyor).

## 6. FKC-01 uygulaması (2026-12-07)

- Şema: `tenants.pazarvision_enabled BOOLEAN NOT NULL DEFAULT true`, `tenants.faturakes_plan TEXT NULL`.
  Mevcut tenantlar değişmez (PazarVision açık, FaturaKes yok). `down.sql` ürün kullanımdayken durur.
- Katalog: `backend/src/plans/products.catalog.ts` (`fk-trial`, `fk-starter`, `fk-pro`; limitler yer tutucu).
  Bilinmeyen kayıtlı kod hiçbir ürün vermez.
- Erişim: global `ProductGuard` (JwtAuthGuard ve PermissionsGuard'dan sonra). `@Products(...)` olmayan uç
  `pazarvision` ister. FaturaKes'e açık ortak controller'lar `products.spec.ts` içinde sabitlenir: auth, users,
  invitations, companies, plans, recovery, health, audit, channels, connection-test, sync, orders.
  Siparişlerde yalnızca `GET` uçları paylaşılır; oluşturma, rezervasyon, durum değişikliği PazarVision'a kalır.
  Pazaryeri hesabı ekleme, bağlantı testi ve senkron yeniden deneme bilerek paylaşılır: FaturaKes siparişi
  pazaryerinden çekmek için hesap bağlantısına ihtiyaç duyar (masaüstü sürümde de böyledir).
- Bir tenant'ta en az bir ürün açık kalır; ikisini birden kapatan operatör değişikliği reddedilir.
- Kabul edilen risk: guard her istekte `tenants` satırını okur (anında geçerlilik için; gerekirse kısa önbellek).
- Değişiklik yalnızca operatör CLI ile, audit satırıyla:
  `node dist/plans/set-product.cli.js <tenantId> faturakes <fk-trial|fk-starter|fk-pro|none> "<neden>"`,
  `... pazarvision <on|off> "<neden>"`. Self-servis abonelik SUB-02/03 ile gelir.
- `GET /api/v1/plan` yanıtına `products` eklendi (eklemeli, geriye uyumlu).
- `einvoice:manage` yetkisi EFT-01/02 (#164) ile geldi. İki e-invoice controller'ı (hesaplar, faturalar)
  `@Products('pazarvision', 'faturakes')` ile iki ürüne açılır; hiçbir ürünü olmayan tenant 403
  `PRODUCT_NOT_SUBSCRIBED` alır (`products.e2e-spec.ts`).

## 7. FKC-05 plan limitleri (karar 2026-12-08)

Kurallar (kullanıcı kararı):

| Konu | Kural |
|---|---|
| Sayısal limitler | Katalogdaki değerler (`fk-trial` 50/1/2 vb.) yalnızca test verisidir. Ticari limitler paket ve fiyat çalışmasında belirlenir (açık). |
| İki ürünlü tenant | Şirket ve kullanıcı limiti: iki paketin yüksek olanı (`null` = sınırsız en yüksektir). Fatura kotası yalnız FaturaKes paketine bağlı. |
| Fatura kotası | Test gönderimi sayılmaz. Canlı gönderim başlarken (`draft` → `sending`) kota rezerve edilir. Başarı: kullanılmış kalır. Kesin ret: iade. Belirsiz (`unknown`): portal teyidine (`resolve`) kadar rezerve kalır. |
| Dönem | Takvim ayı, `Europe/Istanbul`. Sonuç ay sonunu aşsa da rezervin yapıldığı aya işlenir. |
| Plan küçültme | Mevcut şirket ve kullanıcılar korunur; sayı yeni limitin altına düşene kadar yeni ekleme reddedilir. |

Uygulama:

- Şirket/kullanıcı: mevcut `PlanLimitsService.assertCanAdd` (companies, users, invitations) tenant'ın ürünlerine göre etkin limiti (yukarıdaki kural) hesaplar. Yalnız FaturaKes tenant'ı FaturaKes limitlerine, yalnız PazarVision tenant'ı `tenants.plan` limitlerine bağlıdır.
- Fatura: yeni tablo `e_invoice_usage(tenant_id, period, consumed, used)`; `consumed` = rezerv + kullanılmış. `issue` içinde, `sending` geçişiyle aynı transaction'da koşullu artış (`consumed < limit`); 0 satır → 403 `PLAN_LIMIT_REACHED`, fatura `draft` kalır. Sonuç yazımı (`finish`, `resolve`, takılı `sending` kurtarma) rezervi aynı transaction'da `used`'a taşır veya iade eder. Dönem rezerv anında belirlenir ve faturada saklanır.
- Eşzamanlılık: SUB-04 limitleri bugün yumuşak (eşzamanlı iki ekleme birlikte geçebilir). Şirket/kullanıcı için kilit sağlayan işlem varsayılmaz, doğrulanır: uygulanan: sayımdan önce tenant satırına gerçek yazım (`limits_lock` artışı); satır kilidi transaction sonuna kadar tutulur; ham SQL tenant bağlamında yasak. Kabul: iki eşzamanlı isteğin son boş hakkı birlikte kullanamadığı entegrasyon testi (şirket, kullanıcı/davet, fatura).
- Migration (yeni tablo) CRITICAL değilse bile izole prova ve dev için kullanıcı onayı gerekir.
