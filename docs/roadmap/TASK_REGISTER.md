# Görev Kaydı (Task Register)

Tüm görevlerin tek kaynağı. Durum güncelleme kuralları: `AGENTS.md` → "Yol haritası ve durum takibi".
Son güncelleme: 2026-11-22 (dev deploy `804886c`; 2026-11-19: USR-T10/T12 PR #79 ile kapandı; USR-T13/T15 kısmen, kalan mobil kart görünümü).

> **Onay durumu:** Yalnızca kullanıcı yönetimi planındaki görevler (`USR-T1`…`USR-T16`, plan: `docs/superpowers/plans/2026-10-28-user-management.md`) ve merge edilmiş işler (INF-01…08, USR-01, USR-02, DSH-01) **onaylı plandır**. Diğer tüm modüller, görevler, tahminler ve tarihler **öneridir, kullanıcı onayı beklemektedir**. Her görevin kaynağı `TASK_REGISTER.md`'deki "Kaynak" sütunundadır.


## Sözlük

**Durum**

| Kod | Anlamı |
|---|---|
| `DONE-MERGED` | Tamamlandı, PR merge edildi (dev ortamında çalışıyor) |
| `DONE-PR` | Tamamlandı ve incelendi, açık PR'da; **merge edilmedi, deploy edilmedi** |
| `DONE-NOT-DEPLOYED` | Merge edildi ama dev/staging/prod'a deploy edilmedi |
| `IN-PROGRESS` | Üzerinde çalışılıyor |
| `PLANNED` | Planlandı, başlanmadı |
| `BLOCKED` | Dış bir koşul bekliyor (onay, erişim, başka görev); neden "Not" sütununda |

**Kaynak:** `Onaylı plan` (kullanıcı yönetimi planı T1–T16 ve merge edilmiş işler; T1–T16 tanımları plandaki gibidir) · `PR #6 güvenlik düzeltmesi (uygulandı)` (USR-17; plan dışı, PR #6'da) · `Öneri (onay bekliyor)` (bu yol haritasının önerisi, onaylanmadan başlanmaz)

**Öncelik:** P0 (sürümü bloklar) · P1 (sürüm için gerekli) · P2 (sürümde olmalı, kaydırılabilir) · P3 (sonraki sürüm)

**Mod:** `FAST` (düşük risk, tek uygulayıcı, ek inceleme yok) · `STANDARD` (uygulayıcı + standart PR kontrolü) · `CRITICAL` (güvenlik / tenant izolasyonu / ödeme / veri migration'ı; bağımsız inceleyici zorunlu). Ayrıntı: `AGENTS.md`.

**Sürüm:** A = MVP · B = Ticari SaaS · C = Gelişmiş SaaS (bkz. `RELEASE_PLAN.md`)

**Tahmin:** iş günü; spec/plan yazımı, uygulama, test, inceleme ve düzeltme döngüsü dahil, dış bekleme (onay, sandbox erişimi) hariç. Varsayımlar: `MASTER_ROADMAP.md` §6.

**Ortak kabul kuralı (her görev):** ilgili testler yeşil; tenant'a ait her sorgu `tenant_id` filtreli; yeni endpoint `API_DOCUMENTATION.md`'de; yeni tablo migration ile ve geri alınabilir; para `decimal` + para birimi; loglarda kişisel veri/gizli bilgi yok. Tabloda yalnızca göreve özgü kriterler yazılır.

**Test kısaltmaları:** U = backend unit, E = backend e2e (izole `tm_` DB), F = frontend unit, P = Playwright, M = migration provası (`backup-and-rehearse.sh`), S = güvenlik/izolasyon testi, L = yük testi.

---

## M01 — SaaS altyapısı ve güvenlik (`INF`)

### INF-E1 Temel altyapı

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INF-01 | Docker dev ortamı (PostgreSQL 16, Redis 7) | P0 | — | — | FAST | A | DONE-MERGED (PR #1) | `docker compose up` ile çalışır | — | Düşük | Onaylı plan |
| INF-02 | NestJS + Prisma iskeleti, Prisma tenant izolasyon eklentisi, auth modülü | P0 | INF-01 | — | CRITICAL | A | DONE-MERGED (PR #1) | Tenant context dışı sorgu `TenantViolationError` | U, E | Yüksek (izolasyon) | Onaylı plan |
| INF-03 | Append-only, tenant-scoped audit log | P0 | INF-02 | — | CRITICAL | A | DONE-MERGED (PR #2) | UPDATE/DELETE DB seviyesinde reddedilir | U, E | Orta | Onaylı plan |
| INF-04 | En az yetkili PostgreSQL rolü (`tm_app`) | P0 | INF-03 | — | CRITICAL | A | DONE-MERGED (PR #2) | Uygulama sahip rolüyle çalışmaz | E | Yüksek | Onaylı plan |
| INF-05 | HTTP katmanı sertleştirme (helmet, CORS, body limit) | P0 | INF-02 | — | STANDARD | A | DONE-MERGED (PR #3) | `SECURITY.md` §2 | E | Orta | Onaylı plan |
| INF-06 | Redis tabanlı auth rate limiting (fail-closed) | P0 | INF-02 | — | STANDARD | A | DONE-MERGED (PR #3) | `SECURITY.md` §3 | U, E | Orta | Onaylı plan |
| INF-07 | Next.js BFF: Redis oturumu, CSRF, açık proxy koruması, güvenlik başlıkları | P0 | INF-02 | — | CRITICAL | A | DONE-MERGED (PR #4) | `SECURITY.md` §5 | F, P | Yüksek | Onaylı plan |
| INF-08 | Yetkisiz erişim / oturum süresi e2e testleri, PR otomasyon kuralları | P1 | INF-07 | — | FAST | A | DONE-MERGED (PR #5) | — | P | Düşük | Onaylı plan |

### INF-E2 Arka plan işleri, CI ve ortamlar

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INF-09 | Kuyruk altyapısı (BullMQ/Redis): tenant context taşıyan job, retry/backoff, ölü kuyruk, idempotency anahtarı | P0 | PR #6 merge | 3 | CRITICAL | A | DONE-MERGED (PR #14, merge `6fef239`; dev `f010233`, 2026-10-30) | Job tenant context'i olmadan çalışamaz; başarısız iş ölü kuyrukta görünür | U, E, S | Yüksek (job'da tenant sızıntısı) | Öneri (onay bekliyor) |
| INF-10 | CI pipeline (GitHub Actions): lint, typecheck, unit, e2e (servis konteynerli PG/Redis), frontend test; PR'da zorunlu kontrol | P0 | — | 2 | STANDARD | A | DONE-MERGED (PR #11, merge `9c405bd`; dev `f010233`, 2026-10-30) | PR'da tüm kontroller otomatik koşar; kırmızı PR merge edilemez | CI | Orta (CI'da secret) | Öneri (onay bekliyor) |
| INF-11 | Staging ortamı ve deploy pipeline (migration `migrate deploy` adımı, onay kapısı, geri dönüş) | P1 | INF-10 | 4 | CRITICAL | B | DONE-MERGED (PR #159, merge `daf5ef9`, dev `daf5ef9`; Docker imajları, prod compose, Caddy, Images/Deploy iş akışları, doğrulanmış yedek, deploy/rollback, yerel staging; bağımsız inceleme CLEAN; `docs/DEPLOY.md`) | Tek komut/iş akışıyla staging deploy; rollback denenmiş | Smoke | Yüksek | Öneri (onay bekliyor) |
| INF-12 | Nesne depolama (S3 uyumlu; dev'de MinIO): tenant önekli anahtar, imzalı URL | P0 | — | 2 | STANDARD | A | DONE-MERGED (PR #77, canlı testler PR #86; dev'de MinIO ile doğrulandı, 2026-11-22) | Bir tenant başka tenant'ın nesnesine imzalı URL üretemez | U, E, S | Orta | Öneri (onay bekliyor) |
| INF-13 | Secret yönetimi ve yapılandırma doğrulaması (prod'da secret manager) | P1 | INF-11 | 2 | CRITICAL | B | DONE-MERGED (PR #157, merge `de3f6e1`, dev `daf5ef9`; açılış doğrulaması `main.ts` + modül, prod zayıf secret reddi, `deploy/generate-secrets.mjs`; bağımsız inceleme CLEAN) | Eksik/zayıf secret ile uygulama açılmaz | U | Yüksek | Öneri (onay bekliyor) |

### INF-E3 Canlı öncesi güvenlik sertleştirmesi

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INF-14 | Redis yüksek erişilebilirlik (replika + failover) ve alarm | P0 | INF-11 | 3 | STANDARD | B | IN-PROGRESS (Sentinel desteği + compose katmanı; yerel kesinti testi 7,4 sn, 2026-12-16; prod kurulumu ve alarm sunucuyu bekliyor) | Birincil Redis düşünce login/oturum < 1 dk içinde döner | Kaos testi | Yüksek (fail-closed kesinti) | Öneri (onay bekliyor) |
| INF-15 | CAPTCHA (kayıt + tekrarlı başarısız login) ve sızmış şifre kontrolü (HIBP k-anonymity) | P1 | — | 2 | STANDARD | B | DONE-MERGED (PR #209 `78732d4`, 2026-12-11) | `SECURITY.md` §4 maddeleri kapanır | U, E | Orta | Tamamlandı (2026-12-11) |
| INF-16 | Nonce tabanlı CSP (`unsafe-inline` kaldırılır) | P1 | — | 2 | STANDARD | B | DONE-MERGED (PR #210 `fd0e376`, 2026-12-11) | `script-src` nonce'lu; sayfalar çalışır | F, P | Orta (XSS) | Tamamlandı (2026-12-11) |
| INF-17 | Prod ağ/TLS yapılandırması: `TRUST_PROXY`, `BFF_TRUST_PROXY`, backend yalnız iç ağ, HTTPS | P0 | INF-11 | 2 | CRITICAL | B | DONE-MERGED | `req.ip` gerçek istemci IP'si (`TRUST_PROXY` + `BFF_TRUST_PROXY` fail-closed prod doğrulaması, Host-header open-redirect/CRLF `421` koruması); backend internetten erişilemez (`docker-compose.prod.yml` & `Caddyfile` ağ izolasyon testleri, `http-security.e2e-spec.ts` 19/19) | Smoke, S | Yüksek | Tamamlandı (2026-12-12) |
| INF-18 | Mağaza değiştirmede Redis hatası: sahte "token hırsızlığı" audit'i ve tüm cihazlardan çıkışın önlenmesi | P0 | PR #6 merge | 2 | CRITICAL | A | DONE-MERGED (PR #10, merge `113b522`; dev `f010233`, 2026-10-30) | Switch sırasında Redis hatası → istek 503, refresh zinciri bozulmaz, `REFRESH_REUSE` audit'i yazılmaz | U, E (Redis hata enjeksiyonu) | Yüksek | Öneri (onay bekliyor) |
| INF-19 | BFF `forceRefresh` yarışı (`stillNeeded`) nedeniyle oturum kapanması | P1 | PR #6 merge | 2 | CRITICAL | B | DONE-MERGED (PR #78; dev `804886c`, 2026-11-22) | Eşzamanlı iki istek tek refresh yapar, oturum açık kalır | F, P | Orta | Öneri (onay bekliyor) |
| INF-20 | Kayıtta `409` ile hesap varlığının sızması (kullanıcı numaralandırma) | P1 | USR-T9 | 1 | CRITICAL | B | DONE-MERGED (PR #81; dev `804886c`, 2026-11-22; kullanıcı onayı 2026-11-16: kayıt oturum açmaz, dolu slug sessizce `-2…` eki alır) | Var olan e-postayla kayıt aynı yanıtı döner, sahibine e-posta gider | E, S | Orta | Öneri (onay bekliyor) |
| INF-21 | Smoke: önceki adım başarısızken (ör. Redis kapalı, kayıt 503) `deploy/smoke.mjs` görsel yükleme (IMG-01) bölümü boş yükleme URL'siyle `TypeError: Failed to parse URL` atıp çöküyor; bağımlı testler `skip` olmalı, betik `SONUÇ` satırını yazmalı | P2 | — | 0,5 | FAST | B | DONE-MERGED (PR #186; dev `b0ebacc`, 2026-12-10) | Önkoşul yoksa IMG-01 testleri atlanır; çökme yok; yalıtılmış koşu (`deploy/smoke-isolated.sh`) Redis kapalı ve açıkken | E | Düşük | Kullanıcı kararı (2026-12-09) |

## M02 — Kullanıcılar, firmalar, roller (`USR`)

### USR-E1 Firma yönetimi

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| USR-01 | Tenant-scoped firma (company) API | P0 | INF-02 | — | CRITICAL | A | DONE-MERGED (PR #3) | — | E | Yüksek | Onaylı plan |
| USR-02 | Firma ekranları (liste, detay, oluştur, düzenle) | P0 | USR-01, INF-07 | — | STANDARD | A | DONE-MERGED (PR #4) | — | F, P | Düşük | Onaylı plan |

### USR-E2 Kullanıcı yönetimi ve çoklu tenant üyeliği

Kaynak: `docs/superpowers/plans/2026-10-28-user-management.md` (T1–T16 numaraları korunur; tanımlar ve kabul testleri plandaki gibidir). Spec: `docs/superpowers/specs/2026-10-28-user-management-design.md`.

**MVP dilimleri (2026-10-29, kullanıcı kararı sonrası):** T9, T10, T11, T12, T13, T15 tanımları onaylı plandaki gibi korunur ve ID'leri değişmez. MVP'nin gerektirdiği en küçük parça `USR-TNa` alt görevi olarak ayrıldı (Sürüm A); orijinal satır yalnızca kalan kısmı (`T9b`…`T15b` olarak anılır) taşır ve Sürüm B'dedir. Bölme önerisi onay bekler; gerekçe: `MVP_PLAN.md` §4.

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| USR-T1 | Aşama 1 migration SQL'i, ön kontroller, doğrulama sorguları (`20261029090000_tenant_memberships`) | P0 | USR-01 | — | CRITICAL | A | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | `verify-after.sql` tüm satırlar ok; rollback provası | M, E | Kritik (veri) | Onaylı plan |
| USR-T2 | Yedek ve izole prova betiği (`backup-and-rehearse.sh`), Aşama 2 SQL hazırlığı (`migrations-pending/`) | P0 | USR-T1 | — | CRITICAL | A | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | Betik çıkış 0, restore kontrolü ok | M | Yüksek | Onaylı plan |
| USR-T3 | ⛔ Onay kapısı — dev DB'de Aşama 1 | P0 | USR-T2 | — | CRITICAL | A | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | Görev yalnızca rapor üretti; dev DB migration'ı sonradan **kullanıcı onayıyla** uygulandı | M | Kritik | Onaylı plan |
| USR-T4 | Global kullanıcı modeli + üyelikle login/register | P0 | USR-T3 | — | CRITICAL | A | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | Plan T4 testleri | U, E | Yüksek | Onaylı plan |
| USR-T5 | Mağaza değiştirme ve üyelik listesi (backend + BFF + seçici) | P0 | USR-T4 | — | CRITICAL | A | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | Plan T5 testleri | U, E, F | Yüksek | Onaylı plan |
| USR-T6 | `auth_version` ile anında oturum geçersizleştirme | P0 | USR-T5 | — | CRITICAL | A | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | Plan T6 testleri | U, E | Yüksek | Onaylı plan |
| USR-17 | Güvenlik düzeltmesi: pasif / soft-delete kullanıcıya login ve refresh'te token verilmemesi, yanlış şifre audit'i arka planda | P0 | USR-T6 | — | CRITICAL | A | DONE-MERGED (PR #6, `140d348`, `946dec0`; merge `f1be19a`; dev `f010233`, 2026-10-30) | Pasif/silinmiş kullanıcı login/refresh → 401, oturumları iptal | U, E | Yüksek | PR #6 güvenlik düzeltmesi (uygulandı) |
| USR-T7 | Rol kataloğu, erişim servisi ve kurallar (`ROLE_CATALOG`, `AccessService`, `canGrant`, son owner koruması) | P0 | PR #6 merge, kullanıcı onayı | 2 | CRITICAL | A | DONE-MERGED (PR #8, merge `cc8b72a`; dev `f010233`, 2026-10-30) | Plan T7 testleri | U | Yüksek (yetki yükseltme) | Onaylı plan |
| USR-T8 | Companies modülünü firma başına role bağla; `auth/me` yetenek bayrakları | P0 | USR-T7 | 2 | CRITICAL | A | DONE-MERGED (PR #9, merge `95b5bdb`; dev `f010233`, 2026-10-30) | Plan T8 testleri (A rolü B'ye erişemez, okuma/yazma ayrımı, eski token `TOKEN_STALE`) | E, S | Yüksek | Onaylı plan |
| USR-T9 | Mail modülü ve Mailpit | P0 | PR #6 merge | 0,5 | STANDARD | B | DONE-MERGED (PR #74; dev `804886c`, 2026-11-22) | Plan T9 testlerinin kalan kısmı. Kalan (USR-T9b): davet e-posta şablonu `renderInvitation` ve testleri. MVP dilimi: USR-T9a | U | Orta | Onaylı plan |
| USR-T9a | Mail modülü çekirdeği: `MailService.send`, SMTP/log transport, `mail.config` (prod'da `log` yasak, TLS zorunlu), Mailpit (docker), URL/token loglanmaz | P0 | PR #6 merge | 1,5 | STANDARD | A | DONE-MERGED (PR #12, merge `f9b5889`; dev `f010233`, 2026-10-30) | Plan T9 testleri (şablon testi hariç); USR-19 ve USR-T10a bunu kullanır | U | Orta | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T10 | Davet servisi (oluştur, yeniden gönder, iptal, lookup, kabul) | P0 | USR-T7, USR-T9 | 1 | CRITICAL | B | DONE-MERGED (PR #79; dev `804886c`, 2026-11-22) | Plan T10 testlerinin kalan kısmı. Kalan (USR-T10b): `GET /invitations?status=` filtresi, `accept-as-current`, pasif üyeliği davetle yeniden açma (`replacesInactiveMembership`), resend hız sınırları. MVP dilimi: USR-T10a | E, S | Yüksek | Onaylı plan |
| USR-T10a | Davet servisi çekirdeği: oluştur (Admin / firma rolleri), iptal, yeniden gönder (yeni token), lookup, kabul (yeni hesap; mevcut hesap şifreyle) | P0 | USR-T7, USR-T9a | 3 | CRITICAL | A | DONE-MERGED (PR #15, merge `bc37227`; dev `f010233`, 2026-10-30) | Plan T10 testleri; `accept-as-current` ve pasif üyelik değiştirme testleri hariç (T10b). Pasif üyeliği olan e-postaya davet MVP'de `409` (yeniden aktifleştirme T11a ile) | E, S | Yüksek | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T11 | Users modülü (liste, erişim düzenleme, pasife alma) | P0 | USR-T8, USR-T10 | 0,5 | CRITICAL | B | DONE-MERGED (PR #80; dev `804886c`, 2026-11-22) | Plan T11 testlerinin kalan kısmı. Kalan (USR-T11b): `GET /users/:userId` detay, `lastLoginAt`. MVP dilimi: USR-T11a | E, S | Yüksek | Onaylı plan |
| USR-T11a | Users modülü çekirdeği: `GET /users`, `PUT /users/:userId/access`, `POST /users/:userId/deactivate` / `activate` (T6 `bumpAuthVersion` + refresh iptali), audit | P0 | USR-T8, USR-T10a | 2,5 | CRITICAL | A | DONE-MERGED (PR #19, merge `8fc7ae3`; dev `8fc7ae3`, 2026-10-30) | Plan T11 testleri (detay/`lastLoginAt` hariç); pasife alınan personelin sonraki isteği `SESSION_REVOKED`. Owner politikası (kullanıcı kararı 2026-10-30): owner'ın rolü/erişimi değiştirilemez; son aktif owner değilse pasife alınabilir; son owner koruması eşzamanlı isteklerde de geçerli. Sahiplik devri USR-21 | E, S | Yüksek | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T12 | BFF route'ları (kullanıcı/davet allowlist, oturumsuz davet route'ları) | P0 | USR-T11 | 0,5 | CRITICAL | B | DONE-MERGED (PR #79; dev `804886c`, 2026-11-22) | Plan T12 testlerinin kalan kısmı. Kalan (USR-T12b): resend ve durum filtreli davet listesi route'ları, oturum açıkken `accept-as-current` dalı. MVP dilimi: USR-T12a | F | Orta | Onaylı plan |
| USR-T12a | BFF route'ları çekirdeği: users + invitations (oluştur, iptal) allowlist, `PUT`, oturumsuz `invitations/lookup` ve `accept`, `/invite/*` için `Referrer-Policy: no-referrer` | P0 | USR-T11a | 0,5 | CRITICAL | A | DONE-MERGED (PR #22, merge `f41c88e`; dev `0437c16`, 2026-10-30) | Plan T12 testleri | F | Orta | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T13 | Kullanıcılar sayfası, davet diyaloğu, davet kabul sayfası | P0 | USR-T12 | 1 | STANDARD | B | DONE-MERGED (PR #87; dev `ceee47e`, 2026-11-22) | Plan T13 testlerinin kalan kısmı. Kalan (USR-T13b): bekleyen davetler paneli, `signedInSameEmail`/`signedInOtherEmail` durumları, "mağazaya geç" düğmesi, mobil kart görünümü. MVP dilimi: USR-T13a | F, P | Düşük | Onaylı plan |
| USR-T13a | Kullanıcılar sayfası (masaüstü tablo), davet diyaloğu + erişim düzenleyici, pasife al/aktifleştir; davet kabul sayfası (`loading`, `invalid`, `newAccount`, `existingAccount`, `done`) | P0 | USR-T12a | 2 | STANDARD | A | DONE-MERGED (PR #25, merge `719aa64`; dev `5ac1401`, 2026-11-12) | lint + typecheck; davranış USR-T15a'da | F, P | Düşük | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T14 | Yetki yükseltme ve tenant izolasyonu test paketi | P0 | USR-T11a, USR-T10a | 2 | CRITICAL | A | DONE-MERGED (PR #23, merge `0437c16`; dev `0437c16`, 2026-10-30) | Plan T14 maddeleri PASS (MVP dilimlerinin uçları: users, invitations, access, deactivate) | S, E | Yüksek | Onaylı plan |
| USR-T15 | Playwright akışları (davet, erişim, mağaza değiştirme, mobil) | P1 | USR-T13 | 1 | STANDARD | B | DONE-MERGED (PR #87; dev `ceee47e`, 2026-11-22) | Plan T15 testlerinin kalan kısmı. Kalan (USR-T15b): başka mağazadaki mevcut kullanıcının kabul + isteğe bağlı mağaza değiştirme, açık sekmede rol değişikliği, mobil kart testleri. MVP dilimi: USR-T15a | P | Düşük | Onaylı plan |
| USR-T15a | Playwright çekirdek akışlar: owner muhasebeciyi A firmasına davet eder, davetli yalnızca A'yı görür; iptal edilen bağlantı geçersiz sayfası; pasife alınan kullanıcı sonraki işlemde çıkış yapar | P1 | USR-T13a | 1 | STANDARD | A | DONE-MERGED (PR #26, merge `eb6baf6`; dev `5ac1401`, 2026-11-12) | 2 ardışık koşuda PASS | P | Düşük | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T16 | Tam doğrulama ve PR | P0 | USR-T14, USR-T15a | 1 | STANDARD | A | DONE-MERGED (PR #28, merge `8bd98db`; dev `5ac1401`, 2026-11-12) | Plan T16 adımları (MVP dilimleri için; T9b–T15b B'de ayrı PR) | Tümü | Düşük | Onaylı plan |
| USR-18 | Aşama 2 migration: eski `users.tenant_id` kolonunu (ve iki indeksini) kaldırma. `users.is_active` **korunur**: global hesap anahtarıdır; login, refresh, JwtAuthGuard, kurtarma ve hesap silme okur (karar 2026-12-06). Önce `User.tenantId`'siz kod, sonra migration; geri dönüş `down.sql` ile `_mig_snapshot_users`'tan | P1 | USR-T16, kullanıcı onayı | 3 | CRITICAL | B | DONE-MERGED (PR #154; dev `5e7de12`, migration dev DB'ye 2026-12-06 kullanıcı onayıyla uygulandı; snapshot tabloları korundu) | Kod `users.tenant_id` okumaz; `is_active` dokunulmaz (spec); `backup-and-rehearse.sh` 14/14; kullanıcı/üyelik/yetki parmak izleri eşit; `down.sql` `tenant_id` değerlerini birebir geri getirir | M, U, E | Kritik (veri, erişim) | Öneri (onay bekliyor) |

### USR-E3 Hesap güvenliği

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| USR-19 | Şifre sıfırlama ve e-posta doğrulama (hash'li tek kullanımlık token) | P0 | USR-T9a | 3 | CRITICAL | A | DONE-MERGED (PR #36, merge `736cb40`; dev `736cb40`, 2026-11-13) | Token tek kullanımlık, süreli; sıfırlama tüm oturumları düşürür; yanıt hesap varlığını sızdırmaz | E, S | Yüksek | Öneri (onay bekliyor) |
| USR-19b | Şifre sıfırlama / e-posta doğrulama sayfaları (frontend: şifremi unuttum, yeni şifre, e-posta doğrula) | P0 | USR-19 | 1 | STANDARD | A | DONE-MERGED (PR #62, merge `cd83fea`; dev `cd83fea`, 2026-11-14) | Hesap varlığı sızmaz (aynı mesaj); token yalnızca yoldan, yönlendirmeye/referrer'a girmez; tek kullanımlık | F, P | Orta | Eklendi 2026-11-14 (USR-19'un eksik arayüzü) |
| USR-20 | İki adımlı doğrulama (TOTP) ve kurtarma kodları | P2 | USR-19 | 3 | CRITICAL | B | DONE-MERGED | Owner/admin için zorunlu kılınabilir (`20261212160000_usr20_totp_2fa`, RFC 6238 TOTP, tek kullanımlık kurtarma kodları, `/login` + `/profile` 2FA UI, bağımsız CRITICAL inceleme APPROVE) | U, E | Orta | Tamamlandı (2026-12-12) |
| USR-21 | Sahiplik devri: owner rolünü başka bir aktif üyeye devretme (devreden onayı, yeniden kimlik doğrulama, audit, son owner koruması) | P2 | USR-T11a | 1,5 | CRITICAL | B | DONE-MERGED (PR #232) | Devir tek işlemde; devir sırasında mağaza hiçbir an owner'sız kalmaz; eşzamanlı devir/pasife alma güvenli | E, S | Yüksek | Kullanıcı kararı (2026-10-30) |

## M03 — Dashboard (`DSH`)

### DSH-E1 Dashboard

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| DSH-01 | Uygulama kabuğu ve dashboard iskeleti | P1 | INF-07 | — | FAST | A | DONE-MERGED (PR #4) | — | P | Düşük | Onaylı plan |
| DSH-02 | KPI kartları: günlük sipariş, ciro, bekleyen kargo, düşük stok, entegrasyon hataları | P1 | ORD-02, INV-01, INT-03 | 3 | STANDARD | B | DONE-MERGED (PR #64, merge `3f45f98`; dev `4c029c0`, 2026-11-14; Sürüm B görevi, öne alındı) | Değerler rapor sorgularıyla aynı; firma rolüne göre filtreli | E, P | Düşük | Öneri (onay bekliyor) |
| DSH-03 | Bildirim merkezi (uygulama içi + e-posta tercihleri) | P2 | INF-09, USR-T9 | 3 | STANDARD | B | DONE-MERGED (PR #222) | Bildirim yalnızca yetkili kullanıcıya | E | Düşük | Öneri (onay bekliyor) |

## M04 — Ürün kataloğu (`CAT`)

### CAT-E1 Katalog çekirdeği

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CAT-01 | Katalog şeması: kategori, marka, ürün, varyant, barkod/SKU (tenant + firma kapsamlı) | P0 | PR #6 merge (USR-T7/T8 ile paralel) | 3 | CRITICAL | A | DONE-MERGED (PR #13, merge `aa02144`; dev `f010233`, 2026-10-30) | Composite tenant FK'leri; SKU tenant içinde tekil; migration provası | M, E | Yüksek (izolasyon) | Öneri (onay bekliyor) |
| CAT-02 | Ürün CRUD API (liste, filtre, sayfalama, soft-delete, audit) | P0 | CAT-01; merge öncesi USR-T8 (firma izin kontrolü) | 3 | STANDARD | A | DONE-MERGED (PR #16, merge `6824f6f`; dev `f010233`, 2026-10-30) | Firma rolü izinleri uygulanır; pasif firmanın ürünleri yazılamaz (`409 COMPANY_INACTIVE`) | E, S | Orta | Öneri (onay bekliyor) |
| CAT-03 | Varyant ve özellik (attribute) yönetimi | P0 | CAT-02 | 4 | STANDARD | A | DONE-MERGED (PR #27, merge `1db22ae`; dev `5ac1401`, 2026-11-12) | Renk/beden gibi eksenlerden varyant üretimi | U, E | Düşük | Öneri (onay bekliyor) |
| CAT-04 | Katalog UI: liste, filtre, ürün formu, varyant editörü | P0 | CAT-03 | 4 | STANDARD | A | DONE-MERGED (PR #30, merge `6a3eea0`; dev `5ac1401`, 2026-11-12) | Mobilde kullanılabilir | F, P | Düşük | Öneri (onay bekliyor) |
| CAT-05 | Fiyat yönetimi: liste fiyatı, kanal fiyatı, KDV oranı (`decimal` + para birimi) | P0 | CAT-02 | 2 | STANDARD | A | DONE-MERGED (PR #29, merge `28a03ae`; dev `5ac1401`, 2026-11-12) | Float yok; yuvarlama kuralı belgelendi | U, E | Orta (finansal doğruluk) | Öneri (onay bekliyor) |

### CAT-E2 Pazaryeri kategori/özellik eşleme

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CAT-06 | Kanal kategori ağacı ve zorunlu özellik eşleme modeli + UI | P0 | CAT-02, INT-01 (CAT-03 ile paralel; varyant özellik eşlemesi INT-TY-01'de tamamlanır) | 4 | STANDARD | A | DONE-MERGED (PR #34, merge `8ee40bb`; dev `8ee40bb`, 2026-11-12; backend dilimi, UI → CAT-06b) | Eksik zorunlu özellik listeleme öncesi gösterilir | U, E | Düşük | Öneri (onay bekliyor) |

## M05 — AI destekli ürün yükleme (`AIU`)

`ai-engine` bağımsızdır: katalog verisini doğrudan okumaz; çağıran modül veriyi istek içinde verir, öneri döner, kullanıcı onaylar.

### AIU-E1 AI ile ürün içeriği

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| AIU-01 | Başlık/açıklama/anahtar kelime önerisi (pazaryeri kurallarına göre), onaylı uygulama | P2 | AIE-01, CAT-04 | 3 | STANDARD | C | DONE-MERGED | Öneri onaysız kaydedilmez (`status=pending`, `confirm:true` kapısı); maliyet `ai_usage_ledger` tenant kotasına yazılır; prompt injection temizliği; `/ai-upload` UI + BFF + gerçek oturum kabul testleri tamamlandı | U, E | Orta (prompt injection) | Tamamlandı (2026-12-11, UI 2026-12-12) |
| AIU-02 | Görselden özellik çıkarma (renk, materyal, kategori önerisi) | P3 | AIE-01, IMG-01 | 3 | STANDARD | C | DONE-MERGED (PR #218; arayüz yok, yalnız API — R-37) | Güven skoru düşükse öneri işaretlenir | U | Orta | Öneri (onay bekliyor) |
| AIU-03 | Toplu AI zenginleştirme (içe aktarılan ürünler için kuyrukta) | P3 | AIU-01, IMP-02 | 2 | STANDARD | C | DONE-MERGED | Kota aşımında iş durur, kısmi sonuç raporlanır (`POST /companies/:companyId/ai-upload/bulk-enrich`, kota dolunca kalanlar atlanır ve kısmi rapor döner) | E | Orta | Tamamlandı (2026-12-12) |

## M06 — Toplu içe aktarma: Excel/CSV ve URL (`IMP`)

### IMP-E1 Toplu içe/dışa aktarma

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| IMP-01 | Excel/CSV şablonu, satır doğrulama, deneme (dry-run) raporu | P0 | CAT-03 | 3 | STANDARD | A | DONE-MERGED (PR #57, merge `0568b56`; dev `0568b56`, 2026-11-14) | Hatalı satırlar satır/kolon bazında raporlanır; formül enjeksiyonu (CSV injection) engellenir | U, E | Orta | Öneri (onay bekliyor) |
| IMP-02 | Asenkron içe aktarma işi (kuyruk), ilerleme ve hata raporu indirme | P0 | IMP-01, INF-09 | 3 | CRITICAL (STANDARD'dan yükseltildi: worker kullanıcı adına yazar) | B | DONE-MERGED (PR #117, merge `c0d13f9`; dev `c0d13f9`, 2026-11-30; bağımsız inceleme: 1 HIGH + 6 MED kapatıldı; migration `20261130120000_import_jobs` provası 12/12, dev DB'ye uygulandı 2026-11-30 kullanıcı onayıyla) | 10.000 satır zaman aşımına düşmeden işlenir; yarıda kalan iş yeniden başlatılabilir | E, L | Orta | Öneri (onay bekliyor) |
| IMP-03 | URL'den ürün içe aktarma (sayfa/feed çekme) | P2 | IMP-02 | 4 | CRITICAL | B | DONE-MERGED (PR #286, dev c1523b7) | SSRF koruması: özel IP/metadata adresleri reddedilir, boyut/süre sınırı, yönlendirme kontrolü | U, S | Yüksek (SSRF) | Öneri (onay bekliyor) |
| IMP-04 | Toplu dışa aktarma (ürün, stok, fiyat) | P2 | IMP-01 | 2 | FAST | B | DONE-MERGED (PR #69, merge `dc64348`; dev `dc64348`, 2026-11-14; Sürüm B, öne alındı) | Yalnızca kullanıcının yetkili firmaları | E | Düşük | Öneri (onay bekliyor) |

## M07 — Ürün görsel yönetimi (`IMG`)

### IMG-E1 Görseller

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| IMG-01 | Görsel yükleme, sıralama, ürün/varyanta bağlama | P0 | INF-12, CAT-02 | 3 | CRITICAL | A | DONE-MERGED (PR #86; dev `ceee47e`, 2026-11-22) | MIME içerikten doğrulanır, boyut sınırı, EXIF temizlenir | U, E, S | Orta (dosya yükleme) | Öneri (onay bekliyor) |
| IMG-02 | Yeniden boyutlandırma/türev üretimi ve pazaryeri görsel kurallarına uygunluk kontrolü | P1 | IMG-01, INF-09 | 2 | STANDARD | B | DONE-MERGED (PR #219) | Kural ihlali listeleme öncesi gösterilir | U | Düşük | Öneri (onay bekliyor) |
| IMG-03 | AI arka plan temizleme / beyaz fon | P3 | IMG-02, AIE-01 | 2 | FAST | C | DONE-MERGED (PR #306) | Orijinal korunur | U | Düşük | Öneri (onay bekliyor) |

## M08 — Pazaryeri API entegrasyonları (`INT`)

Her pazaryeri ayrı EPIC'tir ve ortak çerçeveyi (`INT-E0`) kullanır. Her pazaryeri için 3 görev: (1) bağlantı + ürün/listeleme, (2) stok ve fiyat senkronu, (3) sipariş, kargo, iptal/iade senkronu. Hakediş/finans API'leri `STL` modülündedir.

**Ortak kabul kriterleri (tüm pazaryeri görevleri):** sandbox/test hesabında uçtan uca senaryo; kimlik bilgileri şifreli saklanır ve loglanmaz; API rate limit'ine uyulur; geçici hatalar backoff ile yeniden denenir; her senkron idempotent; sözleşme testleri kayıtlı yanıtlarla (fixture) çalışır.

### INT-E0 Ortak entegrasyon çerçevesi

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-01 | `ChannelAdapter` arayüzü, kanal hesabı modeli, kimlik bilgisi şifreleme (envelope encryption, anahtar rotasyonu) | P0 | USR-T8, INF-13 (dev'de yerel anahtar) | 4 | CRITICAL | A | DONE-MERGED (PR #32, merge `7b3c0b9`; dev `7b3c0b9`, 2026-11-12) | Kimlik bilgisi DB'de düz metin değil; API yanıtlarında maskeli | U, E, S | Kritik (müşteri API anahtarları) | Öneri (onay bekliyor) |
| INT-02 | Senkron motoru: kanal başına rate limiter, retry, idempotency, senkron logu, çakışma çözümü | P0 | INT-01, INF-09 | 5 | CRITICAL | A | DONE-MERGED (PR #38, merge `70bae17`; dev `70bae17`, 2026-11-13) | Aynı sipariş iki kez içeri alınmaz; başarısız iş görünür ve yeniden denenebilir | U, E | Yüksek | Öneri (onay bekliyor) |
| INT-03 | Entegrasyon yönetim UI: bağla, test et, durum, hata logu | P0 | INT-01 | 3 | STANDARD | A | DONE-MERGED (PR #40, merge `65fcf85`; dev `65fcf85`, 2026-11-14) | Yalnızca yetkili roller kimlik bilgisi girer/görür (maskeli) | F, P | Orta | Öneri (onay bekliyor) |
| INT-04 | Webhook alıcısı (imza doğrulama, tekrar oynatma koruması) | P1 | INT-02 | 2 | CRITICAL | B | DONE-MERGED (PR #285, dev 683bebe) | İmzasız/eski istek reddedilir | U, E, S | Yüksek | Öneri (onay bekliyor) |

### INT-E1 Trendyol

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-TY-01 | Trendyol bağlantısı + ürün oluşturma/güncelleme, batch durum takibi | P0 | INT-02, CAT-06, CAT-03, IMG-01 | 5 | STANDARD | A | DONE-MERGED (2026-12-14: 01b-2 yeni ürün oluşturma PR #253, #254, #257 dev'de; gerçek Trendyol'a gönderim denenmedi, prod alan adı bekliyor. Geçmiş: 2026-11-24 kullanıcı kararıyla bölündü: 01a ürün çekme + eşleştirme, salt okuma → DONE-MERGED (PR #95, merge `1a855ad`; dev `1a855ad`, 2026-11-24; canlı okuma denemesi 2026-11-24: 207 ürün, 0 eşleşme); ek: eşleşmeyenleri taslak ürün olarak içe aktarma → DONE-MERGED (PR #97, merge `b96aa2d`; dev deploy 2026-11-24; canlı içe aktarma 206 varyant / 203 taslak ürün, 1 atlandı); 01b 2026-12-02 kullanıcı kararıyla bölündü: 01b-1 onaylı ürünlerin ad/açıklama güncellemesi (V2 `content-bulk-update`, elle, 1–20 ürün) DONE-MERGED (PR #131, dev 3aeb97f; canlı gönderim yapılmadı); 01b-1 UI (ürün detayında "Ad/açıklamayı Trendyol'a gönder", onaylı) DONE-MERGED (PR #137, merge `2ce1389`; dev `2ce1389`, 2026-12-03); 01b-2 yeni ürün oluşturma IN-PROGRESS (tasarım `docs/superpowers/specs/2026-12-14-trendyol-product-create-design.md`; dilim A kategori/özellik çekme PR #253, B eşleştirme ekranı PR #254; C+D oluşturma işi ve görsel adresi incelemede); canlı deneme prod alan adı sonrası, canlıda yazma her adımda kullanıcı onayıyla) | Stage ortamında ürün onaya gönderilir, batch sonucu ürüne işlenir; görseller Trendyol'un erişebileceği kalıcı (süresi dolmayan) HTTPS URL ile gönderilir (IMG-02 B'de) | U, E | Orta | Öneri (onay bekliyor) |
| INT-TY-02 | Trendyol stok ve fiyat senkronu | P0 | INT-TY-01, INV-02 | 3 | STANDARD | A | DONE-MERGED (2026-11-24 kullanıcı kararıyla iki aşama: 02a stok+fiyat OKUMA → DONE-MERGED (PR #98, merge `3f0c6dc`; dev `3f0c6dc`, 2026-11-24); canlı okuma denemesi `SYNC_UNEXPECTED_ERROR` ile düştü (1 fiyat yazıldı, stok 0): kök neden açılış kilidinde ham SQL → `TENANT_VIOLATION`, düzeltme PR #99 (CRITICAL, bağımsız inceleme temiz) → DONE-MERGED (merge `4570e31`; dev `4570e31`, 2026-11-25); canlı okuma tekrarı 2026-11-25 başarılı (207 işlendi, 205 fiyat, 139 stok açılışı, 1 atlandı; SYNC_LIVE_CALLS tekrar false); 02b Trendyol'a yazma DONE-MERGED (PR #102, merge `885345b`; dev `ef0754c` ile, 2026-12-02 düzeltme; 2026-11-25 kullanıcı kararı A: önce elle gönderme — ürün sayfasında "Trendyol'a gönder", 1–50 varyant, satılabilir yerel stok + yerel `trendyol` fiyatı, Trendyol'un güncel listPrice'ı korunur/yükseltilir, batch sonucu senkron loguna; otomatik gönderme sonra ayrı anahtarla. Mod bu alt görev için CRITICAL'e yükseltildi: canlı mağazaya fiyat yazıyor. Canlı ilk gönderim tek ürünle ve kullanıcı onayıyla) | Stok değişimi ≤ 5 dk içinde kanala yansır | U, E | Orta | Öneri (onay bekliyor) |
| INT-TY-03 | Trendyol sipariş çekme, paket durumu, kargo bilgisi, iptal (tedarik edememe) ve iade (claim) senkronu, yerel stok iadesi | P0 | INT-TY-01, ORD-02, INV-02 | 6 | STANDARD | A | DONE-MERGED (kod tamam, dev `c613d19`, 2026-12-03; canlı ilk yazma çağrıları kullanıcı onayıyla bekliyor. 2026-11-27 alt görevlere bölündü: 03a sipariş çekme (salt okuma) + kanal durum senkronu + stok rezervasyon/iade → DONE-MERGED (PR #108, merge `6122926`; dev `c0d13f9`, 2026-11-30); 03b iade/claim okuma + tek seferlik stok iadesi → DONE-MERGED (PR #111, merge `d67ad80`; dev `c0d13f9`, 2026-11-30; UI PR #112 merge `99248d2`; CRITICAL: migration `20261129180000_channel_returns`, bağımsız inceleme temiz, prova 10/10; migration yerel dev DB'ye uygulandı 2026-11-29, claim onay/ret canlı yazma 03c'ye kaldı); 03c kanala yazma, canlı yazma, her adım kullanıcı onayıyla; mod CRITICAL'e yükseltildi: 03c-1 paket durumu (Picking, Invoiced + fatura no, tüm paket unsupplied) DONE-MERGED (PR #125, merge `fa20851`; dev `fa20851`, 2026-12-02; canlı ilk çağrı yapılmadı; 2026-12-02; CRITICAL: bağımsız inceleme engel yok, bulgular düzeltildi; elle, sipariş başına, `SYNC_LIVE_CALLS` kapalıyken reddedilir; ilk canlı çağrı tek siparişle ve kullanıcı onayıyla); 03c-1 UI (sipariş detayında "Trendyol'a durum bildir", her gönderim onaylı) DONE-MERGED (PR #127; dev `66a7a29`); 03c-2 claim onay/ret (`approveClaimLineItems`, `createClaimIssue` dosyasız 451/1651) DONE-MERGED (PR #128, merge `66a7a29`; dev `66a7a29`, 2026-12-02; CRITICAL: bağımsız inceleme engel yok; canlı ilk çağrı yapılmadı); 03c-2 UI (entegrasyon sayfasında "Bekleyen iadeler") DONE-MERGED (PR #130, dev 3aeb97f; boş liste düzeltmeleri #132/#133; 2026-12-02 ilk canlı okuma: 30 günde bekleyen iade yok); dosyalı ret (51/151/201/401/2051/2079; en çok 3 dosya, toplam 5 MB, JPEG/PNG/PDF içerikten doğrulanır; 7 MB gövde yalnız geçerli JWT ile) DONE-MERGED (PR #139, merge `c613d19`; dev `c613d19`, 2026-12-03; CRITICAL: bağımsız inceleme engel yok, 2 orta + 1 düşük bulgu düzeltildi; canlı çağrı yapılmadı); kargo takip no güncelleme (kısmi iptal sonrası) CANCELLED 2026-12-03: Trendyol'da takip numarası yazan servis yok (resmî dokümanda yalnız changeCargoProvider, alternative-delivery, splitShipmentPackage); takip no Trendyol'ca atanır ve sipariş çekme var olan siparişin kargo bilgisini günceller (`orders.service.ts` applyChannelPackage). İlk canlı yazma çağrıları (paket durumu, iade onay/ret) kullanıcı onayıyla ayrıca yapılacak) | Sipariş idempotent içeri alınır; durum güncellemeleri kanala gönderilir; Trendyol'dan gelen müşteri iptali (`Cancelled`) ve satıcı tedarik edememe bildirimi (`unsupplied`) rezervasyonu/düşümü geri alan stok hareketi üretir; claim listesi (`getClaims`) çekilir, `WaitingInAction` kalemleri onaylanır (`approveClaimLineItems`) veya ret talebi açılır (`createClaimIssue`); onaylanan iade kalemi yalnızca bir kez stok girişi hareketi üretir (idempotent). Ayrıntılı iade UI ve manuel iade SHP-01'de (B) | U, E | Orta | Öneri (onay bekliyor) |

### INT-E2 Hepsiburada

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-HB-01 | Hepsiburada bağlantısı + listeleme/katalog eşleme | P1 | INT-02, CAT-06 | 5 | STANDARD | B | DONE-MERGED (PR #255; dev 3e38c12; canlı doğrulama ERTELENDİ 2026-12-16) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-HB-02 | Hepsiburada stok ve fiyat senkronu | P1 | INT-HB-01, INV-02 | 3 | STANDARD | B | DONE-MERGED (PR #329, dev `723812a`, merge `1282252`; stok/fiyat okuma + yazma; canlı Hepsiburada doğrulaması yok, uç/alan adları doğrulanmadı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-HB-03 | Hepsiburada sipariş, paketleme, kargo, iptal/iade | P1 | INT-HB-01, ORD-02 | 5 | STANDARD | B | DONE-MERGED (03a sipariş çekme PR #331; 03b/c paketleme, kargo, iptal/iade ve 03a kalem listesi düzeltmesi PR #411, merge ve dev `645e01f`, 2026-12-27; canlı doğrulama yok) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |

### INT-E3 Amazon Türkiye

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-AMZ-01 | Amazon SP-API bağlantısı (LWA OAuth, uygulama kaydı) + listeleme (Listings/Feeds) | P1 | INT-02, CAT-06 | 6 | CRITICAL | B | IN-PROGRESS (bağlantı + listing okuma/eşleme DONE-MERGED: PR #333, dev `723812a`, merge `4787911`, bağımsız CRITICAL inceleme blocker/high yok; kalan: Feeds ile ürün oluşturma, ürün tipi şeması doğrulaması, uygulama kaydı (kullanıcı); canlı doğrulama yok) | OAuth refresh token şifreli; ürün tipi şeması doğrulanır | U, E, S | Yüksek (OAuth) | Öneri (onay bekliyor) |
| INT-AMZ-02 | Amazon stok ve fiyat senkronu | P1 | INT-AMZ-01, INV-02 | 4 | STANDARD | B | DONE-MERGED (PR #335, dev `723812a`, merge `b59485a`; yazma yalnız TR marketplace; canlı doğrulama yok) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-AMZ-03 | Amazon sipariş (PII için kısıtlı veri erişimi), kargo onayı, iade | P1 | INT-AMZ-01, ORD-02 | 5 | CRITICAL | B | IN-PROGRESS (03a sipariş çekme, PII'siz DONE-MERGED: PR #336 `4cbb680`, dev `723812a`; kalan: kargo onayı ve iade yazmaları; canlı doğrulama yok) | PII yalnızca gereken süre saklanır (Amazon veri koruma politikası) | U, E, S | Yüksek (PII) | Öneri (onay bekliyor) |

### INT-E4 n11

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-N11-01 | n11 bağlantısı + ürün/listeleme | P1 | INT-02, CAT-06 | 5 | STANDARD | B | DONE-MERGED (PR #330, dev `723812a`, merge `5a1d113`; canlı n11 doğrulaması yok, yanıt alanları doğrulanmadı; portal fiyatı kullanıcı kararı bekliyor) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-N11-02 | n11 stok ve fiyat senkronu | P1 | INT-N11-01, INV-02 | 3 | STANDARD | B | DONE-MERGED (PR #332, dev `723812a`, merge `5fb33bc`; canlı doğrulama yok; resmî belgeye uyum düzeltmesi PR #427, merge ve dev `035a545`, 2026-12-30) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-N11-03 | n11 sipariş, kargo, iptal/iade | P1 | INT-N11-01, ORD-02 | 5 | STANDARD | B | DONE-MERGED (PR #426, merge `957241e`, 2026-12-29: onay, kargo bilgisi, iptal/iade ve 03a yanıt biçimi düzeltmesi; 03a sipariş çekme PR #334; canlı doğrulama yok) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |

### INT-E5 Pazarama

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-PZR-01 | Pazarama bağlantısı + ürün/listeleme | P2 | INT-02, CAT-06 | 5 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-PZR-02 | Pazarama stok ve fiyat senkronu | P2 | INT-PZR-01, INV-02 | 3 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-PZR-03 | Pazarama sipariş, kargo, iptal/iade | P2 | INT-PZR-01, ORD-02 | 5 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |

### INT-E6 ÇiçekSepeti

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-CS-01 | ÇiçekSepeti bağlantısı + ürün/listeleme | P2 | INT-02, CAT-06 | 5 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-CS-02 | ÇiçekSepeti stok ve fiyat senkronu | P2 | INT-CS-01, INV-02 | 3 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-CS-03 | ÇiçekSepeti sipariş, kargo, iptal/iade | P2 | INT-CS-01, ORD-02 | 5 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |

### INT-E7 Temu

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INT-TEMU-01 | Temu satıcı API bağlantısı + ürün/listeleme (TR satıcı API erişimi doğrulanmalı) | P3 | INT-02, CAT-06 | 6 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler; API erişimi yoksa BLOCKED | U, E | Orta | Öneri (onay bekliyor) |
| INT-TEMU-02 | Temu stok ve fiyat senkronu | P3 | INT-TEMU-01, INV-02 | 4 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |
| INT-TEMU-03 | Temu sipariş, kargo, iptal/iade | P3 | INT-TEMU-01, ORD-02 | 5 | STANDARD | C | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | Ortak kriterler | U, E | Orta | Öneri (onay bekliyor) |

## M09 — Siparişler (`ORD`)

### ORD-E1 Sipariş yönetimi

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ORD-01 | Sipariş şeması: sipariş, kalem, durum geçmişi, kanal referansı (tekil `channel + external_id`) | P0 | CAT-01 | 2 | CRITICAL | A | DONE-MERGED (PR #42, merge `93c03b1`; dev `93c03b1`, 2026-11-14) | Tutarlar `decimal`; kanal sipariş no tenant içinde tekil; migration provası | M, E | Yüksek | Öneri (onay bekliyor) |
| ORD-02 | Sipariş API ve durum makinesi (geçersiz geçiş reddi, audit) | P0 | ORD-01 | 4 | STANDARD | A | DONE-MERGED (PR #47, merge `9062bb6`; dev `9062bb6`, 2026-11-14) | Tüm geçişler test edilmiş tabloyla | U, E | Orta | Öneri (onay bekliyor) |
| ORD-03 | Sipariş UI: liste, filtre, detay, toplu işlem (etiket yazdır, durum) | P0 | ORD-02 | 3 | STANDARD | A | DONE-MERGED (PR #49, merge `75ce1de`; dev `75ce1de`, 2026-11-14) | Mobilde kart görünümü | F, P | Düşük | Öneri (onay bekliyor) |
| ORD-04 | Manuel / telefonla sipariş girişi | P2 | ORD-02, CRM-01 | 1,5 | FAST | B | DONE-MERGED (PR #224) | Stok düşümü otomatik | E | Düşük | Öneri (onay bekliyor) |

## M10 — Stok ve depo (`INV`)

### INV-E1 Stok yönetimi

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| INV-01 | Depo ve stok şeması; append-only stok hareketleri | P0 | CAT-01 | 3 | CRITICAL | A | DONE-MERGED (PR #44, merge `458ee82`; dev `458ee82`, 2026-11-14) | Stok = hareketlerin toplamı; hareket silinemez | M, E | Orta | Öneri (onay bekliyor) |
| INV-02 | Rezervasyon ve sipariş bağlı düşüm (eşzamanlılık güvenli) | P0 | INV-01, ORD-01 | 4 | CRITICAL | A | DONE-MERGED (PR #51, merge `9d4eb11`; dev `9d4eb11`, 2026-11-14) | Paralel siparişlerde negatif stok oluşmaz (satır kilidi/koşullu güncelleme) | U, E, L | Orta (veri bütünlüğü) | Öneri (onay bekliyor) |
| INV-03 | Stok UI, düşük stok eşiği ve uyarısı | P1 | INV-01 | 2 | STANDARD | A | DONE-MERGED (PR #55, merge `ad4de17`; dev `ad4de17`, 2026-11-14) | Eşik altı ürünler listelenir | F, P | Düşük | Öneri (onay bekliyor) |
| INV-04 | Çoklu depo transferi ve stok sayımı | P2 | INV-02 | 3 | STANDARD | B | DONE-MERGED (PR #71, merge `cb07e60`; dev `cb07e60`, 2026-11-14; API + arayüz (PR #73); Sürüm B, öne alındı) | Transfer iki hareket olarak kaydedilir | E | Düşük | Öneri (onay bekliyor) |

## M11 — Kargo, iptal ve iade (`SHP`)

### SHP-E1 Kargo ve iade süreçleri

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| SHP-01 | İptal ve iade akışı: talep, onay/ret, stok iadesi, kanal bildirimi | P0 | ORD-02, INV-02 | 4 | CRITICAL | B | DONE-MERGED (PR #120, merge `ef0754c`; dev `ef0754c`, 2026-12-01; migration `20261201120000_order_returns` dev DB'ye uygulandı (kullanıcı onayıyla; yedek `tm-backups/deploy-ef0754c/`, prova 14/14, verify 6/6). CRITICAL: bağımsız inceleme temiz) | İade stok hareketi üretir; kanal durumu senkron. B kapsamı: çok kanallı genel iptal/iade iş akışı, manuel iade, iade UI. Trendyol iptal/iade senkronu ve stok iadesi MVP'de INT-TY-03 içindedir | U, E | Orta | Öneri (onay bekliyor) |
| SHP-02 | Pazaryeri kargo entegrasyonu üzerinden etiket ve takip numarası | P0 | ORD-03, INT-TY-03 | 3 | CRITICAL | A | DONE-MERGED (PR #109 merge `cac3977`, UI PR #110 merge `8893659`; dev `c0d13f9`, 2026-11-30. CRITICAL: bağımsız inceleme temiz, migration provası 10/10) | Etiket PDF indirilir, takip no siparişe işlenir | E, P | Düşük | Öneri (onay bekliyor) |
| SHP-03 | Anlaşmalı kargo firmaları API'leri (ör. Yurtiçi, Aras, MNG) | P2 | SHP-02, INT-01 | 5 | STANDARD | B | DONE-MERGED | En az 2 firma (`yurtici-kargo`, `aras-kargo`); kimlik bilgileri INT-01 (`ChannelAccount` zarf şifrelemesi) ile saklanır; `CARRIER_LIVE_CALLS` fail-closed takip kapısı | U, E | Orta | Tamamlandı (2026-12-11) |
| SHP-04 | Kendi şablonumuzla yazdırılabilir kargo etiketi: pazaryeri müşteri/adres/ürün verisi + kargo barkodu (Code 128), 100x150 mm, tekil ve toplu yazdır | P0 | SHP-02, CRM-02, ORD-03 | 3 | CRITICAL (kişisel veri: müşteri adresi/telefonu) | A | DONE-MERGED (PR #321) | `GET /orders/:id/shipping-label` yalnız `orders:read`+`customers:pii` ile döner ve `PII_READ` audit yazar; takip no yoksa 422; etiket şablonu (rozet, kargo firması, barkod, müşteri, adres, ürün+adet, firma adı) tarayıcıdan `window.print()` ile 100x150 mm basılır | E, U, P | Yüksek (PII) | Kullanıcı isteği (2026-12-18) |

## M12 — e-Fatura / e-Arşiv ve muhasebe (`EFT`)

### EFT-E1 e-Belge

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| EFT-01 | Özel entegratör adapter soyutlaması + ilk entegratör (sözleşme ve test hesabı gerekir) | P0 | INT-01, ORD-02 | 3 | CRITICAL | B | DONE-MERGED (PR #161, #164; canlı hesapla yalnız giriş denemesi başarılı 2026-12-16; stage ve e-Arşiv iptal ucu denenmedi) | Entegratör kimlik bilgileri şifreli; test ortamında bağlantı | U, E, S | Yüksek (yasal belge) | Öneri (onay bekliyor) |
| EFT-02 | Siparişten e-Arşiv / e-Fatura kesimi (mükellef sorgusu, seri/numara, KDV) | P0 | EFT-01 | 3,5 | CRITICAL | B | DONE-MERGED (PR #164; dev `fef8c16`) | Aynı sipariş için çift fatura kesilemez; tutarlar siparişle birebir | U, E | Yüksek | Öneri (onay bekliyor) |
| EFT-03 | Fatura iptali ve iade faturası | P1 | EFT-02, SHP-01 | 2,5 | CRITICAL | B | DONE-MERGED (PR #194 merge `45b8d18`; dev DB 30/30 güncel, `verify.sql` 4/4, yedek `tm-backups/pre-eft03-20261211/`; canlı iptal `EINVOICE_LIVE_CANCEL` ve canlı iade faturası `EINVOICE_LIVE_CREDIT_NOTE` kapalı) | Yasal süre kuralları uygulanır | U, E, M | Yüksek | Öneri (onay bekliyor) |
| EFT-04 | Faturanın pazaryerine iletilmesi (link/PDF) | P1 | EFT-02, INT-TY-03 | 1 | STANDARD | B | DONE-MERGED (`POST /e-invoices/:id/send-link`, Trendyol + Hepsiburada adaptörleri, `EINVOICE_LIVE_SEND_LINK=false` fail-closed, 409 idempotent, SSRF/HTTPS link doğrulaması, migration yok) | Trendyol ve HB'de fatura siparişe bağlanır | E | Düşük | Öneri (onay bekliyor) |
| EFT-05 | Muhasebe dışa aktarımı (ör. Logo, Mikro, Paraşüt formatları) | P3 | EFT-02 | 3 | STANDARD | C | DONE-MERGED (PR #239) | En az 1 format | U | Düşük | Öneri (onay bekliyor) |

### FKC-E1 FaturaKes Cloud (bağımsız ürün, ortak motor; plan: `docs/FATURAKES_CLOUD.md`)

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FKC-01 | Ürün bazlı abonelik ve erişim (`pazarvision` / `faturakes`), ürün guard'ı, `einvoice:*` yetkileri | P0 | SUB-01, SUB-04, EFT-02 | 3 | CRITICAL | B | DONE-MERGED (PR #167 merge 9e97775, dev `fef8c16`, dev erişim senaryoları 17/17; #163 yanlış hedefe `604baec`: `tenants.pazarvision_enabled`/`faturakes_plan`, global ProductGuard, operatör CLI, e-invoice controller'ları iki ürüne açık; migration provası 13/13; bağımsız inceleme CLEAN) | Aboneliği olmayan tenant ürün API'sine erişemez; roller ürün bazında uygulanır | U, E | Yüksek (yetki) | Kullanıcı kararı (2026-12-07) |
| FKC-02 | FaturaKes ekranlarının web'e uyarlanması (faturasız siparişler, taslak/onay, kesilen faturalar, entegratör ayarları) | P0 | EFT-02, FKC-01 | 5 | STANDARD | B | DONE-MERGED (PR #173) | Masaüstü akışlarının karşılığı var; kesilen fatura tüm kullanıcılarda görünür; sahte sağlayıcıyla E2E | U, E, P | Orta | Kullanıcı kararı (2026-12-07) |
| FKC-03 | `faturakes.pazarvision.com.tr` host'una göre ürün kapsamı ve marka (DNS/prod ayrı, kullanıcı kararı) | P1 | FKC-02 | 1,5 | CRITICAL | B | DONE-MERGED (PR #176) | Host görünümü seçer, yetkiyi abonelik belirler; staging'de doğrulanır | U, P | Orta | Kullanıcı kararı (2026-12-07) |
| FKC-04 | Masaüstü FaturaKes'ten buluta isteğe bağlı taşıma aracı (müşteri onayıyla) | P2 | FKC-02 | 3 | CRITICAL | B | DONE-MERGED (bağımsız inceleme APPROVE; `POST /companies/:id/e-invoices/desktop-migration/preview` ve `/import`, `FaturaKes-backup-v1` AES-256-GCM + async scrypt, kimlik bilgisi/PII soyulur, `confirm: true` zorunlu, çift fatura + cross-company 409 engeli, migration yok) | Taşıma sonrası çift fatura oluşmaz; kimlik bilgisi taşınmaz, yeniden girilir | U, E | Yüksek (veri migration) | Kullanıcı kararı (2026-12-07) |
| FKC-05 | FaturaKes plan limitlerinin uygulanması (aylık fatura, şirket, kullanıcı) | P0 | FKC-01, EFT-02 | 1,5 | STANDARD | B | DONE-MERGED (PR #171) | Kurallar 2026-12-08 kullanıcı kararıyla `docs/FATURAKES_CLOUD.md` §7; ticari limit değerleri açık; eşzamanlı son hakkı iki istek kullanamaz (entegrasyon testi) | U, E | Orta | FKC-01 bağımsız inceleme (2026-12-08) |
| FKC-06 | Davet ve şifre sıfırlama bağlantıları işlemin başladığı ürünün adresine döner (FaturaKes → `FATURAKES_ORIGIN`, diğer → `APP_ORIGIN`; adres sunucudaki sabit listeden, istekten alınmaz) | P1 | FKC-03 | 1 | CRITICAL | B | DONE-MERGED (PR #182) | BFF host kapsamından `X-TM-Product`; backend yalnız tam `faturakes` değerini tanır; staging Mailpit ile doğrulanır | U, E | Orta | Kullanıcı kararı (2026-12-09) |

## M13 — Müşteriler ve tedarikçiler (`CRM`)

### CRM-E1 Müşteri ve tedarikçi

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CRM-01 | Müşteri modeli (siparişten türetme, adres), KVKK alan maskeleme | P1 | ORD-01 | 2 | CRITICAL | B | DONE-MERGED (PR #114, merge 02ca571; dev `c0d13f9`, 2026-11-30; CRITICAL: bağımsız inceleme temiz, migration `20261129200000_customers` provası 12/12, dev DB'ye uygulandı 2026-11-30, verify 4/4) | Kişisel veri yetkisiz rollere maskeli; loglara yazılmaz | E, S | Yüksek (KVKK) | Öneri (onay bekliyor) |
| CRM-02 | Müşteri UI: liste, detay, sipariş geçmişi | P2 | CRM-01 | 2 | FAST | B | DONE-MERGED (PR #115, merge a143a97; dev `c0d13f9`, 2026-11-30) | — | F | Düşük | Kullanıcı onayıyla başlandı (2026-11-30) |
| CRM-03 | Tedarikçi ve satın alma siparişi (stok girişine bağlı) | P2 | INV-01 | 4 | STANDARD | B | DONE-MERGED (PR #223) | Mal kabul stok hareketi üretir | E | Düşük | Öneri (onay bekliyor) |

## M14 — Kampanya ve reklam (`CMP`)

### CMP-E1 Kampanya ve reklam

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CMP-01 | Kanal kampanya/indirim yönetimi (planlı fiyat değişimi, geri alma) | P2 | CAT-05, INT-TY-02 | 4 | STANDARD | B | DONE-MERGED | Kampanya bitince fiyat otomatik geri döner (`campaigns`/`campaign_items` migration `20261211200000_cmp01_campaigns`, çakışma kontrolü 409, atomik activate/revert/reconcile); `/campaigns` UI + BFF + gerçek oturum kabul testleri tamamlandı | U, E | Orta (yanlış fiyat) | Tamamlandı (2026-12-11, UI 2026-12-12) |
| CMP-02 | Reklam harcaması içe aktarma (kanal reklam API'leri / dosya) | P3 | INT-02 | 3 | STANDARD | C | DONE-MERGED (PR #300) | Harcama ürün/kampanyaya bağlanır | U | Düşük | Öneri (onay bekliyor) |
| CMP-03 | AI kampanya optimizasyon önerisi (bütçe, indirim oranı) | P3 | CMP-02, PRF-02, AIE-01 | 4 | STANDARD | C | DONE-MERGED (PR #303) | Yalnızca öneri; onaysız uygulanmaz | U | Orta | Öneri (onay bekliyor) |

## M15 — Kârlılık ve gider hesaplama (`PRF`)

### PRF-E1 Kârlılık

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PRF-01 | Maliyet ve gider modeli: ürün maliyeti, komisyon tablosu, kargo, sabit gider dağıtımı | P1 | CAT-05, ORD-01 | 2,5 | CRITICAL (STANDARD'dan yükseltildi: migration) | B | DONE-MERGED (PR #189 `4fc6be4`, PR #190 `905be09`; dev `905be09`, 2026-12-10; migration `20261210150000_profit_cost_profiles` uygulandı, verify 6/6) | Tüm tutarlar `decimal`; tarih aralıklı komisyon | U, E, M, S | Orta | Öneri (onay bekliyor) |
| PRF-02 | Sipariş ve ürün bazlı kâr hesaplama (iade/iptal etkisi dahil) | P1 | PRF-01, SHP-01 | 2,5 | STANDARD | B | DONE-MERGED (PR #191, merge `392b4e8`; dev `073ca70`, 2026-12-10) | Örnek veri setinde elle hesapla birebir | U, E | Orta (finansal doğruluk) | Öneri (onay bekliyor) |
| PRF-03 | Kârlılık raporu UI (ürün, kanal, dönem) | P1 | PRF-02 | 2,5 | STANDARD | B | DONE-MERGED (PR #192, merge `073ca70`; dev `073ca70`, 2026-12-10; `/reports/profit`) | — | F | Düşük | Öneri (onay bekliyor) |

## M16 — Hakediş ve mutabakat (`STL`)

### STL-E1 Hakediş

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| STL-01 | Hakediş/finans verisi çekme (Trendyol, Hepsiburada finans API'leri) | P1 | INT-TY-03, INT-HB-03 | 5 | STANDARD | B | DONE-MERGED | Ödeme kalemleri siparişlere bağlanır (`settlement_items` migration `20261211220000_stl01_settlements`, Trendyol/Hepsiburada adaptörleri, `SETTLEMENTS_LIVE_CALLS` fail-closed, idempotent upsert) | U, E | Orta | Tamamlandı (2026-12-11) |
| STL-02 | Mutabakat motoru: beklenen (sipariş − komisyon − kesinti) vs ödenen | P1 | STL-01, PRF-01 | 4 | STANDARD | B | DONE-MERGED | Fark kuruş düzeyinde doğru (`reconciliation.engine.ts` saf Decimal motor + `GET /companies/:companyId/settlements/reconciliation`, eksik/fazla/hakedişsiz/eşleşmemiş ayrımı) | U, E | Orta | Tamamlandı (2026-12-11) |
| STL-03 | Fark raporu ve UI | P1 | STL-02 | 3 | STANDARD | B | DONE-MERGED | `/reports/settlements` Hakediş & Mutabakat Raporu UI + BFF allowlist (`bff-routes.ts`) + `/reports` menü bağlantısı | F, P | Düşük | Tamamlandı (2026-12-11) |

## M17 — Raporlama (`RPT`)

### RPT-E1 Raporlar

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| RPT-01 | Satış raporları (dönem, kanal, ürün) | P1 | ORD-02 | 3 | STANDARD | A | DONE-MERGED (PR #53, merge `633f250`; dev `633f250`, 2026-11-14) | Firma rolüne göre filtreli | E | Düşük | Öneri (onay bekliyor) |
| RPT-02 | Stok raporları (değer, devir, stoksuz kalma) | P1 | INV-02 | 2 | CRITICAL | B | DONE-MERGED (PR #103 merge `3e85af3`, PR #105 merge `b6f2f2f`; dev `e87ae50`, 2026-11-27; migration uygulandı) | — | E | Düşük | Öneri (onay bekliyor) |
| RPT-03 | Excel/PDF dışa aktarma ve zamanlanmış e-posta raporu | P2 | RPT-01, INF-09, USR-T9 | 3 | STANDARD | B | DONE-MERGED | Rapor yalnızca yetkili alıcıya (`report_schedules` migration `20261211230000_rpt03_report_schedules`; `/reports/sales/export`, `/reports/stock/export` xlsx/pdf; alıcı aktif+yetkili üye kontrolü, formül enjeksiyonu koruması) | E | Düşük | Tamamlandı (2026-12-11) |
| RPT-04 | Gelişmiş analitik (kanal karşılaştırma, kohort, trend) | P3 | RPT-01, PRF-02 | 5 | STANDARD | C | DONE-MERGED | `analytics.engine.ts` + `GET /reports/analytics` + `/reports/analytics` UI + RPT-03 Excel/PDF indirme butonları (`MAX_ORDERS` üst sınırlı, minimal kolon okuma) | E, L | Düşük | Tamamlandı (2026-12-12) |

## M18 — AI asistan ve otomasyonlar (`AIE`)

`ai-engine` diğer modüllerden bağımsızdır (AGENTS.md): kendi tablolarını kullanır, diğer modüllerin tablolarını okumaz; veri, açık bir sözleşmeyle (istek gövdesi veya diğer modüllerin yayınladığı salt-okunur servis arayüzü) gelir; çıktısı öneridir, kullanıcı onayı olmadan veri değiştirmez.

### AIE-E1 AI motoru ve otomasyon

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| AIE-01 | `ai-engine` çekirdeği: LLM sağlayıcı soyutlaması, tenant kotası/maliyet takibi, prompt injection ve veri sızıntısı koruması | P1 | INF-09 | 5 | CRITICAL | C | DONE-MERGED (PR #218) | Modül başka modül tablosuna erişmez (mimari testi); istek başka tenant verisi içeremez | U, S | Yüksek | Öneri (onay bekliyor) |
| AIE-02 | AI asistan (sohbet): salt-okunur, kullanıcının yetkisiyle sınırlı sorular | P2 | AIE-01, RPT-01 | 5 | CRITICAL | C | IN-PROGRESS (salt-okunur ilk dilim DONE-MERGED (PR #274, dev 9c6c8a6); ikinci dilim backend soru-cevap DONE-MERGED (PR #310, dev c8ccacf); sohbet arayüzü DONE-MERGED (PR #312, dev c8ccacf)) | Asistan kullanıcının göremediği veriyi döndüremez | S, E | Yüksek | Öneri (onay bekliyor) |
| AIE-03 | Kural tabanlı otomasyonlar (fiyat/stok kuralları; öneri → onay → uygula) | P2 | AIE-01, INT-TY-02 | 5 | STANDARD | C | DONE-MERGED (PR #301) | Onaysız değişiklik yok; her uygulama audit'li | U, E | Orta | Öneri (onay bekliyor) |
| AIE-04 | Satış tahmini ve stok yenileme önerisi | P3 | AIE-01, RPT-02 | 5 | STANDARD | C | DONE-MERGED (PR #237) | Geri test (backtest) metrikleri raporlanır | U | Düşük | Öneri (onay bekliyor) |

## M19 — Abonelik ve ödeme (`SUB`)

### SUB-E1 Abonelik

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| SUB-01 | Plan/paket ve limit modeli (kanal sayısı, ürün, kullanıcı) | P0 | PR #6 merge | 2 | CRITICAL | B | DONE-MERGED (PR #142, merge `575627c`; dev `575627c`, 2026-12-03; CRITICAL: bağımsız inceleme engel yok, 9 düşük bulgunun 7'si düzeltildi, 2'si SUB-04 notu. 2026-12-03 kullanıcı seçimi; katalog kodda, migration yok; plan/kullanım okuma, operatör CLI ile audit'li değişiklik; limit uygulama SUB-04) | Plan değişikliği audit'li | U, E | Orta | Öneri (onay bekliyor) |
| SUB-02 | Ödeme sağlayıcı entegrasyonu (ör. iyzico/PayTR; kart saklama sağlayıcıda, tokenization) | P0 | SUB-01 | 5 | CRITICAL | B | IN-PROGRESS (arayüz + mock #146 merge `5c2028a`; iyzico adaptörü #197 `bc6c07b` + billing döngüsü #199 `55994af` + self-servis `/plan` UI & BFF + idempotency sertleştirmesi #207 `c146d47`, tümü bağımsız CRITICAL inceleme APPROVE; kalan: iyzico sandbox/canlı anahtar doğrulaması) | Kart verisi sistemimize girmez (PCI kapsamı dışı); webhook imzalı | U, E, S | Kritik (ödeme) | Öneri (onay bekliyor) |
| SUB-03 | Faturalama döngüsü: deneme süresi, yenileme, başarısız ödeme takibi (dunning), abonelik faturası | P0 | SUB-02, EFT-02 | 4 | CRITICAL | B | DONE-MERGED (migration `20261211180000_sub03_subscriptions` dev DB 31/31 güncel `verify.sql` 4/4; `GET /billing/subscription`, `POST /billing/checkout` idempotent, `POST /billing/subscription/cancel`, `POST /billing/webhooks/:provider` imzalı `rawBody` + `eventId` PK tekilleştirme + atomik `PlansService.changePlanInTx` + dunning 1/3/7 gün; bağımsız CRITICAL inceleme APPROVE) | Çift tahsilat olmaz (idempotent) | U, E | Yüksek | Öneri (onay bekliyor) |
| SUB-04 | Limit uygulama (feature gating) ve plan aşımı uyarısı | P1 | SUB-01 | 3 | STANDARD | B | DONE-MERGED (PR #144, merge `6029902`; dev `6029902`, 2026-12-03; dev'de mevcut mağaza `aya` ve 2 smoke mağazası operatör CLI ile `business` paketine alındı (audit'li); 2026-12-03; kararlar: kullanıcı koltuğu = aktif üye + bekleyen süresi dolmamış davet; ürün = silinmemiş tüm ürünler (taslak/arşiv dahil); yumuşak limit, kilitsiz. SUB-01 inceleme notu: kullanıcı limitinde bekleyen davetler ve pasif üyeler sayılacak mı, ürün limitinde taslak/arşiv sayılacak mı kararlaştırılmalı; aksi halde davetle limit aşılır. Ödeme ile `billing:read` izni düşünülmeli) | Limit hem API'de hem UI'da uygulanır | E | Orta | Öneri (onay bekliyor) |

## M20 — Sistem yönetimi, izleme ve güvenlik (`OPS`)

### OPS-E1 İzleme, yedekleme, performans

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| OPS-01 | Yapılandırılmış log + hata izleme (ör. Sentry), istek kimliği | P0 | — | 2 | STANDARD | A | DONE-MERGED (`ce85f36`, PR yok — süreç sapması, bkz. PROJECT_STATUS §3n; dev `ce85f36`, 2026-11-14; Sentry hariç, kullanıcı kararı) | Loglarda kişisel veri/secret yok (otomatik maskeleme testi) | U | Orta | Öneri (onay bekliyor) |
| OPS-02 | Metrikler, uptime ve alarm (DB, Redis, kuyruk, entegrasyon hata oranı) | P0 | OPS-01, INF-11 | 3 | STANDARD | B | DONE-MERGED (PR #229) | Alarm kanalı test edildi | Smoke | Orta | Öneri (onay bekliyor) |
| OPS-03 | Otomatik yedekleme ve geri yükleme (PITR), geri yükleme tatbikatı | P0 | — | 3 | CRITICAL | A | IN PROGRESS (PR #85, #90 merge edildi: dev yedek, temiz ortam DB + nesne geri yükleme, sentetik PITR provası; kalan: prod altyapı kararı, zamanlayıcı) | Belgelenmiş RPO/RTO; tatbikat başarılı | M | Kritik | Öneri (onay bekliyor) |
| OPS-06 | Yük ve performans testi (senkron, sipariş içeri alma, raporlar) | P1 | INF-11 | 3 | STANDARD | B | IN-PROGRESS (okuma/rapor yolları ölçüldü, `docs/PERFORMANCE.md`; sipariş içeri alma yükü ölçüldü; senkron işi yükü ölçüldü (2026-12-16); prod ölçümü kaldı) | Hedef p95 süreleri belgelendi ve karşılandı | L | Orta | Öneri (onay bekliyor) |
| OPS-08 | `backup-and-rehearse.sh` genelleştirme: başlangıç noktası hedef DB'nin son uygulanmış migration'ından otomatik; yalnızca bekleyen migration'ların kontrolleri (migration klasöründe `verify.sql`); `down.sql` provası (boş ve dolu veriyle durma koşulu); Aşama 1 kontrolleri yalnızca Aşama 1 bekliyorken | P1 | — | 1 | STANDARD | A | DONE-MERGED (PR #45, merge `63bbb94`; dev provasında kullanıldı, 2026-11-14) | Dev'in mevcut durumunda (CAT-01 uygulanmış) betik çıkış 0 verir; bekleyen migration yoksa açıkça bunu raporlar; CAT-01 benzeri yeni bir migration için `verify.sql` kontrolleri ve `down.sql` provası raporda görünür; hiçbir aşamada kaynak DB'ye yazılmaz (yalnızca `pg_dump`); `tm_` dışı DB oluşturulmaz/silinmez; rapor satır içeriği içermez | M (izole) | Orta (yanlış prova güveni) | Kullanıcı kararı (2026-10-30) |

### OPS-E2 Yönetim ve uyum

| ID | Görev | Öncelik | Bağımlılık | Tahmin | Mod | Sürüm | Durum | Kabul kriteri | Test | Güvenlik riski | Kaynak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| OPS-04 | Sistem yöneticisi (süper admin) paneli: tenant listesi, askıya alma, süreli ve audit'li destek erişimi | P1 | USR-T11, SUB-01 | 5 | CRITICAL | B | DONE-MERGED (PR #248, #250, #259, #260, #262, #263, #265) | Destek erişimi tenant onaylı, süreli, audit'li; normal kullanıcı erişemez | E, S | Kritik | Öneri (onay bekliyor) |
| OPS-05 | KVKK: veri dışa aktarma/silme talebi, saklama süreleri, aydınlatma metni | P0 | CRM-01, USR-T11 | 4 | CRITICAL | B | DONE-MERGED (PR #148, #150; dev `21cd4b8`, 2026-12-06; aydınlatma metni taslak, `PRIVACY_NOTICE_DRAFT=true`) | Silme talebi audit bütünlüğünü bozmadan anonimleştirir | E | Yüksek | Öneri (onay bekliyor) |
| OPS-07 | Bağımsız güvenlik denetimi / sızma testi ve bulguların kapatılması | P0 | B sürümü özellik tamamlığı | 4 | CRITICAL | B | IN-PROGRESS (kod denetimi 2026-12-16, bkz. SECURITY.md; prod sızma testi sunucuyu bekliyor) | Kritik/yüksek bulgu kalmaz | S | Yüksek | Öneri (onay bekliyor) |

## Sürümlere göre görev listeleri

### Sürüm A — MVP: Trendyol-only (58 görev: 28 tamamlandı + 30 kalan; kalan tahmin 87,5 iş günü; 18 EPIC)

| ID | Görev | Durum | Tahmin | Mod | Kaynak |
|---|---|---|---|---|---|
| INF-01 | Docker dev ortamı (PostgreSQL 16, Redis 7) | DONE-MERGED (PR #1) | — | FAST | Onaylı plan |
| INF-02 | NestJS + Prisma iskeleti, Prisma tenant izolasyon eklentisi, auth modülü | DONE-MERGED (PR #1) | — | CRITICAL | Onaylı plan |
| INF-03 | Append-only, tenant-scoped audit log | DONE-MERGED (PR #2) | — | CRITICAL | Onaylı plan |
| INF-04 | En az yetkili PostgreSQL rolü (`tm_app`) | DONE-MERGED (PR #2) | — | CRITICAL | Onaylı plan |
| INF-05 | HTTP katmanı sertleştirme (helmet, CORS, body limit) | DONE-MERGED (PR #3) | — | STANDARD | Onaylı plan |
| INF-06 | Redis tabanlı auth rate limiting (fail-closed) | DONE-MERGED (PR #3) | — | STANDARD | Onaylı plan |
| INF-07 | Next.js BFF: Redis oturumu, CSRF, açık proxy koruması, güvenlik başlıkları | DONE-MERGED (PR #4) | — | CRITICAL | Onaylı plan |
| INF-08 | Yetkisiz erişim / oturum süresi e2e testleri, PR otomasyon kuralları | DONE-MERGED (PR #5) | — | FAST | Onaylı plan |
| INF-09 | Kuyruk altyapısı (BullMQ/Redis): tenant context taşıyan job, retry/backoff, ölü kuyruk, idempotency anahtarı | DONE-MERGED (PR #14, merge `6fef239`; dev `f010233`, 2026-10-30) | 3 | CRITICAL | Öneri (onay bekliyor) |
| INF-10 | CI pipeline (GitHub Actions): lint, typecheck, unit, e2e (servis konteynerli PG/Redis), frontend test; PR'da zorunlu kontrol | DONE-MERGED (PR #11, merge `9c405bd`; dev `f010233`, 2026-10-30) | 2 | STANDARD | Öneri (onay bekliyor) |
| INF-12 | Nesne depolama (S3 uyumlu; dev'de MinIO): tenant önekli anahtar, imzalı URL | DONE-MERGED (PR #77, canlı testler PR #86; dev'de MinIO ile doğrulandı, 2026-11-22) | 2 | STANDARD | Öneri (onay bekliyor) |
| INF-18 | Mağaza değiştirmede Redis hatası: sahte "token hırsızlığı" audit'i ve tüm cihazlardan çıkışın önlenmesi | DONE-MERGED (PR #10, merge `113b522`; dev `f010233`, 2026-10-30) | 2 | CRITICAL | Öneri (onay bekliyor) |
| USR-01 | Tenant-scoped firma (company) API | DONE-MERGED (PR #3) | — | CRITICAL | Onaylı plan |
| USR-02 | Firma ekranları (liste, detay, oluştur, düzenle) | DONE-MERGED (PR #4) | — | STANDARD | Onaylı plan |
| USR-T1 | Aşama 1 migration SQL'i, ön kontroller, doğrulama sorguları (`20261029090000_tenant_memberships`) | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | Onaylı plan |
| USR-T2 | Yedek ve izole prova betiği (`backup-and-rehearse.sh`), Aşama 2 SQL hazırlığı (`migrations-pending/`) | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | Onaylı plan |
| USR-T3 | ⛔ Onay kapısı — dev DB'de Aşama 1 | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | Onaylı plan |
| USR-T4 | Global kullanıcı modeli + üyelikle login/register | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | Onaylı plan |
| USR-T5 | Mağaza değiştirme ve üyelik listesi (backend + BFF + seçici) | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | Onaylı plan |
| USR-T6 | `auth_version` ile anında oturum geçersizleştirme | DONE-MERGED (PR #6; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | Onaylı plan |
| USR-17 | Güvenlik düzeltmesi: pasif / soft-delete kullanıcıya login ve refresh'te token verilmemesi, yanlış şifre audit'i arka planda | DONE-MERGED (PR #6, `140d348`, `946dec0`; merge `f1be19a`; dev `f010233`, 2026-10-30) | — | CRITICAL | PR #6 güvenlik düzeltmesi (uygulandı) |
| USR-T7 | Rol kataloğu, erişim servisi ve kurallar (`ROLE_CATALOG`, `AccessService`, `canGrant`, son owner koruması) | DONE-MERGED (PR #8, merge `cc8b72a`; dev `f010233`, 2026-10-30) | 2 | CRITICAL | Onaylı plan |
| USR-T8 | Companies modülünü firma başına role bağla; `auth/me` yetenek bayrakları | DONE-MERGED (PR #9, merge `95b5bdb`; dev `f010233`, 2026-10-30) | 2 | CRITICAL | Onaylı plan |
| USR-T9a | Mail modülü çekirdeği: `MailService.send`, SMTP/log transport, `mail.config` (prod'da `log` yasak, TLS zorunlu), Mailpit (docker), URL/token loglanmaz | DONE-MERGED (PR #12, merge `f9b5889`; dev `f010233`, 2026-10-30) | 1,5 | STANDARD | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T10a | Davet servisi çekirdeği: oluştur (Admin / firma rolleri), iptal, yeniden gönder (yeni token), lookup, kabul (yeni hesap; mevcut hesap şifreyle) | DONE-MERGED (PR #15, merge `bc37227`; dev `f010233`, 2026-10-30) | 3 | CRITICAL | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T11a | Users modülü çekirdeği: `GET /users`, `PUT /users/:userId/access`, `POST /users/:userId/deactivate` / `activate` (T6 `bumpAuthVersion` + refresh iptali), audit | DONE-MERGED (PR #19, merge `8fc7ae3`; dev `8fc7ae3`, 2026-10-30) | 2,5 | CRITICAL | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T12a | BFF route'ları çekirdeği: users + invitations (oluştur, iptal) allowlist, `PUT`, oturumsuz `invitations/lookup` ve `accept`, `/invite/*` için `Referrer-Policy: no-referrer` | DONE-MERGED (PR #22, merge `f41c88e`; dev `0437c16`, 2026-10-30) | 0,5 | CRITICAL | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T13a | Kullanıcılar sayfası (masaüstü tablo), davet diyaloğu + erişim düzenleyici, pasife al/aktifleştir; davet kabul sayfası (`loading`, `invalid`, `newAccount`, `existingAccount`, `done`) | DONE-MERGED (PR #25, merge `719aa64`; dev `5ac1401`, 2026-11-12) | 2 | STANDARD | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T14 | Yetki yükseltme ve tenant izolasyonu test paketi | DONE-MERGED (PR #23, merge `0437c16`; dev `0437c16`, 2026-10-30) | 2 | CRITICAL | Onaylı plan |
| USR-T15a | Playwright çekirdek akışlar: owner muhasebeciyi A firmasına davet eder, davetli yalnızca A'yı görür; iptal edilen bağlantı geçersiz sayfası; pasife alınan kullanıcı sonraki işlemde çıkış yapar | DONE-MERGED (PR #26, merge `eb6baf6`; dev `5ac1401`, 2026-11-12) | 1 | STANDARD | Onaylı plan — MVP dilimi (bölme: öneri, onay bekliyor) |
| USR-T16 | Tam doğrulama ve PR | DONE-MERGED (PR #28, merge `8bd98db`; dev `5ac1401`, 2026-11-12) | 1 | STANDARD | Onaylı plan |
| USR-19 | Şifre sıfırlama ve e-posta doğrulama (hash'li tek kullanımlık token) | DONE-MERGED | 3 | CRITICAL | Öneri (onay bekliyor) |
| USR-19b | Şifre sıfırlama / e-posta doğrulama sayfaları (frontend) | DONE-MERGED (PR #62, merge `cd83fea`; dev `cd83fea`, 2026-11-14) | 1 | STANDARD | Eklendi 2026-11-14 |
| DSH-01 | Uygulama kabuğu ve dashboard iskeleti | DONE-MERGED (PR #4) | — | FAST | Onaylı plan |
| CAT-01 | Katalog şeması: kategori, marka, ürün, varyant, barkod/SKU (tenant + firma kapsamlı) | DONE-MERGED (PR #13, merge `aa02144`; dev `f010233`, 2026-10-30) | 3 | CRITICAL | Öneri (onay bekliyor) |
| CAT-02 | Ürün CRUD API (liste, filtre, sayfalama, soft-delete, audit) | DONE-MERGED (PR #16, merge `6824f6f`; dev `f010233`, 2026-10-30) | 3 | STANDARD | Öneri (onay bekliyor) |
| CAT-03 | Varyant ve özellik (attribute) yönetimi | DONE-MERGED (PR #27, merge `1db22ae`; dev `5ac1401`, 2026-11-12) | 4 | STANDARD | Öneri (onay bekliyor) |
| CAT-04 | Katalog UI: liste, filtre, ürün formu, varyant editörü | DONE-MERGED (PR #30, merge `6a3eea0`; dev `5ac1401`, 2026-11-12) | 4 | STANDARD | Öneri (onay bekliyor) |
| CAT-05 | Fiyat yönetimi: liste fiyatı, kanal fiyatı, KDV oranı (`decimal` + para birimi) | DONE-MERGED (PR #29, merge `28a03ae`; dev `5ac1401`, 2026-11-12) | 2 | STANDARD | Öneri (onay bekliyor) |
| CAT-06 | Kanal kategori ağacı ve zorunlu özellik eşleme modeli + UI | DONE-MERGED (PR #34, merge `8ee40bb`; dev `8ee40bb`, 2026-11-12; backend dilimi, UI → CAT-06b) | 4 | STANDARD | Öneri (onay bekliyor) |
| IMP-01 | Excel/CSV şablonu, satır doğrulama, deneme (dry-run) raporu | DONE-MERGED (PR #57, merge `0568b56`; dev `0568b56`, 2026-11-14) | 3 | STANDARD | Öneri (onay bekliyor) |
| IMG-01 | Görsel yükleme, sıralama, ürün/varyanta bağlama | DONE-MERGED (PR #86; dev `ceee47e`, 2026-11-22) | 3 | CRITICAL | Öneri (onay bekliyor) |
| INT-01 | `ChannelAdapter` arayüzü, kanal hesabı modeli, kimlik bilgisi şifreleme (envelope encryption, anahtar rotasyonu) | DONE-MERGED (PR #32, merge `7b3c0b9`; dev `7b3c0b9`, 2026-11-12) | 4 | CRITICAL | Öneri (onay bekliyor) |
| INT-02 | Senkron motoru: kanal başına rate limiter, retry, idempotency, senkron logu, çakışma çözümü | DONE-MERGED | 5 | CRITICAL | Öneri (onay bekliyor) |
| INT-03 | Entegrasyon yönetim UI: bağla, test et, durum, hata logu | DONE-MERGED (PR #40, merge `65fcf85`; dev `65fcf85`, 2026-11-14) | 3 | STANDARD | Öneri (onay bekliyor) |
| INT-TY-01 | Trendyol bağlantısı + ürün oluşturma/güncelleme, batch durum takibi | DONE-MERGED (2026-12-14: 01b-2 yeni ürün oluşturma PR #253, #254, #257 dev'de; gerçek Trendyol'a gönderim denenmedi, prod alan adı bekliyor. Geçmiş: 01a DONE-MERGED PR #95; 01b-1 içerik güncelleme DONE-MERGED PR #131, UI DONE-MERGED #137; 01b-2 ürün oluşturma DONE-MERGED) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-TY-02 | Trendyol stok ve fiyat senkronu | DONE-MERGED (PR #98, #99, #102) | 3 | STANDARD | Öneri (onay bekliyor) |
| INT-TY-03 | Trendyol sipariş çekme, paket durumu, kargo bilgisi, iptal (tedarik edememe) ve iade (claim) senkronu, yerel stok iadesi | DONE-MERGED (dev `c613d19`; takip no yazma iptal: Trendyol servisi yok; 03a DONE-MERGED PR #108; 03b DONE-MERGED PR #111/#112; dev `c0d13f9`; 03c-1 paket durumu DONE-MERGED #125 (dev `fa20851`); 03c-2 claim DONE-MERGED, dosyalı ret DONE-MERGED #139) | 6 | STANDARD | Öneri (onay bekliyor) |
| ORD-01 | Sipariş şeması: sipariş, kalem, durum geçmişi, kanal referansı (tekil `channel + external_id`) | DONE-MERGED (PR #42, merge `93c03b1`; dev `93c03b1`, 2026-11-14) | 2 | CRITICAL | Öneri (onay bekliyor) |
| ORD-02 | Sipariş API ve durum makinesi (geçersiz geçiş reddi, audit) | DONE-MERGED (PR #47, merge `9062bb6`; dev `9062bb6`, 2026-11-14) | 4 | STANDARD | Öneri (onay bekliyor) |
| ORD-03 | Sipariş UI: liste, filtre, detay, toplu işlem (etiket yazdır, durum) | DONE-MERGED (PR #49, merge `75ce1de`; dev `75ce1de`, 2026-11-14) | 3 | STANDARD | Öneri (onay bekliyor) |
| INV-01 | Depo ve stok şeması; append-only stok hareketleri | DONE-MERGED (PR #44, merge `458ee82`; dev `458ee82`, 2026-11-14) | 3 | CRITICAL | Öneri (onay bekliyor) |
| INV-02 | Rezervasyon ve sipariş bağlı düşüm (eşzamanlılık güvenli) | DONE-MERGED (PR #51, merge `9d4eb11`; dev `9d4eb11`, 2026-11-14) | 4 | CRITICAL | Öneri (onay bekliyor) |
| INV-03 | Stok UI, düşük stok eşiği ve uyarısı | DONE-MERGED (PR #55, merge `ad4de17`; dev `ad4de17`, 2026-11-14) | 2 | STANDARD | Öneri (onay bekliyor) |
| SHP-02 | Pazaryeri kargo entegrasyonu üzerinden etiket ve takip numarası | DONE-MERGED (PR #109, #110; dev `c0d13f9`) | 3 | CRITICAL | Öneri (onay bekliyor) |
| RPT-01 | Satış raporları (dönem, kanal, ürün) | DONE-MERGED (PR #53, merge `633f250`; dev `633f250`, 2026-11-14) | 3 | STANDARD | Öneri (onay bekliyor) |
| OPS-01 | Yapılandırılmış log + hata izleme (ör. Sentry), istek kimliği | DONE-MERGED (`ce85f36`, PR yok — süreç sapması, bkz. PROJECT_STATUS §3n; dev `ce85f36`, 2026-11-14; Sentry hariç, kullanıcı kararı) | 2 | STANDARD | Öneri (onay bekliyor) |
| OPS-03 | Otomatik yedekleme ve geri yükleme (PITR), geri yükleme tatbikatı | IN PROGRESS (PR #85, #90 merge edildi: dev yedek, temiz ortam DB + nesne geri yükleme, sentetik PITR provası; kalan: prod altyapı kararı, zamanlayıcı) | 3 | CRITICAL | Öneri (onay bekliyor) |
| OPS-08 | `backup-and-rehearse.sh` genelleştirme (son migration'dan başlangıç, `verify.sql`, `down.sql` provası) | DONE-MERGED (PR #45, merge `63bbb94`; dev provasında kullanıldı, 2026-11-14) | 1 | STANDARD | Kullanıcı kararı (2026-10-30) |

### Sürüm B — Ticari SaaS (62 görev: 0 tamamlandı + 62 kalan; kalan tahmin 190 iş günü; 23 EPIC)

| ID | Görev | Durum | Tahmin | Mod | Kaynak |
|---|---|---|---|---|---|
| INF-11 | Staging ortamı ve deploy pipeline (migration `migrate deploy` adımı, onay kapısı, geri dönüş) | DONE-MERGED (PR #159) | 4 | CRITICAL | Öneri (onay bekliyor) |
| INF-13 | Secret yönetimi ve yapılandırma doğrulaması (prod'da secret manager) | DONE-MERGED (PR #157) | 2 | CRITICAL | Öneri (onay bekliyor) |
| INF-14 | Redis yüksek erişilebilirlik (replika + failover) ve alarm | IN-PROGRESS (Sentinel desteği + compose katmanı; yerel kesinti testi 7,4 sn, 2026-12-16; prod kurulumu ve alarm sunucuyu bekliyor) | 3 | STANDARD | Öneri (onay bekliyor) |
| INF-15 | CAPTCHA (kayıt + tekrarlı başarısız login) ve sızmış şifre kontrolü (HIBP k-anonymity) | DONE-MERGED | 2 | STANDARD | Tamamlandı (2026-12-11) |
| INF-16 | Nonce tabanlı CSP (`unsafe-inline` kaldırılır) | DONE-MERGED | 2 | STANDARD | Tamamlandı (2026-12-11) |
| INF-17 | Prod ağ/TLS yapılandırması: `TRUST_PROXY`, `BFF_TRUST_PROXY`, backend yalnız iç ağ, HTTPS | DONE-MERGED | 2 | CRITICAL | Tamamlandı (2026-12-12) |
| INF-19 | BFF `forceRefresh` yarışı (`stillNeeded`) nedeniyle oturum kapanması | DONE-MERGED (PR #78; dev `804886c`, 2026-11-22) | 2 | CRITICAL | Öneri (onay bekliyor) |
| INF-20 | Kayıtta `409` ile hesap varlığının sızması (kullanıcı numaralandırma) | DONE-MERGED (PR #81) | 1 | CRITICAL | Öneri (onaylandı) |
| INF-21 | Smoke görsel yükleme bölümünün önkoşul başarısızken çökmesi | DONE-MERGED (PR #186; dev `b0ebacc`, 2026-12-10) | 0,5 | FAST | Kullanıcı kararı (2026-12-09) |
| USR-T9 | Mail modülü ve Mailpit | DONE-MERGED (PR #74; dev `804886c`, 2026-11-22) | 0,5 | STANDARD | Onaylı plan |
| USR-T10 | Davet servisi (oluştur, yeniden gönder, iptal, lookup, kabul) | DONE-MERGED (PR #79; dev `804886c`, 2026-11-22) | 1 | CRITICAL | Onaylı plan |
| USR-T11 | Users modülü (liste, erişim düzenleme, pasife alma) | DONE-MERGED (PR #80; dev `804886c`, 2026-11-22) | 0,5 | CRITICAL | Onaylı plan |
| USR-T12 | BFF route'ları (kullanıcı/davet allowlist, oturumsuz davet route'ları) | DONE-MERGED (PR #79; dev `804886c`, 2026-11-22) | 0,5 | CRITICAL | Onaylı plan |
| USR-T13 | Kullanıcılar sayfası, davet diyaloğu, davet kabul sayfası | DONE-MERGED (PR #87; dev `ceee47e`, 2026-11-22) | 1 | STANDARD | Onaylı plan |
| USR-T15 | Playwright akışları (davet, erişim, mağaza değiştirme, mobil) | DONE-MERGED (PR #87; dev `ceee47e`, 2026-11-22) | 1 | STANDARD | Onaylı plan |
| USR-18 | Aşama 2 migration: eski `users.tenant_id` kolonunu (ve iki indeksini) kaldırma. `users.is_active` **korunur**: global hesap anahtarıdır; login, refresh, JwtAuthGuard, kurtarma ve hesap silme okur (karar 2026-12-06). Önce `User.tenantId`'siz kod, sonra migration; geri dönüş `down.sql` ile `_mig_snapshot_users`'tan | DONE-MERGED (PR #154) | 3 | CRITICAL | Öneri (onay bekliyor) |
| USR-20 | İki adımlı doğrulama (TOTP) ve kurtarma kodları | DONE-MERGED | 3 | CRITICAL | Tamamlandı (2026-12-12) |
| USR-21 | Sahiplik devri (owner rolünü devretme) | DONE-MERGED (PR #232) | 1,5 | CRITICAL | Kullanıcı kararı (2026-10-30) |
| DSH-02 | KPI kartları: günlük sipariş, ciro, bekleyen kargo, düşük stok, entegrasyon hataları | DONE-MERGED (PR #64, merge `3f45f98`; dev `4c029c0`, 2026-11-14; Sürüm B görevi, öne alındı) | 3 | STANDARD | Öneri (onay bekliyor) |
| DSH-03 | Bildirim merkezi (uygulama içi + e-posta tercihleri) | DONE-MERGED (PR #222) | 3 | STANDARD | Öneri (onay bekliyor) |
| IMP-02 | Asenkron içe aktarma işi (kuyruk), ilerleme ve hata raporu indirme | DONE-MERGED (PR #117, dev `c0d13f9`) | 3 | CRITICAL | Öneri (onay bekliyor) |
| IMP-03 | URL'den ürün içe aktarma (sayfa/feed çekme) | DONE-MERGED (PR #286, dev c1523b7) | 4 | CRITICAL | Öneri (onay bekliyor) |
| IMP-04 | Toplu dışa aktarma (ürün, stok, fiyat) | DONE-MERGED (PR #69, merge `dc64348`; dev `dc64348`, 2026-11-14; Sürüm B, öne alındı) | 2 | FAST | Öneri (onay bekliyor) |
| IMG-02 | Yeniden boyutlandırma/türev üretimi ve pazaryeri görsel kurallarına uygunluk kontrolü | DONE-MERGED (PR #219) | 2 | STANDARD | Öneri (onay bekliyor) |
| INT-04 | Webhook alıcısı (imza doğrulama, tekrar oynatma koruması) | DONE-MERGED (PR #285, dev 683bebe) | 2 | CRITICAL | Öneri (onay bekliyor) |
| INT-HB-01 | Hepsiburada bağlantısı + listeleme/katalog eşleme | DONE-MERGED (PR #255; dev 3e38c12; canlı doğrulama ERTELENDİ 2026-12-16) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-HB-02 | Hepsiburada stok ve fiyat senkronu | DONE-MERGED (PR #329, dev `723812a`, merge `1282252`; stok/fiyat okuma + yazma; canlı Hepsiburada doğrulaması yok, uç/alan adları doğrulanmadı) | 3 | STANDARD | Öneri (onay bekliyor) |
| INT-HB-03 | Hepsiburada sipariş, paketleme, kargo, iptal/iade | DONE-MERGED (03a sipariş çekme PR #331; 03b/c paketleme, kargo, iptal/iade ve 03a kalem listesi düzeltmesi PR #411, merge ve dev `645e01f`, 2026-12-27; canlı doğrulama yok) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-AMZ-01 | Amazon SP-API bağlantısı (LWA OAuth, uygulama kaydı) + listeleme (Listings/Feeds) | IN-PROGRESS (bağlantı + listing okuma/eşleme DONE-MERGED: PR #333, dev `723812a`, merge `4787911`, bağımsız CRITICAL inceleme blocker/high yok; kalan: Feeds ile ürün oluşturma, ürün tipi şeması doğrulaması, uygulama kaydı (kullanıcı); canlı doğrulama yok) | 6 | CRITICAL | Öneri (onay bekliyor) |
| INT-AMZ-02 | Amazon stok ve fiyat senkronu | DONE-MERGED (PR #335, dev `723812a`, merge `b59485a`; yazma yalnız TR marketplace; canlı doğrulama yok) | 4 | STANDARD | Öneri (onay bekliyor) |
| INT-AMZ-03 | Amazon sipariş (PII için kısıtlı veri erişimi), kargo onayı, iade | IN-PROGRESS (03a sipariş çekme, PII'siz DONE-MERGED: PR #336 `4cbb680`, dev `723812a`; kalan: kargo onayı ve iade yazmaları; canlı doğrulama yok) | 5 | CRITICAL | Öneri (onay bekliyor) |
| INT-N11-01 | n11 bağlantısı + ürün/listeleme | DONE-MERGED (PR #330, dev `723812a`, merge `5a1d113`; canlı n11 doğrulaması yok, yanıt alanları doğrulanmadı; portal fiyatı kullanıcı kararı bekliyor) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-N11-02 | n11 stok ve fiyat senkronu | DONE-MERGED (PR #332, dev `723812a`, merge `5fb33bc`; canlı doğrulama yok; resmî belgeye uyum düzeltmesi PR #427, merge ve dev `035a545`, 2026-12-30) | 3 | STANDARD | Öneri (onay bekliyor) |
| INT-N11-03 | n11 sipariş, kargo, iptal/iade | DONE-MERGED (PR #426, merge `957241e`, 2026-12-29: onay, kargo bilgisi, iptal/iade ve 03a yanıt biçimi düzeltmesi; 03a sipariş çekme PR #334; canlı doğrulama yok) | 5 | STANDARD | Öneri (onay bekliyor) |
| ORD-04 | Manuel / telefonla sipariş girişi | DONE-MERGED (PR #224) | 1,5 | FAST | Öneri (onay bekliyor) |
| INV-04 | Çoklu depo transferi ve stok sayımı | DONE-MERGED (PR #71, merge `cb07e60`; dev `cb07e60`, 2026-11-14; API + arayüz (PR #73); Sürüm B, öne alındı) | 3 | STANDARD | Öneri (onay bekliyor) |
| SHP-01 | İptal ve iade akışı: talep, onay/ret, stok iadesi, kanal bildirimi | DONE-MERGED (PR #120) | 4 | CRITICAL | Öneri (onay bekliyor) |
| SHP-03 | Anlaşmalı kargo firmaları API'leri (ör. Yurtiçi, Aras, MNG) | DONE-MERGED | 5 | STANDARD | Tamamlandı (2026-12-11) |
| EFT-01 | Özel entegratör adapter soyutlaması + ilk entegratör (sözleşme ve test hesabı gerekir) | DONE-MERGED (PR #161, #164; canlı hesapla yalnız giriş denemesi başarılı 2026-12-16; stage ve e-Arşiv iptal ucu denenmedi) | 3 | CRITICAL | Öneri (onay bekliyor) |
| EFT-02 | Siparişten e-Arşiv / e-Fatura kesimi (mükellef sorgusu, seri/numara, KDV) | DONE-MERGED (PR #164) | 3,5 | CRITICAL | Öneri (onay bekliyor) |
| EFT-03 | Fatura iptali ve iade faturası | DONE-MERGED (PR #194; dev `45b8d18`) | 2,5 | CRITICAL | Öneri (onay bekliyor) |
| EFT-04 | Faturanın pazaryerine iletilmesi (link/PDF) | DONE-MERGED | 1 | STANDARD | Öneri (onay bekliyor) |
| CRM-01 | Müşteri modeli (siparişten türetme, adres), KVKK alan maskeleme | DONE-MERGED (PR #114; dev `c0d13f9`) | 2 | CRITICAL | Öneri (onay bekliyor) |
| CRM-02 | Müşteri UI: liste, detay, sipariş geçmişi | DONE-MERGED (PR #115; dev `c0d13f9`) | 2 | FAST | #114 üstüne kurulu |
| CRM-03 | Tedarikçi ve satın alma siparişi (stok girişine bağlı) | DONE-MERGED (PR #223) | 4 | STANDARD | Öneri (onay bekliyor) |
| CMP-01 | Kanal kampanya/indirim yönetimi (planlı fiyat değişimi, geri alma) | DONE-MERGED | 4 | STANDARD | Tamamlandı (2026-12-11) |
| PRF-01 | Maliyet ve gider modeli: ürün maliyeti, komisyon tablosu, kargo, sabit gider dağıtımı | DONE-MERGED (PR #189/#190) | 2,5 | STANDARD | Öneri (onay bekliyor) |
| PRF-02 | Sipariş ve ürün bazlı kâr hesaplama (iade/iptal etkisi dahil) | DONE-MERGED (PR #191) | 2,5 | STANDARD | Öneri (onay bekliyor) |
| PRF-03 | Kârlılık raporu UI (ürün, kanal, dönem) | DONE-MERGED (PR #192) | 2,5 | STANDARD | Öneri (onay bekliyor) |
| STL-01 | Hakediş/finans verisi çekme (Trendyol, Hepsiburada finans API'leri) | DONE-MERGED | 5 | STANDARD | Tamamlandı (2026-12-11) |
| STL-02 | Mutabakat motoru: beklenen (sipariş − komisyon − kesinti) vs ödenen | DONE-MERGED | 4 | STANDARD | Tamamlandı (2026-12-11) |
| STL-03 | Fark raporu ve UI | DONE-MERGED | 3 | STANDARD | Tamamlandı (2026-12-11) |
| RPT-02 | Stok raporları (değer, devir, stoksuz kalma) | DONE-MERGED (PR #103, #105; dev `e87ae50`) | 2 | CRITICAL | Öneri (onay bekliyor) |
| RPT-03 | Excel/PDF dışa aktarma ve zamanlanmış e-posta raporu | DONE-MERGED | 3 | STANDARD | Tamamlandı (2026-12-11) |
| SUB-01 | Plan/paket ve limit modeli (kanal sayısı, ürün, kullanıcı) | DONE-MERGED (PR #142) | 2 | CRITICAL | Öneri (onay bekliyor) |
| SUB-02 | Ödeme sağlayıcı entegrasyonu (ör. iyzico/PayTR; kart saklama sağlayıcıda, tokenization) | IN-PROGRESS | 5 | CRITICAL | Öneri (onay bekliyor) |
| SUB-03 | Faturalama döngüsü: deneme süresi, yenileme, başarısız ödeme takibi (dunning), abonelik faturası | DONE-MERGED | 4 | CRITICAL | Öneri (onay bekliyor) |
| SUB-04 | Limit uygulama (feature gating) ve plan aşımı uyarısı | DONE-MERGED (PR #144) | 3 | STANDARD | Öneri (onay bekliyor) |
| OPS-02 | Metrikler, uptime ve alarm (DB, Redis, kuyruk, entegrasyon hata oranı) | DONE-MERGED (PR #229) | 3 | STANDARD | Öneri (onay bekliyor) |
| OPS-06 | Yük ve performans testi (senkron, sipariş içeri alma, raporlar) | IN-PROGRESS (okuma/rapor yolları ölçüldü, `docs/PERFORMANCE.md`; sipariş içeri alma yükü ölçüldü; senkron işi yükü ölçüldü (2026-12-16); prod ölçümü kaldı) | 3 | STANDARD | Öneri (onay bekliyor) |
| OPS-04 | Sistem yöneticisi (süper admin) paneli: tenant listesi, askıya alma, süreli ve audit'li destek erişimi | DONE-MERGED (PR #248, #250, #259, #260, #262, #263, #265) | 5 | CRITICAL | Öneri (onay bekliyor) |
| OPS-05 | KVKK: veri dışa aktarma/silme talebi, saklama süreleri, aydınlatma metni | DONE-MERGED (PR #148, #150) | 4 | CRITICAL | Öneri (onay bekliyor) |
| OPS-07 | Bağımsız güvenlik denetimi / sızma testi ve bulguların kapatılması | IN-PROGRESS (kod denetimi 2026-12-16, bkz. SECURITY.md; prod sızma testi sunucuyu bekliyor) | 4 | CRITICAL | Öneri (onay bekliyor) |
| FKC-01 | Ürün bazlı abonelik ve erişim (`pazarvision` / `faturakes`) | DONE-MERGED (PR #167) | 3 | CRITICAL | Kullanıcı kararı (2026-12-07) |
| FKC-02 | FaturaKes ekranlarının web'e uyarlanması | DONE-MERGED (PR #173) | 5 | STANDARD | Kullanıcı kararı (2026-12-07) |
| FKC-03 | `faturakes.pazarvision.com.tr` host'una göre ürün kapsamı | DONE-MERGED (PR #176) | 1,5 | CRITICAL | Kullanıcı kararı (2026-12-07) |
| FKC-04 | Masaüstü FaturaKes'ten buluta isteğe bağlı taşıma aracı | DONE-MERGED | 3 | CRITICAL | Kullanıcı kararı (2026-12-07) |
| FKC-06 | Davet/şifre sıfırlama bağlantısının ürün adresi | DONE-MERGED (PR #182) | 1 | CRITICAL | Kullanıcı kararı (2026-12-09) |
| FKC-05 | FaturaKes plan limitlerinin uygulanması | DONE-MERGED (PR #171) | 1,5 | STANDARD | FKC-01 bağımsız inceleme (2026-12-08) |

### Sürüm C — Gelişmiş SaaS (21 görev: 0 tamamlandı + 21 kalan; kalan tahmin 87 iş günü; 9 EPIC)

| ID | Görev | Durum | Tahmin | Mod | Kaynak |
|---|---|---|---|---|---|
| AIU-01 | Başlık/açıklama/anahtar kelime önerisi (pazaryeri kurallarına göre), onaylı uygulama | DONE-MERGED | 3 | STANDARD | Tamamlandı (2026-12-11) |
| AIU-02 | Görselden özellik çıkarma (renk, materyal, kategori önerisi) | DONE-MERGED (PR #218; arayüz yok, yalnız API — R-37) | 3 | STANDARD | Öneri (onay bekliyor) |
| AIU-03 | Toplu AI zenginleştirme (içe aktarılan ürünler için kuyrukta) | DONE-MERGED | 2 | STANDARD | Tamamlandı (2026-12-12) |
| IMG-03 | AI arka plan temizleme / beyaz fon | DONE-MERGED (PR #306) | 2 | FAST | Öneri (onay bekliyor) |
| INT-PZR-01 | Pazarama bağlantısı + ürün/listeleme | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-PZR-02 | Pazarama stok ve fiyat senkronu | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 3 | STANDARD | Öneri (onay bekliyor) |
| INT-PZR-03 | Pazarama sipariş, kargo, iptal/iade | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-CS-01 | ÇiçekSepeti bağlantısı + ürün/listeleme | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-CS-02 | ÇiçekSepeti stok ve fiyat senkronu | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 3 | STANDARD | Öneri (onay bekliyor) |
| INT-CS-03 | ÇiçekSepeti sipariş, kargo, iptal/iade | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 5 | STANDARD | Öneri (onay bekliyor) |
| INT-TEMU-01 | Temu satıcı API bağlantısı + ürün/listeleme (TR satıcı API erişimi doğrulanmalı) | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 6 | STANDARD | Öneri (onay bekliyor) |
| INT-TEMU-02 | Temu stok ve fiyat senkronu | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 4 | STANDARD | Öneri (onay bekliyor) |
| INT-TEMU-03 | Temu sipariş, kargo, iptal/iade | PLANNED (ERTELENDİ 2026-12-17, kullanıcı kararı: Sürüm C'den şimdilik çıkarıldı, en sona bırakıldı) | 5 | STANDARD | Öneri (onay bekliyor) |
| EFT-05 | Muhasebe dışa aktarımı (ör. Logo, Mikro, Paraşüt formatları) | DONE-MERGED (PR #239) | 3 | STANDARD | Öneri (onay bekliyor) |
| CMP-02 | Reklam harcaması içe aktarma (kanal reklam API'leri / dosya) | DONE-MERGED (PR #300) | 3 | STANDARD | Öneri (onay bekliyor) |
| CMP-03 | AI kampanya optimizasyon önerisi (bütçe, indirim oranı) | DONE-MERGED (PR #303) | 4 | STANDARD | Öneri (onay bekliyor) |
| RPT-04 | Gelişmiş analitik (kanal karşılaştırma, kohort, trend) | DONE-MERGED | 5 | STANDARD | Tamamlandı (2026-12-12) |
| AIE-01 | `ai-engine` çekirdeği: LLM sağlayıcı soyutlaması, tenant kotası/maliyet takibi, prompt injection ve veri sızıntısı koruması | DONE-MERGED (PR #218) | 5 | CRITICAL | Öneri (onay bekliyor) |
| AIE-02 | AI asistan (sohbet): salt-okunur, kullanıcının yetkisiyle sınırlı sorular | IN-PROGRESS (ilk dilim DONE-MERGED (PR #274, dev 9c6c8a6); ikinci dilim backend DONE-MERGED (PR #310, dev c8ccacf); sohbet arayüzü DONE-MERGED (PR #312, dev c8ccacf)) | 5 | CRITICAL | Öneri (onay bekliyor) |
| AIE-03 | Kural tabanlı otomasyonlar (fiyat/stok kuralları; öneri → onay → uygula) | DONE-MERGED (PR #301) | 5 | STANDARD | Öneri (onay bekliyor) |
| AIE-04 | Satış tahmini ve stok yenileme önerisi | DONE-MERGED (PR #237) | 5 | STANDARD | Öneri (onay bekliyor) |

---

## Özet sayılar

| Ölçü | Değer |
|---|---|
| Modül | 20 |
| EPIC | 34 (FKC-E1 2026-12-07) |
| Görev | 150 (kanonik görev satırları tekilleştirilerek sayıldı) |
| DONE-MERGED | 133 |
| DONE-PR | 0 |
| DONE-NOT-DEPLOYED | 0 |
| IN-PROGRESS | 8 (OPS-03, INF-14, INT-AMZ-01, INT-AMZ-03, AIE-02, SUB-02, OPS-06, OPS-07) |
| BLOCKED | 0 |
| PLANNED | 9 (Pazarama, ÇiçekSepeti, Temu; 2026-12-17 kullanıcı kararıyla ertelendi) |
| Sürüm A | 60 görev (59 tamamlandı + 1 kalan), kalan görevlerin toplam tahmini 3 iş günü |
| Sürüm B | 69 görev (62 tamamlandı + 7 kalan), kalan görevlerin toplam tahmini 31 iş günü |
| Sürüm C | 21 görev (11 tamamlandı + 10 kalan), kalan görevlerin toplam tahmini 46 iş günü |
| Mod: CRITICAL / STANDARD / FAST | 66 / 76 / 8 |
| Kaynak (2026-11-22 sayımı, 146 görev): Onaylı plan / Onaylı plan MVP dilimi / PR #6 düzeltmesi / Kullanıcı kararı / Öneri / Sonradan eklenen (USR-19b) | 27 / 6 / 1 / 6 / 105 / 1 |

2026-12-22 sayımı (kaynak satırı hariç) yalnızca kanonik modül tablolarını kullanır; süren görevlerin tahmini, biten dilimler düşülmeden tam sayılır; sürüm özetlerinde yinelenen satırlar tekrar sayılmaz. Eforlar kalan görevlerin tahmin toplamıdır; paralel çalışma ve dış beklemeler dahil takvim süresi değildir. Sürüm tarihleri bu değişiklikte yeniden hesaplanmadı.
