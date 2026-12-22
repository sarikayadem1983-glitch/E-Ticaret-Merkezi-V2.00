# Güvenlik

Bu doküman uygulamanın güvenlik modelini ve ortam bazlı yapılandırmasını tanımlar. Tenant izolasyonu ve Audit Log tasarımı için bkz. [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Veritabanı rolleri (en az yetki)

Uygulama PostgreSQL'e **superuser ile bağlanmaz**.

| Rol | Kullanım | Yetkiler |
|---|---|---|
| `postgres` (superuser) | Yalnızca bootstrap: rolleri oluşturmak (`database/roles/setup-roles.sql`) | Tümü. Uygulama veya CI bu hesabı kullanmaz. |
| `tm_migrator` | `prisma migrate deploy` / `migrate diff` (`MIGRATION_DATABASE_URL`) | `public` şemasının ve tüm nesnelerin sahibi. Superuser değil, rol/veritabanı oluşturamaz. |
| `tm_app` | Çalışan uygulama (`DATABASE_URL`) | `CONNECT`, şemada `USAGE` (CREATE yok). İş tablolarında `SELECT, INSERT, UPDATE, DELETE`. `audit_logs`'ta yalnızca `SELECT, INSERT`. `tenant_memberships`, `invitations` ve katalog tabloları (`categories`, `brands`, `products`, `product_variants`) silinmez: `SELECT, INSERT, UPDATE`. `_prisma_migrations`'a erişim yok. `TRUNCATE`, `REFERENCES`, `TRIGGER` yok. |

- Yeni tablolar `tm_migrator` tarafından oluşturulur. `ALTER DEFAULT PRIVILEGES`, `tm_app`'e otomatik olarak `SELECT, INSERT, UPDATE, DELETE` verir. **Append-only** olması gereken yeni tablolar için migration içinde açıkça `REVOKE UPDATE, DELETE` yazılmalıdır.
- `PUBLIC` rolünden veritabanı ve şema üzerindeki `CREATE`/`TEMP` yetkileri alınır.
- Uygulama açılışta bağlandığı rolü kontrol eder. Rol superuser veya `BYPASSRLS` ise production'da **başlamaz**, diğer ortamlarda uyarı loglar.

### Audit Log değiştirilemezliği (katmanlar)

1. API'de yazma endpoint'i yoktur.
2. Prisma eklentisi `AuditLog` üzerinde update/delete/upsert'i reddeder.
3. `tm_app`'in `audit_logs` üzerinde `UPDATE`, `DELETE`, `TRUNCATE` yetkisi yoktur.
4. Trigger `UPDATE`, `DELETE`, `TRUNCATE`'i reddeder. Trigger'ı yalnızca tablo sahibi (`tm_migrator`) kapatabilir.
5. Purge kapısı (`app.allow_audit_purge = 'on'`) yalnızca tablo sahibi rolünün oturumunda geçerlidir. `tm_app` bu ayarı yapsa da silemez.

### Kurulum

Yeni Docker volume'unda roller otomatik oluşturulur (`docker/postgres/init/10-roles.sh`). Mevcut bir veritabanında bir kez çalıştırın (veri kaybı yok; nesnelerin sahibi `tm_migrator` olur):

```bash
sh docker/postgres/setup-roles.sh
```

Script tekrar çalıştırılabilir (idempotent). Şifre değiştirmek için `.env`'deki değeri güncelleyip yeniden çalıştırın.

`setup-roles.sql` doğrudan `psql` ile de çalıştırılabilir; parola değişkenlerinden biri eksik veya boşsa hiçbir değişiklik yapmadan durur (boş değer `ALTER ROLE ... PASSWORD ''` ile rolün parolasını silerdi). Test: `bash database/scripts/test-setup-roles-guard.sh` (atılabilir konteynerde, mevcut veritabanı veya `.env` kullanılmaz).

Yönetilen PostgreSQL'de (superuser verilmeyen, `doadmin` benzeri yönetici rolü) `setup-roles.sql` aynı şekilde `psql` ile o yönetici rolüyle çalıştırılır. Şart: veritabanını bu yönetici rolü oluşturmuş olmalı. Rol nitelikleri sonradan değişmişse betik onarmaz, durur. Ayrıntı ve doğrulama kaydı: `docs/BACKUP.md`.

### Production bağlantı bilgileri

- `DATABASE_URL` ve `MIGRATION_DATABASE_URL` ayrı gizli değerlerdir. Bir secret manager (ör. AWS Secrets Manager, GCP Secret Manager, Vault, Kubernetes Secret) ile ortam değişkeni olarak verilir. Repoya, imaja veya loglara yazılmaz.
- Çalışan uygulamaya **yalnızca** `DATABASE_URL` verilir. `MIGRATION_DATABASE_URL` yalnızca deploy/migration işine verilir.
- Bağlantı TLS ile yapılır: `?sslmode=verify-full` (sertifika doğrulamalı).
- Şifreler en az 32 karakter rastgele üretilir ve düzenli döndürülür.
- Yönetilen PostgreSQL'de `postgres`/admin hesabı uygulamaya verilmez.

## 2. HTTP katmanı

Ayarlar açılışta `backend/src/config/security.config.ts` ile okunur ve doğrulanır. Geçersiz değer uygulamayı **başlatmaz**. Pipeline `setup-app.ts` içindedir; `main.ts` ve e2e testleri aynı pipeline'ı kullanır.

| Değişken | Varsayılan | Kural |
|---|---|---|
| `CORS_ORIGINS` | `FRONTEND_URL` | Virgülle ayrılmış tam origin listesi (yol veya sondaki `/` yok). Joker (`*`) yasak. Production'da yalnızca `https`. Boşsa CORS kapalı. |
| `TRUST_PROXY` | boş (güvenme) | Proxy IP/CIDR listesi veya `loopback`, `linklocal`, `uniquelocal`. `true` ve hop sayısı reddedilir: istemcinin gönderdiği `X-Forwarded-For`'a güvenmeye yol açar. |
| `ENFORCE_HTTPS` | production'da `true` | HTTPS olmayan istek `426 HTTPS_REQUIRED` alır. `/api/v1/health` muaftır (load balancer probe'u). Production'da kapatılamaz. |
| `BODY_LIMIT` | `100kb` | JSON ve urlencoded gövde sınırı, `1b`–`10mb`. Aşılırsa `413 PAYLOAD_TOO_LARGE`. |

- **Güvenlik başlıkları (helmet):** API JSON döndürür, hiçbir şey render veya frame edilmez: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. `Cross-Origin-Resource-Policy: same-site`. HSTS yalnızca production'da (`max-age=31536000; includeSubDomains`).
- **CORS:** Yalnızca `GET, POST, PUT, PATCH, DELETE`; başlıklar `Authorization, Content-Type`. Cookie/credential yok (token `Authorization` başlığında). Preflight önbelleği 600 sn.
- **Body parser:** Nest'in varsayılanı kapalı (`bodyParser: false`). Boyut, bozuk JSON ve charset hataları standart `{ error: { code, message, details } }` formatında döner, iç mesaj sızmaz.
- **Hata yanıtları:** Bilinmeyen hatalar loglanır, istemciye `INTERNAL_ERROR` / `Sunucu hatası` döner. Production'da 5xx yanıtları iç hata kodu (ör. tenant hataları) da taşımaz.
- **Kapanış:** `enableShutdownHooks` ile SIGTERM'de bağlantılar düzgün kapanır.

## 3. Kimlik doğrulama koruması

Mevcut katmanlar: argon2id şifre hash'i, bilinmeyen email'de sahte hash doğrulaması (yanıt süresi kullanıcı varlığını ele vermez), refresh token rotation ve tekrar kullanımda kullanıcının tüm mağazalardaki oturumlarının hemen kapatılması, başarısız girişlerin Audit Log'a yazılması.

### Refresh token tekrar kullanımı

İptal edilmiş (döndürülmüş) bir refresh token aktif bir kullanıcı tarafından tekrar gönderilirse veya aynı token'ın eş zamanlı iki rotation'ından biri yarışı kaybederse token çalınmış sayılır:

- Kullanıcının **tüm mağazalardaki** iptal edilmemiş refresh token'ları iptal edilir ve **tüm üyeliklerinin** (pasifler dahil) `auth_version`'ı artırılır. İkisi tek veritabanı transaction'ında, `runAsSystem` bağlamında çalışır; sorgular `user_id` ile açıkça filtrelenir (`AuthRepository.revokeAllForUserEverywhere`, `MembershipsRepository.bumpAuthVersionForUser`). İzin listesine yeni dosya eklenmedi. Sonuç: açık access token'lar bir sonraki istekte `401 TOKEN_STALE` alır (15 dk beklenmez), refresh yapılamaz, kullanıcı tüm cihazlarda yeniden giriş yapar.
- Yanıt `401 INVALID_REFRESH_TOKEN`, token üretilmez.
- İptal veya `auth_version` artırımı başarısız olursa transaction geri alınır, istek `500` ile biter (token yine üretilmez), hata loglanır ve **audit yazılmaz**: gerçekleşmeyen iptal hiçbir yerde yapılmış gibi kaydedilmez.
- Commit sonrası etkilenen her mağazaya (tespitin yapıldığı mağaza her zaman dahil) birer `TOKEN_REUSE_DETECTED` kaydı yazılır: `after: { detectedInTenantId, refreshRevokedCount (o mağazada), accessRevoked, totalRefreshRevokedCount, affectedTenantIds }`. Token veya hash içermez. Alan adları bilerek `token`/`session` kelimesini içermez; aksi halde audit sanitizer değerleri `[REDACTED]` yapar. İptal edilmiş bir token'ın sonradan tekrar sunulması da yeniden tekrar kullanım sayılır ve sayıları 0 olan yeni kayıtlar yazar. Audit yazımı başarısız olursa loglanır; iptal geri alınmaz ve yanıt değişmez.
- Pasif/silinmiş kullanıcının token'ı tekrar kullanım sayılmaz (aşağıda).
- Halefsiz iptal edilmiş token (çıkış, toplu iptal; `replaced_by_id` boş) tekrar kullanım sayılmaz: yalnızca `401 INVALID_REFRESH_TOKEN`, oturumlar ve audit dokunulmaz. `replaced_by_id`'yi yalnızca rotation ve mağaza değiştirme yazar (halef hedef mağazadaki yeni token); değiştirme öncesi token'ın tekrar sunulması da alarm verir.
- **Mağaza değiştirmede oturum deposu hatası (INF-18):** Backend `switch-tenant` eski token'ı halefle iptal ettikten sonra BFF yeni oturumu Redis'e yazamazsa, tarayıcıda eski oturum (iptal edilmiş, halefli token) kalırdı; sonraki refresh bunu hırsızlık sayıp kullanıcının tüm oturumlarını kapatırdı. BFF bu durumda `POST /auth/switch-tenant/abort`'u çağırır: backend yeni token'ı halefsiz iptal eder ve eski token'ı yeniden etkinleştirir (yalnızca halefi tam olarak bu yeni token ise, yeni token hiç kullanılmamışsa ve ≤ 60 sn önce üretildiyse). İstek `503` döner, eski oturum çalışır, `TOKEN_REUSE_DETECTED` yazılmaz. Geri alma Redis'e ve rate limit'e bağlı değildir (fail-closed rate limit Redis yokken geri almayı da engellerdi); iki 384 bit token'a birden sahip olmayı gerektirir. Yeni oturum yazıldıktan sonra eski oturum kaydının silinmesi başarısız olursa geri alma yapılmaz (cookie yeni oturumu gösterir, eski kayıt TTL ile düşer). Geri alma başarısız olursa (backend erişilemez, 60 sn aşıldı, yarış kaybedildi) BFF oturum cookie'sini siler (Redis gerekmez): kullanıcı yeniden giriş yapar, eski oturum bir daha kullanılmadığı için alarm ve toplu çıkış oluşmaz. **Eşzamanlı tekrar kullanım tespiti:** `handleTokenReuse` ve geri alma transaction'ları ilk iş olarak kullanıcı satırını kilitler (`AuthRepository.lockUser`). Tespit sonra çalışırsa toplu iptal yeni snapshot'la yeniden etkinleşen eski token'ı da iptal eder; geri alma sonra çalışırsa yeni token'ın koşullu iptali 0 satır eşler ve geri alma geri sarılır. Böylece tespit edilmiş hırsızlıktan sonra canlı token kalmaz.
- **Bilinen risk (takip işi):** Eşzamanlı iki rotation'dan yarışı kaybeden, BFF kilidi dışında gelirse (ör. iki farklı istemci, kilit zaman aşımı, ağ tekrarı) meşru kullanıcının tüm oturumlarını kapatır. Şimdilik bilerek korunuyor. Çözüm seçenekleri: (a) kısa tolerans penceresi: halef token az önce üretildiyse ve henüz kullanılmadıysa alarm verme; (b) backend tarafında token başına Redis kilidi; (c) halef token'ı idempotent dönmek (aynı yanıtı tekrar ver). Seçim ayrı görevde yapılacak.

### Access token sürümü (`ver`) ve eski token'lar

- Her yeni access token (login, kayıt, refresh) `ver` claim'i taşır: üyeliğin `auth_version`'ı (ilk değer 1).
- Bu değişiklikten önce üretilmiş token'larda `ver` yoktur; doğrulamada **0** kabul edilir (çökme yok). Tam sayı olmayan `ver` içeren token reddedilir.
- Refresh, üyelik aktif değilse veya tenant pasifse reddedilir.

### Her istekte oturum kontrolü (`auth_version`)

- `JwtAuthGuard` imzayı doğruladıktan sonra her istekte üyeliği veritabanından okur (tek sorgu: `tenant_memberships` birincil anahtarı + `tenants` ve `users` join, `MembershipsRepository.sessionState`). Önbellek yoktur; değişiklik bir sonraki istekte etkili olur.
  - Üyelik yok, pasif; tenant pasif/silinmiş; global kullanıcı pasif (`users.is_active = false`) veya silinmiş (`users.deleted_at`) → `401 SESSION_REVOKED`.
  - `ver` ≠ üyeliğin `auth_version`'ı → `401 TOKEN_STALE`. Üyelik öncesi token'lar (`ver` yok → 0) da `TOKEN_STALE` olur; refresh güncel `ver` ile yeni token verir.
  - `sub`/`tid` UUID değilse token geçersizdir (`401 UNAUTHORIZED`). Veritabanı hatasında istek reddedilir (fail-closed, `500`).
- `MembershipsRepository.bumpAuthVersion(tx, tenantId, userId)` üyeliğin tüm access token'larını geçersiz kılar (refresh token'lara dokunmaz). Rol/firma ataması değişikliği ve pasife alma bunu çağırır (pasife alma ayrıca refresh token'ları iptal eder).
- **Mağaza değiştirme** eski mağazadaki üyeliğin `auth_version`'ını artırır: eski mağazanın access token'ı hemen `TOKEN_STALE` olur ve refresh token'ı iptal edildiği için geri dönülemez. Kullanıcının o mağazadaki diğer cihazları bir kez refresh yapıp devam eder.
- **Ölçülen maliyet** (yerel Docker PostgreSQL 16, 2026-10-29): kontrol sorgusu (users join ile) p50 1,05–1,18 ms, p95 1,6–2,1 ms, p99 2,9–4,2 ms (3 × 2000 çağrı); `GET /auth/me` toplam p50 ≈ 7,1 ms. Uzak veritabanında bu süreye ağ gecikmesi eklenir.

### Login ve başarısız giriş

- **Pasif veya silinmiş global kullanıcı** (`users.is_active = false` veya `users.deleted_at` dolu) token alamaz:
  - Login: şifre hash'i yine doğrulanır (süre farkı yok), yanıt yanlış şifreyle birebir aynıdır (`401 INVALID_CREDENTIALS`). `LOGIN_FAILED` ilgili tenant'a arka planda yazılır; neden `user_inactive` / `user_deleted` (şifre yanlışsa `invalid_password`).
  - Refresh: tekrar kullanım kontrolünden önce hesap durumu okunur; gönderilen refresh token iptal edilir, yanıt bilinmeyen token ile aynıdır (`401 INVALID_REFRESH_TOKEN`). Aynı token tekrar gönderilirse `TOKEN_REUSE_DETECTED` yazılmaz, diğer oturumlar kapatılmaz.
  - Açık access token'lar bir sonraki istekte `401 SESSION_REVOKED` alır (guard, aşağıda); bu yüzden `switch-tenant` de çalışmaz.
  - Kayıt, mevcut (silinmiş dahil) e-postada önceki gibi `409` döner ve token üretmez.

- Login'de aktif üyeliği olmayan kullanıcı, bilinmeyen e-postayla birebir aynı yanıtı alır (`401 Email veya şifre hatalı`). Bilinmeyen e-postada da üyelik sorgusu çalışır, böylece sorgu sırası aynıdır.
- **Başarısız giriş audit'i:** e-posta bir kullanıcıya aitse `LOGIN_FAILED` ilgili tenant'a yazılır: kullanılabilir mağaza varsa o tenant'a, yoksa `last_tenant_id`'nin üyeliğine, o da yoksa durumu en son değişen üyeliğe (tek satır). `after` yalnızca neden kodudur: `invalid_password`, `membership_inactive`, `tenant_inactive`. Şifre, e-posta, hash veya token yazılmaz. Kayıt her durumda (yanlış şifre, pasif üyelik/mağaza, pasif/silinmiş kullanıcı) arka planda yazılır; yanıt süresi hesabın varlığını veya durumunu ele vermez. Bilinmeyen e-posta audit'e yazılmaz.
- Audit yazımı başarısız olursa giriş yanıtı değişmez (yine genel `401`, `500` yok); hata kimlik bilgisi içermeden loglanır.

### Hız sınırlama (rate limiting)

Sayaçlar Redis'te tutulur (`rl:` önekli anahtarlar). Her kontrol tek bir atomik Lua script'idir ve Redis saatini kullanır, bu yüzden birden fazla uygulama örneğinde de doğru çalışır. Kod: `backend/src/rate-limit/`, kurallar: `backend/src/auth/auth-rate-limit.service.ts`.

| Uç nokta | Kural | Varsayılan |
|---|---|---|
| `POST /auth/login` | IP başına tüm denemeler (credential stuffing) | 15 dk'da 30 |
| `POST /auth/login` | Hesap + IP başına kademeli bekleme | 5 serbest deneme, sonra 30 sn'den başlayıp her denemede ikiye katlanan bekleme (en fazla 15 dk). Son denemeden 1 saat sonra sıfırlanır. |
| `POST /auth/login` | Hesap başına (tüm IP'ler) kademeli bekleme | 20 serbest deneme, sonra 1 dk'dan başlayıp en fazla 15 dk. Güvenilen IP'ler muaf. |
| `POST /auth/register` | IP başına | saatte 5 |
| `POST /auth/refresh` | IP başına | dakikada 30 |

- **Kalıcı kilitleme yok.** Tüm engeller geçicidir ve süreleri sınırlıdır.
- **Hesap kilitleme saldırısına karşı:** Hesap + IP sınırında saldırgan yalnızca kendi IP'sini yavaşlatır. Hesap genelindeki sınır, sahibin son 30 gün içinde başarıyla giriş yaptığı IP'lere uygulanmaz. Başarılı giriş, o IP'nin sayacını ve hesap genelindeki sayacı sıfırlar.
- **Deneme önce sayılır:** Şifre kontrolünden önce sayaç artırılır, başarılı girişte geri alınır. Paralel istekler sınırı aşamaz. Engellenen istek sayacı ve bekleme süresini uzatmaz.
- **Kullanıcı varlığı açığa çıkmaz:** Anahtarlar yalnızca gönderilen email'e ve IP'ye bağlıdır, hesabın var olup olmamasına bağlı değildir. Kayıtlı ve kayıtsız email aynı 401 ve 429 yanıtlarını alır. Redis'te email değil SHA-256 özeti tutulur.
- **İstemci IP'si:** `req.ip` kullanılır. `X-Forwarded-For` yalnızca `TRUST_PROXY` ile tanımlı proxy'lerden kabul edilir (bkz. bölüm 2). IPv6 adresleri /64 bloğu olarak gruplanır, böylece adres değiştirerek sınır aşılamaz.
- **Yanıt:** `429 TOO_MANY_REQUESTS` ve saniye cinsinden `Retry-After` başlığı. Gövde standart hata formatındadır.

### Redis erişilemezse (fail-closed)

`login`, `register` ve `refresh`, `503 SERVICE_UNAVAILABLE` ve `Retry-After: 5` döner. İstek veritabanına ve argon2'ye ulaşmaz.

- **Neden kapalı:** Açık bırakılırsa Redis kesintisi sınırsız şifre denemesine izin verir. Ayrıca CPU yoğun argon2 doğrulaması bir DoS yolu olur.
- **Bedeli:** Kesinti süresince yeni giriş yapılamaz. Mevcut access token'lar geçerlilik süresi (15 dk) boyunca çalışmaya devam eder.
- **Diğer uç noktalar:** Rate limiting kullanmadıkları için etkilenmez.
- **Açılışta hazır olma:** uygulama açılışta Redis'in ilk bağlantısını (en fazla 2 sn) bekler; böylece ilk istekler bağlantı kurulmadan gönderilip `503` almaz. Redis açılışta yoksa uygulama yine açılır, hata loglanır ve kimlik doğrulama uçları Redis gelene kadar `503` döner.
- **Hızlı hata:** Redis istemcisi komut kuyruğu tutmaz ve 1 sn zaman aşımı kullanır. Böylece istekler beklemeden hata alır. İstemci arka planda yeniden bağlanmayı dener.

Production'da Redis yüksek erişilebilirlik (replika + otomatik failover) ile çalıştırılmalı ve izlenmelidir.

### Katalog yetkileri (CAT-02)
- Ürün ve varyant işlemleri her istekte kullanıcının ürünün firmasındaki rolünü veritabanından okur (`AccessService.assertCompanyPermission`): rol yoksa `404`, `products:write` yoksa `403`. Liste `AccessService.companyScope(user, 'products:read')` ile yalnızca erişilebilen firmalara daraltılır; `companies:all` olan mağaza rolü tüm firmaları görür.
- Pasif firmanın kataloğu dondurulur: ürün ve varyant oluşturma, değiştirme ve silme `409 COMPANY_INACTIVE` verir; firma durumu yazma transaction'ı içinde okunur. Rol yoksa yine `404`, izin yoksa `403` döner, firma durumu sızdırılmaz.
- AIE-03 otomasyonları aynı kuralı kullanır: okuma `products:read`, kural/onay `products:write`, her istekte firmadaki rolden. Onaysız fiyat değişmez.
- Kategori ve marka tüm firmalarca paylaşıldığı için yalnızca mağaza rolü (Owner, Admin: `products:write` + `companies:all`) yazar; Operasyon yalnızca okur. JWT kontrolüne ek olarak servis izni veritabanından yeniden okur.

### Kuyruk işlerinde tenant bağlamı

Ayrıntı: [ARCHITECTURE.md → Kuyruk](ARCHITECTURE.md#kuyruk-arka-plan-işleri).

- İş yalnızca bir tenant bağlamından kuyruğa alınabilir; tenant çağıranın `TenantContext`'inden alınır, parametre olarak verilemez. System context'ten (`runAsSystem`) kuyruğa iş alınamaz.
- Worker her işi `TenantContext.run(job.tenantId)` içinde çalıştırır. Geçersiz/eksik/bilinmeyen/pasif tenant'lı iş hiç çalışmaz, system context'e düşmez; `INVALID_JOB_TENANT` ile ölü kuyruğa gider. Redis'e doğrudan yazılmış sahte bir iş de bu kontrolden geçer.
- Kuyruk modülü `runAsSystem` kullanmaz (izin listesine eklenmedi).
- Ölü kuyruk okuma ve yeniden deneme yalnızca çağıranın tenant'ının işlerini döner.
- Payload'a gizli bilgi konmaz. Başarısızlık logları payload ve hata mesajı içermez, yalnızca hata kodu içerir. Redis'teki `failedReason` da yalnızca koddur (`JOB_FAILED:<kod>`), stack trace saklanmaz.
- **Redis kesintisi:** `enqueue` hızlı hata verir (`QUEUE_UNAVAILABLE`, istek askıda kalmaz); worker'lar bekler ve yeniden bağlanır. `/health` `queue: "down"` gösterir.

## 4. Canlıya çıkış öncesi kontrol listesi

Production'a çıkmadan önce her madde tamamlanmış ve doğrulanmış olmalıdır.

- [ ] **Redis yedekliliği:** Rate limiting Redis'e bağlıdır ve Redis kesintisinde giriş kapanır (fail-closed, bkz. §3). Replika + otomatik failover (ör. Redis Sentinel veya yönetilen Redis) kurulmalı, erişilebilirlik izlenmeli ve alarm tanımlanmalı.
- [x] **CAPTCHA (`INF-15`):** Kayıt (`POST /auth/register`) ve tekrarlanan başarısız girişlerden sonra login (`POST /auth/login`, varsayılan eşik `CAPTCHA_LOGIN_THRESHOLD=3`) için sunucu tarafı CAPTCHA doğrulaması (`CaptchaService`: `CAPTCHA_PROVIDER=none|turnstile|hcaptcha`, `CAPTCHA_SECRET_KEY`). Aktifken fail-closed (`400 CAPTCHA_REQUIRED/CAPTCHA_INVALID`, servis kesintisinde `503 CAPTCHA_UNAVAILABLE`).
  - **OPS-07 bulgusu (2026-12-16) kapatıldı (2026-12-17):** arayüz ve BFF `captchaToken` gönderir. `NEXT_PUBLIC_CAPTCHA_PROVIDER` (`turnstile` | `hcaptcha`) ve `NEXT_PUBLIC_CAPTCHA_SITE_KEY` birlikte tanımlıysa kayıt sayfasında widget görünür; giriş sayfasında backend `CAPTCHA_REQUIRED`/`CAPTCHA_INVALID` döndürünce görünür. Değişkenler yoksa davranış değişmez. CSP'ye yalnızca seçili sağlayıcının `frame-src` (ve hCaptcha için `connect-src`) kaynakları eklenir; betik `strict-dynamic` ile nonce'lu paket üzerinden yüklenir. Açmadan önce: backend `CAPTCHA_PROVIDER` + `CAPTCHA_SECRET_KEY` ve frontend site anahtarı aynı sağlayıcı için ayarlanmalı; `NEXT_PUBLIC_*` derleme zamanı değeridir (imaj yeniden derlenir). Gerçek sağlayıcı anahtarıyla tarayıcı doğrulaması yapılmadı.
- [x] **Sızmış şifre kontrolü (`INF-15`):** Kayıt (`POST /auth/register`) ve şifre sıfırlamada (`RecoveryService.resetPassword`) HIBP Pwned Passwords k-anonymity range API (`PasswordBreachService`, `Add-Padding: true`, yalnızca ilk 5 SHA-1 karakteri gönderilir; `HIBP_CHECK_ENABLED=true`, `HIBP_FAIL_OPEN`). Sızmış şifre `422 PASSWORD_COMPROMISED` ile reddedilir.
- [ ] **`TRUST_PROXY`:** Production'daki load balancer / reverse proxy adresleriyle ayarlanmalı. Yanlış ayarda tüm istemciler proxy IP'sini paylaşır ve IP bazlı sınırlar herkesi birlikte engeller. Çıkıştan sonra `req.ip`'nin gerçek istemci IP'si olduğu doğrulanmalı.
- [ ] **Kuyruk Redis'i:** Kuyruk işleri Redis'te durur. AOF kalıcılığı açık olmalı, `maxmemory-policy noeviction` olmalı (aksi halde Redis iş anahtarlarını silebilir), `/health` içindeki `queue: "down"` için alarm tanımlanmalı.
- [ ] **BFF Redis'i:** Oturumlar Redis'te tutulur; Redis kesintisinde kimse giriş yapamaz ve açık oturumlar çalışmaz. Rate limiting ile aynı yedeklilik gerekir (§5).
- [ ] **HTTPS ve sertifika:** Next.js önünde TLS sonlandıran load balancer/proxy. `APP_ORIGIN=https://...`, `BFF_TRUST_PROXY` o proxy'nin adresi, backend `TRUST_PROXY` Next.js sunucularının adresi.
- [ ] **`SESSION_SECRET`:** Secret manager'dan verilir, en az 32 karakter. Değiştirildiğinde tüm oturumlar düşer (kullanıcılar yeniden giriş yapar).
- [ ] **Backend'e ağ erişimi:** Backend yalnızca BFF sunucularından erişilebilir olmalı (internal network / güvenlik grubu); internete açık olmamalı.
- [ ] **Rate limit değerleri:** Mevcut varsayılanlar (§3) korunur. Canlı trafik izlendikten sonra (ör. ortak NAT arkasındaki ofisler) gözden geçirilmeli.
- [ ] **SMTP:** `MAIL_TRANSPORT=smtp`, `MAIL_FROM` ve TLS (`SMTP_SECURE=true` veya STARTTLS zorunlu) ayarlı; SMTP kullanıcı/şifresi secret manager'dan. Gönderen alan adı için SPF, DKIM ve DMARC kayıtları yapılmalı (§6).
- [x] **Nonce tabanlı CSP (`INF-16`):** `frontend/src/proxy.ts` (`frontend/src/lib/csp.ts`) her sayfa isteğinde 128-bit kriptografik nonce üretir; `script-src` içinden `'unsafe-inline'` kaldırılıp `'nonce-<val>' 'strict-dynamic'` uygulanır. API rotaları `/api/*` için `default-src 'none'; frame-ancestors 'none'` taşır.

## 5. Frontend (BFF) oturum güvenliği

Tarayıcı backend'e doğrudan erişmez. Tüm API çağrıları Next.js sunucusundaki BFF üzerinden yapılır. Kod: `frontend/src/server/`, `frontend/src/app/api/`, `frontend/server.mjs`.

### Oturum

- **Tarayıcıda yalnızca oturum kimliği:** 256 bit rastgele değer, cookie `__Host-tm_sid` (production) / `tm_sid` (geliştirme). `HttpOnly`, production'da `Secure`, `SameSite=Lax`, `Path=/`. `__Host-` öneki tarayıcıyı `Secure`, `Path=/` ve `Domain` olmamasına zorlar; alt alan adları cookie'yi yazamaz.
- **Token'lar sunucuda:** Access ve refresh token BFF'in Redis deposunda (`bff:sess:<sha256(oturum kimliği)>`) tutulur. Değer AES-256-GCM ile şifrelenir (anahtar `SESSION_SECRET`'tan HKDF ile türetilir) ve anahtarına bağlanır: Redis dökümü token vermez, değer başka anahtara taşınırsa çözülmez. `localStorage`/`sessionStorage` kullanılmaz; hiçbir yanıt tarayıcıya token döndürmez.
- **Süreler:** 2 saat işlem yapılmazsa (kayan süre) veya girişten 12 saat sonra (mutlak süre) oturum biter. Mutlak süre, refresh token'ın 7 günlük ömründen bağımsız olarak uygulanır.
- **Session fixation:** Giriş ve kayıtta her zaman yeni oturum kimliği üretilir; tarayıcının önceden taşıdığı kimlik silinir.
- **Mağaza değiştirme:** `POST /api/session/tenant` (CSRF korumalı). Backend mevcut refresh token'ı iptal eder ve hedef üyelik için yeni çift üretir; `tid`/`perms`/`ver` yalnızca hedef üyelikten gelir, önceki mağazanın yetkisi taşınmaz. BFF eski oturum kimliğini siler, yeni kimlik verir (session fixation), seçili firmayı sıfırlar; mutlak süre ilk girişten saymaya devam eder. Hedefte aktif üyelik yoksa, üyelik/mağaza pasifse veya mağaza yoksa `404`: token üretilmez, mevcut oturum aynen kalır. İşlem token yenilemeyle aynı Redis kilidini alır (paralel rotation yok). Her iki mağazaya `TENANT_SWITCH` audit kaydı (token içermez). Arayüz geçişten sonra tam sayfa yükler.
- **Token rotation:** Access token süresinin dolmasına 30 sn kala BFF backend'den refresh yapar ve yeni token çiftini kaydeder.
- **`TOKEN_STALE` / `SESSION_REVOKED`:** Backend `401 TOKEN_STALE` dönerse BFF (`SessionManager.send`) aynı kilitle bir kez refresh yapar ve isteği bir kez tekrarlar; paralel istekler tek refresh paylaşır. `SESSION_REVOKED`, kodsuz başka bir `401`, başarısız refresh veya tekrar sonrası ikinci `401` → oturum silinir, cookie temizlenir, `401`. Döngü yoktur. (`/api/bff/*`, `GET /api/session`, `PUT /api/session/company`.) `POST /api/session/tenant` aynı kuralı uygular: `TOKEN_STALE` → kilit dışında bir refresh, switch bir kez tekrar; `SESSION_REVOKED` veya ikinci `TOKEN_STALE` → oturum silinir.
- **Eşzamanlı refresh:** Backend aynı refresh token'ın ikinci kullanımını hırsızlık sayıp kullanıcının tüm oturumlarını kapatır. Bu yüzden bir oturum için aynı anda tek refresh yapılır: Redis kilidi (`SET NX PX`, sahibine özel serbest bırakma) tüm BFF örneklerinde geçerlidir. Diğer istekler sonucu en fazla 5 sn bekler, sonra `503`.
- **Refresh reddedilirse** (iptal, süre dolumu, tekrar kullanım) oturum silinir, kullanıcı girişe yönlendirilir. Backend erişilemezse oturum korunur, `503` döner.
- **Çıkış:** Backend'de refresh token iptal edilir, Redis'teki oturum silinir, cookie temizlenir. Backend'e ulaşılamasa da yerel temizlik yapılır.
- **Redis erişilemezse** giriş, kayıt ve API istekleri `503` döner; giriş/kayıt backend'e hiç gitmez (fail-closed, §3 ile aynı yaklaşım).

### CSRF

`SameSite=Lax` cookie'ye ek olarak, durum değiştiren her istekte (`POST/PUT/PATCH/DELETE`):

1. `Origin` başlığı `APP_ORIGIN` ile birebir aynı olmalı (eksik veya farklıysa `403`).
2. `Sec-Fetch-Site` gönderilmişse `same-origin` olmalı.
3. `X-TM-CSRF: 1` başlığı olmalı. Başka sitedeki form bu başlığı ekleyemez; başka origin'den `fetch` CORS preflight ister ve BFF CORS izni vermez.

Gövde yalnızca `application/json` ve en fazla 64 KB kabul edilir.

### Açık proxy koruması

`/api/bff/*` yalnızca izin listesindeki (`frontend/src/server/bff-routes.ts`) metot + yol + sorgu parametrelerini iletir. Listede olmayan endpoint (`audit-logs`, `auth/refresh` vb.), farklı metot, UUID olmayan kimlik, `..`, `/`, `%`, ters bölü içeren yol parçaları ve bilinmeyen sorgu parametreleri reddedilir. Hedef adres her zaman `BACKEND_URL`'dir; yönlendirme izlenmez. Backend'e yalnızca JSON gövde, `Authorization`, `User-Agent` ve BFF'in belirlediği `X-Forwarded-For` gider; tarayıcının cookie ve diğer başlıkları gitmez.

Kullanıcı yönetimi (USR-T12a) izin listesinde yalnızca şunlar var: `GET users`, `PUT users/:uuid/access` (gövdeli), `POST users/:uuid/(de)activate`, `GET invitations` (yalnızca `status` sorgusu, USR-T12b), `POST invitations` (gövdeli), `POST invitations/:uuid/revoke`, `POST invitations/:uuid/resend` (USR-T12b; hız sınırı backend'de). `POST invitations/accept-as-current` (gövdeli, USR-T12b; oturum gerekir, yalnızca davetin e-postasına ait hesap kabul edebilir). Başka sorgu parametresi yok; `GET users/:uuid` sonraki dilimde eklenir. `PUT` yalnızca gövde bayrağı olan bu rotada kabul edilir. Yetki kararları backend'dedir (her istekte JWT, izin ve tenant). Gövdeli rotalar JSON gövdenin tamamını iletir; fazla alanları backend'in global `ValidationPipe`'ı (`whitelist` + `forbidNonWhitelisted`, `backend/src/common/validation.pipe.ts`) `422` ile reddeder.

Katalog (CAT-04) izin listesi: `GET products` (`page`, `per_page`, `search`, `status`, `company_id`, `category_id`, `brand_id`), `GET|PATCH|DELETE products/:uuid`, `POST products`, `POST products/:uuid/variants`, `POST products/:uuid/variants/generate`, `PATCH|DELETE products/:uuid/variants/:uuid`, `PUT|DELETE products/:uuid/variants/:uuid/prices/:kanal` (kanal `^[a-z0-9]+(-[a-z0-9]+)*$`), `GET categories|brands|attributes` (`page`, `per_page`, `search`), `POST attributes`, `POST attributes/:uuid/values`. BFF bu dilimde `DELETE` metodunu da iletir (yalnızca listedeki yollarda; CSRF kontrolü `DELETE`'e de uygulanır, gövde iletilmez). Kategori/marka yazma uçları listede yok (yönetim ekranı sonraki dilim).

### Oturumsuz davet uçları

`POST /api/invitations/lookup` ve `/accept` (`frontend/src/server/public-invitation.ts`) oturum okumaz ve başlatmaz; davetli genelde oturumsuzdur. `/api/bff` üzerinden bu yollar reddedilir. CSRF kontrolü (`Origin`, `Sec-Fetch-Site`, `x-tm-csrf`) her istekte yapılır; gövde JSON nesnesi olmalı (64 KB sınırı). Backend'e yalnızca `token` (lookup) veya `token`, `name`, `password` (accept) gider; başka alanlar atılır. Hız sınırı backend'de, `server.mjs`'nin belirlediği istemci IP'sine göredir. Yanıt `relay` ile döner: yalnızca durum, JSON gövde ve `Retry-After`; `Cache-Control: no-store`. `/invite/:path*` sayfaları `Referrer-Policy: no-referrer` ile sunulur, URL'deki token `Referer` ile sızmaz.

### Gerçek istemci IP'si

Next.js, istemcinin gönderdiği `X-Forwarded-For`'u değiştirmeden geçirir (doğrulandı). Bu yüzden `frontend/server.mjs`, Next.js'ten önce:

- İstemcinin gönderdiği `X-Forwarded-*`, `X-Real-IP`, `Forwarded` başlıklarını siler.
- IP'yi soket adresinden ve yalnızca `BFF_TRUST_PROXY` listesindeki proxy'lerin `X-Forwarded-For` zincirinden belirler (`proxy-addr`; `true` ve hop sayısı reddedilir).
- Sonucu yalnızca BFF'in okuduğu iç başlığa yazar. BFF bu IP'yi backend'e `X-Forwarded-For` olarak iletir; backend `TRUST_PROXY` ile yalnızca BFF'ten gelen bu başlığa güvenir.

| Ortam | `BFF_TRUST_PROXY` | Backend `TRUST_PROXY` |
|---|---|---|
| Geliştirme (tek makine) | boş | `loopback` |
| Production | load balancer IP/CIDR | Next.js sunucularının IP/CIDR'ı |

### HTTPS

Production'da (`NODE_ENV=production`) HTTP istekleri reddedilir: `GET/HEAD` → `308` HTTPS'e yönlendirme, diğerleri → `426 HTTPS_REQUIRED`. Protokol yalnızca soketten veya güvenilen proxy'nin `X-Forwarded-Proto`'sundan alınır. HSTS (`max-age=31536000; includeSubDomains`) gönderilir. `APP_ORIGIN` production'da `https` olmak zorundadır.

### Sayfa koruması

`frontend/src/proxy.ts` (Next.js 16'da middleware'in yeni adı) oturum cookie'si olmayan kullanıcıyı korumalı sayfalardan `/login`'e yönlendirir. Bu yalnızca kullanıcı deneyimi içindir: asıl kontrol her veri isteğinde BFF ve backend'dedir. Girişten sonraki `?next=` yönlendirmesi yalnızca uygulama içi yolları kabul eder (açık yönlendirme yok).

### Güvenlik başlıkları

`frontend/next.config.ts` tüm sayfa ve BFF yanıtlarına ekler:

- `Content-Security-Policy`: `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `connect-src 'self'`; production'da `upgrade-insecure-requests`. Dış kaynak (CDN, font, analitik) yok.
- `X-Frame-Options: DENY` (eski tarayıcılar için; `frame-ancestors` ile aynı karar).
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (kamera, mikrofon, konum, ödeme kapalı), `Cross-Origin-Opener-Policy: same-origin`. `X-Powered-By` gönderilmez.

Bilinen sınır: Next.js satır içi başlatma script'leri kullandığı için `script-src` şu an `'unsafe-inline'` içerir (geliştirmede ek olarak `'unsafe-eval'` ve HMR için `ws:`). Canlıya çıkmadan önce `proxy.ts`'te istek başına nonce üreten CSP'ye geçilmeli (§4 kontrol listesi).

## 6. E-posta

Kod: `backend/src/mail/`. Diğer modüller yalnızca `MailService.send({ to, subject, html, text })` kullanır.

- **Taşıyıcı:** `MAIL_TRANSPORT=smtp` (nodemailer) veya `log`. `log` mesaj içeriğini yazmaz, yalnızca maskeli alıcı (`a***@ornek.com`) ve konuyu loglar; davet bağlantısı ve token hiçbir logda yer almaz. **Production'da `log` reddedilir** (uygulama açılmaz).
- **TLS:** Production'da düz SMTP reddedilir: `SMTP_SECURE=true` (doğrudan TLS) ya da STARTTLS zorunlu (`SMTP_REQUIRE_TLS`, production'da varsayılan `true`; `false` verilirse uygulama açılmaz). Sertifika doğrulaması her zaman açıktır. Production'da `MAIL_FROM` zorunlu.
- **Zaman aşımı:** Bağlantı, karşılama ve soket için 10 sn; tek gönderim en fazla 10 sn sürer. Hata `MailDeliveryError` olarak döner ve yalnızca kısa kod taşır: `SMTP_TIMEOUT`, `SMTP_REJECTED` (5xx / zarf reddi), `SMTP_UNAVAILABLE` (bağlantı, TLS, kimlik doğrulama). Ham SMTP yanıtı hata mesajına ve veritabanına girmez.
- **Başlık enjeksiyonu:** Alıcı tek düz adres olmalı (liste, görünen ad, satır sonu yok); konu satır sonu içeremez.
- **Yapılandırma hataları:** Mesajlarda `SMTP_PASSWORD` değeri yer almaz.
- **Geliştirme:** Mailpit (`docker/docker-compose.yml`, `axllent/mailpit:v1.21`, yalnızca `127.0.0.1`: SMTP `1025`, arayüz/API `8025`). Hiçbir e-posta dışarı çıkmaz. Testler log taşıyıcısını veya yerel sahte SMTP sunucusunu kullanır; gerçek SMTP bilgisi kullanılmaz.

## 7. Davetler

Kod: `backend/src/invitations/`. Tasarım: [kullanıcı yönetimi spec'i](superpowers/specs/2026-10-28-user-management-design.md) "Davet akışı".

- **Token:** 32 bayt rastgele (base64url), veritabanında yalnızca SHA-256 hash'i (`token_hash`). Düz token yalnızca e-postadaki bağlantıda (`APP_ORIGIN/invite/<token>`) bulunur; log, audit ve API yanıtlarında yoktur. Yeniden gönderme yeni token üretir, eski bağlantı geçersiz olur. Süre `INVITATION_TTL_HOURS` (varsayılan 168, en çok 720). Production'da `APP_ORIGIN` https olmalı.
- **Tek kullanım:** kabul `UPDATE ... WHERE status='pending' AND expires_at > now() AND token_hash = ...` ile koşullu geçiş yapar; eş zamanlı istekler satır kilidinde bekler ve 0 satır görür. İptal edilmiş, süresi dolmuş, kullanılmış ve bilinmeyen token tek tip `404 INVITATION_INVALID` alır.
- **Yetki yükseltme:** davet edenin rolü veritabanından okunur ve `canGrant` ile kontrol edilir (JWT `perms`'e güvenilmez): Owner'a davet yok, Admin'i yalnızca Owner davet eder, Admin firma rollerini verir. Yeniden gönderme ve iptal de aynı kontrolden geçer (Admin, Owner'ın Admin davetine dokunamaz). Kabulde davet edenin hâlâ aktif üye olduğu (`FOR SHARE` kilidiyle) ve rolü hâlâ verebildiği (rol aynı transaction içinden okunur) yeniden doğrulanır; lookup da davet eden aktif değilse aynı tek tip `INVITATION_INVALID`'i döner; mağaza ve firmalar yeniden okunur (pasif firmalar atlanır, hiç kalmazsa geçersiz).
- **Tenant izolasyonu:** tenant içi uç noktalar Prisma tenant eklentisiyle süzülür; başka tenant'ın daveti veya firma kimliği `404`. Herkese açık lookup/accept token hash'iyle tek satırı sistem bağlamında bulur (`invitations.repository.ts`, izin listesinde); sonraki her şey davetin tenant bağlamında çalışır.
- **Hesap varlığı sızmaz:** davet oluşturma yanıtı, e-postanın başka tenant'ta hesabı olup olmadığına göre değişmez (yalnızca bu tenant'taki üyelik `409 ALREADY_MEMBER` / `MEMBERSHIP_INACTIVE` döner; tenant içi bilgi). `accountExists` yalnızca geçerli token sahibine gösterilir. Hız sınırı anahtarları yalnızca IP'ye bağlıdır.
- **Mevcut hesapla kabul:** geçerli token **ve** hesabın şifresi gerekir; yanlış şifre `401`, davet `pending` kalır. Yanlış şifreler `/auth/login` ile **aynı** hesap/IP kilidine sayılır (`AuthRateLimitService.beforeLogin`, anahtarlar yalnızca e-posta ve IP; Redis yoksa fail-closed): davet, mevcut bir hesabın şifresini denemek için kullanılamaz ve kilit her iki uç noktada birlikte geçerlidir. Hesap kontrolü ile kabul transaction'ı arasında aynı e-postayla hesap açılırsa (ör. başka tenant'ın daveti aynı anda kabul edildi) transaction geri alınır, `409 ACCOUNT_EXISTS` döner, davet `pending` kalır; istemci mevcut hesap akışıyla (şifreyle) tekrar dener. Kabul `email_verified_at`'i doldurur. Pasif veya silinmiş global hesap kabul edemez.
- **Atomiklik:** üyelik, roller, firma atamaları, `email_verified_at`, davet durumu ve audit tek transaction'dadır; hata olursa hiçbiri yazılmaz.
- **Oturum:** kabul token çifti döndürmez ve mağaza değiştirmez.
- **Hız sınırı:** `lookup` ve `accept` IP başına 10/dk (Redis, fail-closed). Yeniden gönderme sınırları USR-T10b'de.
- **Kabul edilen risk — e-posta gaspı:** kayıtta e-posta doğrulaması olmadığından biri başkasının e-postasıyla önceden hesap açmışsa gerçek sahip daveti kabul **edemez**: lookup "hesap var" der, kabul o hesabın şifresini ister. Saldırgan token'ı görmediği için yetki sızıntısı yoktur, yalnızca engelleme vardır. **USR-19 (şifre sıfırlama / e-posta doğrulama) gelene kadar gerçek sahip için kurtarma yolu yoktur**; destek elle müdahale etmelidir.
- **Kalan risk:** gönderim istek içinde (outbox yok).

## 8. Kullanıcı yönetimi (USR-T11a)

Kod: `backend/src/users/`.

- **Yetki yükseltme:** işlemi yapanın tenant rolü ve `users:manage` izni her değişiklikte transaction içinde veritabanından okunur (JWT `perms`'e güvenilmez). Verilebilecek roller `canGrant` ile sınırlıdır: Owner verilmez, Admin'i yalnızca Owner verir/kaldırır, Admin yalnızca firma rollerini yönetir ve Owner'a/başka Admin'e dokunamaz. Kimse kendi erişimini değiştiremez veya kendini pasife alamaz.
- **Owner politikası (kullanıcı kararı 2026-10-30):** Owner'ın rolü ve erişimi değiştirilemez (`OWNER_IMMUTABLE`); son aktif Owner değilse başka bir Owner tarafından pasife alınabilir. Sahiplik devri (USR-21): yalnız Owner, parola (ve açıksa 2FA kodu) yeniden istenir, deneme sınırlıdır; üyelik satır kilitleriyle tek transaction, mağaza hiçbir an sahipsiz kalmaz.
- **Son Owner, eş zamanlı:** her değişiklik işlemi yapanın, hedefin ve tüm Owner'ların üyelik satırlarını `FOR UPDATE` ile `user_id` sırasıyla kilitler (aynı kümeleri kilitleyen iki istek kilitlenmez), aktif Owner sayısını kilitten sonra okur. İki Owner'ın birbirini aynı anda pasife alması en çok birinde başarılı olur; diğeri kilitte bekler, kilitten sonra kendini pasif görür ve `403` alır; `LAST_OWNER` (`409`) ek bir savunmadır (sıralı isteklerde aktif başka bir owner işlemi yaptığı için oluşmaz). Yetkisi olmayan aktör hedefin üyeliğini öğrenemez: aktör kontrolü `404`'ten önce yapılır.
- **Oturum:** pasife alma `auth_version`'ı artırır ve kullanıcının **yalnızca bu tenant'taki** refresh token'larını iptal eder; erişim değişikliği `auth_version`'ı artırır (eski izinli token `TOKEN_STALE`).
- **Tenant izolasyonu:** hedef üyelik kilit sorgusunda tenant ile süzülür; başka tenant'ın üyesi ve bilinmeyen kimlik aynı `404`'ü alır. Firma kimlikleri bu tenant'ın aktif firmalarıyla doğrulanır.
- **Audit:** `ROLE_CHANGED`, `COMPANY_ACCESS_CHANGED`, `MEMBERSHIP_DEACTIVATED`/`ACTIVATED`; içerikte yalnızca rol anahtarları, firma kimlikleri ve durum vardır (token, hash, e-posta yok).

## Secret yönetimi ve yapılandırma doğrulaması (INF-13)

**Açılış doğrulaması.** Backend `src/config/env.validation.ts` (`main.ts` içinde `NestFactory.create`'ten önce; `EnvValidationCheck` ikinci koruma) ve frontend
`src/server/env.ts` tüm sorunları tek seferde listeler; değerleri asla yazmaz.

| Kural | Her ortam | Yalnız `NODE_ENV=production` |
|---|---|---|
| `JWT_ACCESS_SECRET` ≥ 32 karakter | ✔ | ek olarak zayıf/yer tutucu değer reddi |
| `DATABASE_URL` geçerli `postgresql://` | ✔ | `tm_app` rolü (postgres/tm_migrator değil), şifre ≥ 16 ve güçlü |
| `REDIS_URL` geçerli `redis(s)://` | tanımlıysa | zorunlu, şifre ≥ 16 ve güçlü (backend ve BFF) |
| `SYNC_LIVE_CALLS`, `QUEUE_WORKERS`, `ENFORCE_HTTPS` true/false | ✔ | `SYNC_LIVE_CALLS` açıkça verilmeli |
| `SESSION_SECRET` ≥ 32 | ✔ (BFF) | güçlü (BFF). JWT ile aynılık yalnız backend env'inde varsa denetlenir; farklılığı üretici garanti eder |
| `STORAGE_SECRET_KEY` | — | `STORAGE_BUCKET` varsa ≥ 20 ve güçlü |
| `SMTP_PASSWORD` | — | `SMTP_USER` varsa ≥ 12 ve güçlü |

"Zayıf": kısa, `change-me`/`secret`/`password`/`example`/`<...>` gibi şablon değer, `test`/`dev`/`local` ile başlayan
ya da 10'dan az farklı karakter. Bu kural **en iyi çaba** korumasıdır, güç garantisi değildir; prod secret'ları yalnız üreticiyle oluşturulur. Modül doğrulamaları (CORS/TLS/proxy, SMTP, depolama, `CHANNEL_KEKS`) ayrıca çalışır.

**`NODE_ENV=production` şart.** Prod kontrollerinin tamamı (bu tablo, CORS/TLS, SMTP, depolama, DB rolü) yalnız bu değerle çalışır; üretici dosyaya yazar; prod compose (INF-11) da ayrıca vermelidir. Değer yoksa kontroller atlanır.

**Üretme.** `node deploy/generate-secrets.mjs <repo-dışı-dosya>`: DB/Redis/MinIO şifreleri, JWT/oturum secret'ları, `TOTP_ENCRYPTION_KEY` (prod'da zorunlu; yoksa uygulama açılmaz),
`CHANNEL_KEKS` + `CHANNEL_KEK_ACTIVE` ve bağlantı URL'leri; URL-güvenli rastgele değerler (256 bit), her çalıştırmada farklı KEK kimliği, POSIX'te mod 600 (Windows'ta izinler elle kısıtlanır), var olan dosyanın
üzerine yazmaz, sembolik bağlantıları çözerek repo içine yazmayı reddeder, değer yazdırmaz.

**Saklama (prod).** Sunucuda `/etc/pazarvision/secrets.env` (`root:root`, `600`), Docker `env_file` ile verilir; repo,
imaj, CI ve log'larda secret yok. `CHANNEL_KEKS`'in çevrimdışı şifreli kopyası ayrı tutulur (kaybı = tüm pazaryeri
kimlik bilgilerinin kaybı). Harici secret manager (Vault/Infisical, Türkiye'de kendi sunucumuzda) ikinci aşama.

**Rotasyon.** `JWT_ACCESS_SECRET`: değiştirince tüm erişim token'ları geçersiz (kullanıcılar refresh ile döner).
`SESSION_SECRET`: tüm BFF oturumları kapanır. DB/Redis şifreleri: önce rolde/sunucuda değiştir, sonra env ve yeniden
başlat. `CHANNEL_KEKS`: yeni anahtar eklenir, `CHANNEL_KEK_ACTIVE` yeni kimliğe alınır, DEK'ler yeniden sarılır
(INT-01), eski anahtar en son kaldırılır.

## Kanal kimlik bilgileri (INT-01)

Pazaryeri API anahtarları `channel_accounts` tablosunda **zarf şifrelemesiyle** saklanır (`backend/src/channels/credential-cipher.ts`):

- Her kayıt için rastgele bir veri anahtarı (DEK, AES-256-GCM) üretilir; kimlik bilgileri bu anahtarla şifrelenir. DEK, yapılandırmadaki anahtar şifreleme anahtarıyla (KEK) şifrelenip saklanır. Düz metin veritabanına hiç yazılmaz.
- İki katman da `tenant_id`, hesap kimliği ve kanal kodunu doğrulanan ek veri (AAD) olarak bağlar: başka bir tenant'a veya hesaba kopyalanan şifreli veri çözülemez.
- API kimlik bilgilerini yalnızca yazar. Yanıtlarda ve audit kayıtlarında yalnızca maskeli değer (`••••1234`) bulunur. Çözme yalnızca adapter'lar için `ChannelsService.credentialsFor` ile yapılır; sonuç loglanmaz ve HTTP'ye dönmez.
- Yetki: yalnızca tenant rolü `channels:manage` izni verenler (Owner, Admin) görür ve değiştirir; firma rolleri `403`, başka tenant'ın firması `404`.
- Anahtarlar: `CHANNEL_KEKS` (`kimlik:base64`, virgülle) ve `CHANNEL_KEK_ACTIVE`. Geçersiz değerle uygulama açılmaz; boşsa kayıt `503 CHANNEL_CRYPTO_UNAVAILABLE` döner, production'da açılmaz.
- Rotasyon (sunucuda root, `/opt/pazarvision`; önce `set -a; . /etc/pazarvision/deploy.env; set +a; export APP_TAG=$(cat /var/lib/pazarvision/current)`):
  1. `secrets.env`: `CHANNEL_KEKS`'e yeni anahtarı **ekleyin** (eskisi kalır), `CHANNEL_KEK_ACTIVE` yeni id olsun; `docker compose -f deploy/docker-compose.prod.yml up -d --no-build --no-deps backend` (`restart` env dosyasını okumaz).
  2. `docker compose -f deploy/docker-compose.prod.yml exec backend node dist/channels/rewrap-keys.cli.js`. İlk satırdaki etkin anahtar yeni id olmalı.
  3. Yalnız çıkış 0 ve "eski anahtarda kalan: 0" ise eski anahtarı `CHANNEL_KEKS`'ten kaldırın ve backend'i adım 1'deki komutla yeniden oluşturun. Silinmiş e-fatura hesapları taşınmaz (uygulama onları çözmez).
  Eski anahtarın çevrimdışı kopyasını, onunla alınmış yedekler silinene kadar (en az 35 gün) saklayın; yoksa o yedeklerdeki kimlik bilgileri açılamaz.
- Sınır: Sürüm A'da KEK ortam değişkenindedir. Production öncesi KMS gerekir (INF-13, R-25).
- Silme: soft delete canlı satırdaki şifreli veriyi ve sarılı DEK'i rastgele baytlarla ezer; API ve adapter'lar artık çözemez. Eski satır sürümleri, WAL ve yedekler vacuum/saklama süresi dolana kadar eski baytları tutar ve yerel KEK ile çözülebilir kalır. Gerçek "kripto-imha" KMS gerektirir (INF-13, R-25).

### Not: stok fonksiyonları (INV-02)

`stock_reserve` / `stock_release` / `stock_consume` `SECURITY DEFINER`'dır ve `tm_app` tarafından çalıştırılabilir. Tenant'ı parametre olarak alırlar ve aynı işlemde `app.tenant_id` ile eşleşmesini isterler; ancak `tm_app` ham SQL ile bu ayarı kendisi de yapabilir. Bu nedenle tenant sınırı veritabanında değil uygulamadadır: çağrılar yalnızca `backend/src/inventory/inventory.repository.ts` içinden, `TenantContext.requireTenantId()` ile yapılır (runAsSystem allowlist'inde). RLS gelene kadar kabul edilmiş risk; SQL enjeksiyonu yoksa istismar edilemez.

### Loglama (OPS-01)

- Tüm backend logları `AppLogger` (`backend/src/common/app-logger.ts`) üzerinden yazılır; her mesaj, bağlam ve yığın izi önce `redact()`'ten geçer: Bearer/Basic başlıkları, JWT, parola/sır/token/anahtar alanları (`key=value`, JSON), bağlantı dizesindeki parola, e-posta (`a***@alan`), TR IBAN, telefon, TCKN, 40+ karakterlik hex/base64 anahtarlar maskelenir (`redact.spec.ts` otomatik testi).
- Üretimde (`NODE_ENV=production`) veya `LOG_FORMAT=json` ile satır başına bir JSON nesnesi: `{ time, level, context, msg, requestId, userId, stack? }`. Geliştirmede okunur metin (yine maskeli).
- Her istek `X-Request-Id` taşır: gelen değer yalnızca `[A-Za-z0-9._-]{8,64}` ise korunur, değilse yeni UUID üretilir (log enjeksiyonu yok). Erişim logu: yöntem, sorgu dizesi olmadan yol, durum, süre.
- Hata gövdesi değişmedi (`{ error: { code, message, details } }`); istek kimliği yalnızca yanıt başlığında — hesap varlığını sızdırmama testleri (birebir aynı gövde) korunur.
- Harici hata izleme (Sentry vb.) kurulmadı: dış servis ve hesap gerektirir (kullanıcı kararı).


### USR-T11b profil okuma

`GET /users` ve `GET /users/:userId`, `users:read` izni ister; global guard hedef sorgusundan önce çalışır. Detay global kullanıcı tablosunda ID aramaz; MembershipsRepository mevcut tenant'ın üyeliği üzerinden yalnız id/ad/e-posta/lastLoginAt ve üyelik durumunu seçer. Olmayan/yabancı kullanıcı aynı 404 NOT_FOUND alır; yetkisiz kullanıcı iki durumda da 403 alır. UsersService açık alan eşlemesiyle döner; parola/hash/token/auth_version ve diğer tenant rolleri dönmez. Son giriş global hesap alanıdır; giriş yapılan mağaza, IP ve oturum içermez. Okuma yeni audit veya DB yazısı üretmez.

## Müşteri kişisel verisi (CRM-01, KVKK)

- Saklama: yalnızca şifreli (DATABASE.md "Müşteriler"). Loglara, hata mesajlarına, sync istatistiklerine ve audit `before/after` alanlarına kişisel veri yazılmaz.
- İzinler: `customers:read` maskeli görünüm (sipariş okuyabilen tüm roller). `customers:pii` açık görünüm ve anonimleştirme: Owner (`*`), Admin, Operasyon (kargolama), Muhasebe (fatura). Görüntüleyici yalnızca maskeli görür.
- Maskeleme sunucuda yapılır: kayıt bellekte çözülür, yanıta yalnızca maske girer. Örnek: `A*** Y***`, `a***@g***.com`, `+90 5** *** ** 12`, adres yalnızca `İlçe / İl`.
- Açık görünüm yalnızca istekle (`?reveal=true`) ve `customers:pii` ile; her açık okuma `PII_READ` audit kaydı (müşteri id, alan listesi; değerler değil). Yanıt `Cache-Control: no-store`.
- Açık okuma kullanıcı başına dakikada 30 (`customer-reveal`); liste en fazla 50 satır (her satır maskelemek için bellekte çözülür, açık değer yanıta girmez).
- Anahtar rotasyonu: eski KEK kaldırılmadan önce `rewrap-keys.cli.js` çalıştırılır (yukarıdaki sıra); müşteri verisi de buna dahildir (R-30).
- `CHANNEL_KEKS` yoksa müşteri kişisel verisi saklanmaz (uyarı logu yalnızca id içerir).
- Anonimleştirme `POST /customers/:id/anonymize` (`customers:pii`), geri alınamaz, `PII_ERASED` audit.

## Panel kullanıcısı KVKK hakları (OPS-05)

- **Aydınlatma ve onay:** Kayıt `privacyNoticeVersion` ister; backend yalnızca güncel sürümü (`backend/src/legal/privacy-notice.ts`) kabul eder (422). Kabul, kayıt transaction'ında `CREATE PrivacyNoticeAcceptance` audit satırıyla (sürüm + zaman) kanıtlanır. Metin herkese açık `/aydinlatma-metni` sayfasında; frontend ve backend sürümünün eşitliği testle denetlenir. Metin **taslaktır**, hukuki onaydan önce yayına alınmaz.
- **Dışa aktarma:** `GET /auth/me/export` yalnızca çağıranın kendi profilini (şifre özeti ve token yok), üyeliklerini ve saklama sürelerini döner; `PII_READ` (entityType `PersonalDataExport`) audit'i değer içermez. Başka kullanıcı için dışa aktarma ucu yoktur.
- **Silme talebi:** `POST /auth/me/erase` şifreyi yeniden doğrular (kullanıcı başına saatte 5 deneme), yanlışsa 403 `INVALID_PASSWORD`. Kullanıcı silinmemiş (aktif veya askıdaki) bir mağazanın aktif sahibiyse 409 `OWNER_CANNOT_ERASE`; mağaza sahipsiz kalmaz. Tek system transaction'da (kullanıcı satırı + tüm üyelikler `FOR UPDATE`): üyelikler pasif, `auth_version` artırılır (erişim token'ları geçersiz), tüm refresh token'lar iptal, kullanılmamış e-posta token'ları harcanır; bu adrese giden bekleyen davetler iptal edilir ve kullanıcının kabul ettiği veya ona gönderilmiş tüm davetlerin e-postası silinmiş adresle değiştirilir (invitations modülü auth'a bağımlı olduğundan bu güncelleme `AccountsService.anonymize` içinde, bilinçli modül sınırı istisnası); ad `Silinmiş kullanıcı`, e-posta `silinmis-<id>@erased.invalid`, şifre özeti bilinmeyen rastgele bir sırrın özeti, `is_active=false`, `deleted_at` dolar. Satır silinmez (audit, üyelik ve sipariş referansları bütün kalır). Commit sonrası etkilenen her mağazaya `PII_ERASED` audit satırı (yalnızca kullanıcı id); audit yazılamazsa loglanır, silme geri alınmaz. BFF `/api/auth/account/erase` başarıdan sonra sunucu oturumunu ve çerezi siler.
- **Davet kabulü (OPS-05 takip):** `POST /invitations/accept` (yeni ve mevcut hesap) ve `POST /invitations/accept-as-current` güncel `privacyNoticeVersion` ister (422; davet `pending` kalır). Kabul, davet transaction'ında o mağazaya `CREATE PrivacyNoticeAcceptance` (sürüm + davet id) audit satırıyla kanıtlanır.
- **Askıdaki mağaza sahibi:** Sahiplik kontrolü yalnızca silinmiş mağazaları dışlar; pasif (askıya alınmış) mağazanın aktif sahibi de 409 `OWNER_CANNOT_ERASE` alır, mağaza yeniden açıldığında sahipsiz kalmaz.
- Çift gönderimde ikinci silme hiçbir şey değiştirmez ve audit yazmaz; kilitten sonra eşzamanlı oluşan üyelik de aynı transaction'da pasife alınır.
- **Bilinen sınır:** Audit satırlarının `after` alanında (ör. kayıt `CREATE User`, davet) ad/e-posta bulunabilir; audit değişmez olduğu için silme bunlara dokunmaz (R-33). Saklama süresi dolan audit satırlarını temizleyen iş henüz yok.

### KVKK saklama süreleri (taslak, hukuki onay bekliyor)

Kaynak `backend/src/legal/retention.ts`; kullanıcıya dışa aktarmada gösterilir.

| Veri | Süre |
|---|---|
| Hesap bilgileri (ad, e-posta) | Hesap açıkken; silme talebinde hemen anonimleştirilir |
| İşlem (audit) kayıtları | 10 yıl; değiştirilemez, hesap açılış ve davet kayıtlarında ad ve e-posta bulunabilir (R-33) |
| Oturum (refresh token) | Süresi dolunca geçersiz; silme talebinde hemen iptal |
| Alıcı (son müşteri) bilgileri | Mağaza adına; mağaza talebinde anonimleştirilir |
| Sipariş ve fatura kayıtları | 10 yıl (VUK, TTK) |


## Ödeme sağlayıcı (SUB-02)

- Kart verisi sistemimize girmez: müşteri sağlayıcının barındırılan ödeme sayfasında öder; yalnızca sağlayıcı kimlikleri (`sessionId`, `providerPaymentId`) tutulur. PCI kapsamı sağlayıcıdadır.
- Tutarlar tam sayı kuruş; `idempotencyKey` (tenant başına) aynı ödeme oturumunu döndürür, aynı anahtarla farklı tutar/plan `INVALID_INPUT`.
- Webhook'lar imzalı: HMAC-SHA256 (`timestamp.body`), sabit zamanlı karşılaştırma, ±5 dk zaman penceresi (tekrar oynatma koruması). Doğrulanamayan gövde olay olarak işlenmez (`WEBHOOK_INVALID`). Zaman penceresi içindeki tekrarları durdurmaz: çağıran `eventId` ile tekrarları ayıklamak zorundadır (webhook ucu gerçek sağlayıcıyla gelir). `getPayment` tenant kimliği ister; başka tenant’ın oturumu `NOT_FOUND`.
- Açık risk: `returnUrl` yalnız `https` kontrol edilir; gerçek sağlayıcıyla birlikte panel alan adı allowlist’i eklenecek.
- `PAYMENT_PROVIDER` varsayılanı `none`. `mock` yalnız `NODE_ENV` `development` veya `test` iken açılır; başka her değerde (boş dahil) açılış hatası (fail-closed). `PAYMENT_WEBHOOK_SECRET` en az 32 karakter, commit edilmez.
- Hata yanıtları yalnız kod taşır; sağlayıcı metinleri ve sırlar dışarı verilmez.

## AI sağlayıcısı (AIE-01, AIU-02)

- Varsayılan `AI_PROVIDER=rule`: hiçbir veri dışarı çıkmaz.
- `openai-compatible` açılırsa ürün metni ve görselin küçültülmüş, meta verisiz kopyası üçüncü taraf sağlayıcıya gönderilir. Sağlayıcı yurt dışındaysa bu KVKK kapsamında yurt dışına aktarımdır; prod'da açılmadan önce aydınlatma metni ve sağlayıcı sözleşmesi tamamlanmalıdır (görselde kişi bulunabilir).
- Metinlerde sır/kişisel veri maskelenir; görsel içeriği maskelenmez.

## Platform yöneticisi (OPS-04, aşama 1)

Tasarım: `docs/superpowers/specs/2026-12-13-ops04-platform-admin-design.md`.

- Yönetici `users` tablosunda değildir (`platform_admins`); yalnız sunucudaki `dist/platform/create-admin.cli.js` ile oluşturulur, kapatılır, TOTP'si sıfırlanır. Parola stdin'den okunur.
- `POST /api/v1/platform/auth/login` (e-posta, parola, TOTP), `GET …/me`, `POST …/logout`. Belirteç `PLATFORM_JWT_SECRET` ve `aud=platform` ile 15 dakika; yenileme yoktur. Her istekte `is_active` ve `auth_version` okunur.
- `PLATFORM_JWT_SECRET` yoksa, 32 karakterden kısaysa veya `JWT_ACCESS_SECRET` ile aynıysa uçlar 404 döner. `PLATFORM_IP_ALLOWLIST` isteğe bağlıdır.
- Tüm hatalar aynı 401'i döner. Her deneme kontrolden önce sayılır; 5 hatada 15 dakika kilit. IP başına dakikada 30 istek. TOTP adımı tek kullanımlıktır.
- `platform_audit_logs` yalnız eklemeye açıktır (tetikleyici ve rol yetkisi).
- Bilinen sınır: e-postayı bilen biri hatalı denemelerle yöneticiyi 15 dakikalığına kilitleyebilir.

## Portal erişimi (OPS-04, aşama 2)

- Portallar `efatura`, `panel`, `trendyol`. Mağazada `tenant_modules` satırı yoksa erişim eskisi gibidir: `panel` `pazarvision_enabled`'dan; `efatura` FaturaKes planından veya panele dahil olarak; `trendyol` iki üründen birinden (FaturaKes sipariş çeker).
- Satır varsa yalnız `active` ve dönemi bitmemiş olan açıktır. `trendyol` `panel` ister (hiç paneli olmamış fatura-only mağaza hariç). Kontrol her istekte sunucudadır; kanal kimlik bilgisi de kapalı portalda çözülmez.
- Son açık portal kapatılamaz (mağazayı kapatmak askıya almaktır). Portal satırının ezdiği `set-product` değişikliği reddedilir.
- Aşama 4 notu: varsayılan açık bir portala `pending_payment` satırı yazmak ödeme bitene kadar onu kapatır.
- Kapalı pazaryeri portalı: uçlar ve yeni kanal hesabı 403, kuyruktaki senkron işi `CHANNEL_PORTAL_CLOSED` ile düşer. Veri silinmez; uygulama rolü satır silemez.
- Her değişiklik mağazanın denetim kaydına yazılır. Değiştiren uç henüz yoktur (aşama 3).
- Bilinen sınır: kuyrukta bekleyen içe aktarma işi `panel` kapansa da tamamlanır.
- Prod compose: internete açık frontend container'ı ortak secrets dosyasından yalnız `REDIS_URL` ve `SESSION_SECRET` alır; diğerleri boşaltılır, CI bunu denetler. Açık: postgres/redis/minio (iç ağ) dosyanın tamamını alır.

## Pazaryeri webhook'u (INT-04)

- Trendyol istek imzalamaz; kayıtta verilen API anahtarını `x-api-key` ile gönderir. Anahtar hesap başına `HMAC(WEBHOOK_SECRET, tenant:hesap)` ile türetilir, saklanmaz, sabit zamanlı karşılaştırılır.
- Gövdeye güvenilmez: geçerli çağrı yalnız o hesabın sipariş çekme işini kuyruğa koyar (hesap başına dakikada en çok bir). Tekrar oynatma veri değiştirmez.
- Kabul edilen sınır: hesap bazında anahtar yenileme yok; sızıntıda `WEBHOOK_SECRET` değiştirilir ve tüm hesaplar yeniden kaydedilir.

## OPS-07 güvenlik denetimi (2026-12-16)

Bağımsız salt-okunur kod incelemesi. CRITICAL veya kiracılar arası sızıntı bulunmadı. Canlı sunucuya sızma testi yapılmadı.

Kapatılanlar:

- Mağazanın "yöneticilere 2FA zorunlu" ayarı artık `JwtAuthGuard` içinde uygulanıyor; 2FA kurmamış owner/admin `403 TWO_FACTOR_ENROLMENT_REQUIRED` alır (kurulum, `me`, çıkış ve mağaza değiştirme açık).
- 2FA kurulumu (`POST /auth/2fa/setup`) parola ister.
- Rapor zamanlamaları: liste firma yetkisiyle sınırlı; durdurma ve "şimdi gönder" yalnız oluşturan veya kullanıcı yöneticisi; aynı rapor 5 dakikada bir gönderilir.
- İkinci adımdan sonra giriş hata sayacı sıfırlanır.
- Bağımlılıklar: backend üretim bağımlılıklarında `npm audit` 0 bulgu.

Açık (LOW / orta bağımlılık):

- ORTA (kalıntı): henüz 2FA kurmamış bir yöneticinin parolasını ele geçiren kişi kendi doğrulayıcısını kurup erişebilir. 2026-12-16: 2FA açılınca hesap sahibine e-posta uyarısı gider (fark edilir, engellenmez); kurulumda e-posta kodu hâlâ eklenebilir.
- Konteyner bellek sınırı yok. (Kapandı 2026-12-22: rapor, fatura ve kişisel veri dışa aktarma birlikte kullanıcı başına 20/dk; mutabakat, reklam gideri ve masaüstü FaturaKes içe aktarma birlikte 30/dk, 429.)
- `HSTS_MAX_AGE` yayın sonrası yükseltilecek. (Kapandı 2026-12-22: `images.yml` PR derlemeleri yalnız `contents: read` alır; `packages: write` yalnız `main` yayın işinde.)
- Frontend `exceljs` zincirinde 2 yüksek + 5 orta `npm audit` bulgusu: yalnız tarayıcıda `xlsx.load` kullanılıyor, etkilenen `unzipper` yolu çalışmıyor; güvenli sürüm derlemeyi kırdığı için yükseltilmedi (kabul edilen risk).
