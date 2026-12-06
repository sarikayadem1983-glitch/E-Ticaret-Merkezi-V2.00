# Prod kurulum planı (OPS-03) — TASLAK, onay bekliyor

Durum: 2026-12-06 taslak. Sunucu satın alınmadı, alan adı yönlendirilmedi, prod kurulumu yapılmadı.
Fiyatlar 2026-12 itibarıyla **tahmindir**; sipariş öncesi sağlayıcıdan güncel teklif alınır.
İlgili: `docs/BACKUP.md` (RPO/RTO, aday A teknik doğrulaması), `docs/SECURITY.md`,
`docs/KVKK_SAKLAMA_IMHA_POLITIKASI.md`, görevler OPS-03, INF-11, INF-13, INF-14, INF-17, OPS-02.

## 1. Karar: barındırma seçeneği

| | A. Türkiye'de VPS (öneri) | B. DigitalOcean Frankfurt, yönetilen servisler |
|---|---|---|
| KVKK | Veri yurt içinde; m.9 yurt dışı aktarım yükümlülüğü yok | Yurt dışı aktarım: KVKK standart sözleşmesi + imzadan sonra 5 iş günü içinde Kurul'a bildirim; aydınlatma metni güncellenir |
| PostgreSQL | Docker'da PG 16, kendi yönetimimiz; WAL arşivi + PITR bizim kurulumumuz | Yönetilen PG; 7 gün PITR hazır; 2026-11-30'dan beri Standard Edition en fazla 4 GiB RAM |
| Redis | Docker'da Redis 7 (AOF açık) | Yönetilen Valkey (teknik doğrulama 2026-11-22'de geçti), yedeği yok |
| Nesne depolama | MinIO (aynı sunucu) + uzak kopya | Spaces (S3 uyumlu) |
| İşletim yükü | Yüksek: güncelleme, yedek, izleme bizde | Düşük-orta |
| Erişilebilirlik | Tek düğüm; donanım arızasında yedekten dönüş (RTO hedefi 1 saat) | Tek düğüm SLA %99,5; isteğe bağlı standby |

**Öneri: A.** Gerekçe: uygulamanın bugün yurt dışına kişisel veri aktarmaması korunur, maliyet düşük,
mevcut `docker-compose` yapısına yakın. B, işletim yükünü azaltır ama KVKK m.9 sözleşme ve bildirim işi getirir.

## 2. Sunucu gereksinimleri (A)

| Sunucu | Görev | En az | Önerilen |
|---|---|---|---|
| `app-1` (İstanbul, Tier III) | Caddy, frontend (Next.js), backend (NestJS + worker), PostgreSQL 16, Redis 7, MinIO | 4 vCPU, 8 GB RAM, 160 GB NVMe | 4 vCPU, 16 GB RAM, 240 GB NVMe |
| `backup-1` (farklı veri merkezi, Türkiye) | WAL arşivi, günlük dump, MinIO kopyası; şifreli | 1 vCPU, 2 GB RAM, 200 GB disk | Aynı; ya da Türkiye'de S3 uyumlu nesne depolama |

İşletim sistemi Ubuntu 24.04 LTS, otomatik güvenlik güncellemeleri. Sağlayıcıdan istenecekler: Türkiye'de veri merkezi
(adres), KVKK veri işleyen sözleşmesi, snapshot desteği, IPv4 + ters DNS, DDoS koruması.

## 3. Aylık maliyet tahmini

| Kalem | A (tahmin) | B (tahmin) |
|---|---|---|
| Uygulama sunucusu | ~15–40 USD | Droplet 2–4 vCPU / 4–8 GB: ~24–48 USD |
| Veritabanı | (app-1 içinde) | Yönetilen PG: ~30–60 USD (standby ile ×2) |
| Redis | (app-1 içinde) | Yönetilen Valkey 1 GB: ~15 USD |
| Yedek sunucusu / depolama | ~5–15 USD | Spaces: ~5 USD + uzak şifreli dump |
| Sağlayıcı snapshot | ~2–8 USD | Droplet yedeği (+%20): ~5–10 USD |
| SMTP (işlem e-postası) | ~0–10 USD | ~0–10 USD |
| KMS (`CHANNEL_KEKS`) | 0 (secret dosyası, INF-13) | AWS KMS ~1 USD (yurt dışı, yalnız anahtar) |
| Alan adı `.com.tr` | yıllık, mevcut | yıllık, mevcut |
| SSL | 0 (Let's Encrypt) | 0 |
| **Toplam** | **~25–70 USD/ay** | **~85–150 USD/ay** |

## 4. pazarvision.com.tr bağlantı planı

| Kayıt | Değer | Amaç |
|---|---|---|
| `A` `app.pazarvision.com.tr` | `app-1` IPv4 | Uygulama (frontend + BFF) |
| `A` `pazarvision.com.tr`, `CNAME` `www` | `app-1` (ya da tanıtım sitesi) | Ana alan, `app.`'e yönlendirme |
| `CAA` `pazarvision.com.tr` | `0 issue "letsencrypt.org"` | Yalnız Let's Encrypt sertifika verir |
| `SPF` (`TXT`), `DKIM`, `DMARC` (`_dmarc`, `p=quarantine`) | SMTP sağlayıcısının değerleri | `MAIL_FROM` (ör. `bildirim@pazarvision.com.tr`) teslim edilebilirliği |
| `MX` | Türkiye'de barındırılan e-posta | KVKK başvuru adresi Gmail'den taşınır (yurt dışı aktarım kapanır) |

Backend için ayrı alan adı **açılmaz**: BFF backend'e iç ağdan (`BACKEND_URL=http://backend:4000`) gider; backend
portu dışarıya kapalıdır (INF-17). DNS önce TTL 300 sn ile kurulur, doğrulamadan sonra 3600'e çıkarılır.

Prod ortam değişkenleri: `APP_ORIGIN`, `FRONTEND_URL`, `CORS_ORIGINS` = `https://app.pazarvision.com.tr`;
`TRUST_PROXY=1`, `BFF_TRUST_PROXY=1`, `ENFORCE_HTTPS=true`, `SYNC_LIVE_CALLS=true` (yalnız prod),
`MAIL_TRANSPORT=smtp`, `PRIVACY_NOTICE_DRAFT=false` (yalnız hukuki onaydan sonra).

## 5. Gereksinimler

### SSL/TLS
- Caddy ile otomatik Let's Encrypt (HTTP-01) ve yenileme; TLS 1.2+; HSTS önce `max-age=300`, sonra 1 yıl.
- HTTP → HTTPS yönlendirme; `CAA` kaydı.

### PostgreSQL
- PG 16, yalnız Docker iç ağı; dışarıya port yok.
- Roller: `setup-roles.sql` (`tm_app` en az yetki, `tm_migrator` migration). Uygulama sahip rolüyle çalışmaz.
- `prisma migrate deploy` yalnız deploy adımında; öncesinde doğrulanmış yedek (`backup.sh`).
- `shared_buffers` ~%25 RAM, `max_connections` ≤ 100, `log_min_duration_statement=500ms`.

### Redis
- Redis 7, iç ağ, `requirepass`, `maxmemory-policy noeviction` (BullMQ şartı), AOF `everysec`.
- Kayıpta etki: oturumlar, rate-limit sayaçları, kuyruk. HA sonra (INF-14).

### Docker
- Tek `docker-compose.prod.yml`: caddy, frontend, backend, postgres, redis, minio; sabit sürüm etiketi/digest.
- Kalıcı hacimler (postgres, redis, minio); `restart: unless-stopped`; sağlık kontrolleri; log döndürme (`max-size`).
- İmajlar CI'da üretilir, commit SHA ile etiketlenir (INF-11); sunucuda build yapılmaz.
- Konteynerler root olmayan kullanıcıyla çalışır.

### Yedekleme (OPS-03 kalanı)
- PITR: WAL arşivi (`archive_command` / wal-g) `backup-1`'e; RPO hedefi 5 dk.
- Günlük `pg_dump` (custom) + MinIO kopyası, şifreli (age/GPG); saklama 35 gün (KVKK politika taslağıyla uyumlu).
- Zamanlayıcı: systemd timer; başarısızlıkta alarm (OPS-02).
- Aylık geri yükleme tatbikatı `backup-1` üzerinde (`restore-rehearsal.sh`); RTO ölçülür ve `BACKUP.md`'ye yazılır.

### Güvenlik
- SSH: yalnız anahtar, root girişi kapalı, `fail2ban`; mümkünse yalnız belirli IP veya WireGuard.
- Güvenlik duvarı (`ufw`): yalnız 80/443 ve SSH açık.
- Secret'lar repoda yok; sunucuda `chmod 600` env dosyası veya secret manager (INF-13). `JWT_ACCESS_SECRET`,
  `SESSION_SECRET`, `CHANNEL_KEKS`, DB/Redis/MinIO şifreleri prod için yeniden üretilir.
- `CHANNEL_KEKS` yedeği ayrı ve çevrimdışı saklanır (kaybı = pazaryeri kimlik bilgilerinin kaybı).
- Uptime ve alarm (OPS-02); hata izleme kararı (OPS-01: Sentry hariç).
- Canlı öncesi değerlendirilir: INF-15 (CAPTCHA), INF-16 (nonce CSP), INF-17 (ağ/TLS).

## 6. Canlıya çıkış engelleri (kurulumdan bağımsız)

1. Aydınlatma metni son hukuki onayı ve iki boş alan (yurt dışı aktarım, imha politikası atfı); sonra `PRIVACY_NOTICE_DRAFT=false`.
2. KVKK başvuru adresi kararı (Gmail → Türkiye'de barındırılan e-posta).
3. Prod SMTP sağlayıcısı seçimi.
4. INF-11 deploy pipeline (onay kapısı, geri dönüş) ve INF-13 secret yönetimi.

## 7. Uygulama sırası (onaydan sonra)

1. Sağlayıcı teklifleri ve KVKK veri işleyen sözleşmesi; kullanıcı satın alma onayı.
2. Sunucu sertleştirme (SSH, ufw, güncellemeler), Docker kurulumu.
3. `docker-compose.prod.yml` ve secret'lar; boş DB'ye `setup-roles.sql` ve `migrate deploy`.
4. DNS (TTL 300) ve TLS; `app.pazarvision.com.tr` sağlık kontrolü.
5. Yedek + WAL arşivi + zamanlayıcı; ilk geri yükleme tatbikatı.
6. Smoke testi (`smoke.mjs`), izleme ve alarm.
7. Canlıya açma: bölüm 6 engelleri kapandıktan sonra, kullanıcı onayıyla.
