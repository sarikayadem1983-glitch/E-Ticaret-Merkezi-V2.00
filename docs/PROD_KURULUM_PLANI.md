# Prod kurulum planı (OPS-03) — TASLAK, onay bekliyor

Durum: 2026-12-06 taslak; barındırma A (Türkiye VPS) kullanıcı onaylı, sağlayıcı seçimi bekliyor. Sunucu satın alınmadı, alan adı yönlendirilmedi, prod kurulumu yapılmadı.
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
- **Redis yedekliliği (INF-14, isteğe bağlı katman):** `docker compose -f deploy/docker-compose.prod.yml -f deploy/docker-compose.redis-ha.yml up -d` — replika + 3 Sentinel; uygulama `REDIS_SENTINELS` ile birincili izler. Yerel kesinti testi `deploy/redis-ha-chaos.sh`: 7,4 sn kesinti (2026-12-16). Tek sunucuda yalnız Redis süreci/konteyneri arızasını karşılar, sunucu kaybını değil.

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

## 8. Sağlayıcı karşılaştırması (A onaylandı 2026-12-06)

### 8.1 Güncel karşılaştırma (2026-12-24; sağlayıcıların kendi sayfaları)

**Düzeltme:** §8.2'deki kısa liste geçersiz. Natro "VDS Pro" paketleri Hollanda'da, Turhost VDS paketleri Amsterdam'da
barındırılıyor; ikisi de A kararına (veri Türkiye'de) uymaz. Natro'nun Türkiye lokasyonlu ürünü XCloud'dur.

16 GB RAM'li, Türkiye'de barındırılabilen paketler (fiyatlar sayfa beyanı, teklifle doğrulanacak):

| Sağlayıcı | Paket | Aylık | Konum | SLA | Not |
|---|---|---|---|---|---|
| Ownhost (`ownhost.net/istanbul-vps`) | VPS PLUS 8: 8 çekirdek / 16 GB / 200 GB SSD | 34,99 USD (~1.801 TL); KDV belirtilmemiş | İstanbul, Tier III (Kuzey Veri Merkezi) | Liste fiyatında kesinti tazminatı yok; %99,9–99,99 ayrı imzalı ek | Yedek ve DDoS sayfada belirtilmemiş |
| sunucu.com.tr (`/bulut-sunucu`) | Bulut Sunucu #3: 8 vCPU / 16 GB / 240 GB NVMe | 2.239 TL + KDV | Türkiye ve Fransa (siparişte Türkiye seçilmeli) | Sayfada belirtilmemiş | Günlük imaj yedeği ve Anti-DDoS isteğe bağlı |
| Natro XCloud (`/sunucu-kiralama/vps-tr-sunucu`) | XCloud 6: 6 vCPU / 16 GB / 400 GB SSD | 2.574,84 TL (indirimli); KDV ve yenileme fiyatı belirtilmemiş | Türkiye (şehir belirtilmemiş) | Belirtilmemiş | Yedek ücretli ek |

**Öneri (kullanıcı kararı bekliyor):** `app-1` Ownhost VPS PLUS 8, `backup-1` sunucu.com.tr (farklı sağlayıcı).
Satın almadan önce yazılı KVKK veri işleyen sözleşmesi ve "veri ve yedekler yurt dışına çıkmaz" teyidi şarttır;
verilmezse sıradaki aday sunucu.com.tr. Turkcell Bulut'un liste fiyatı yok; bu turda yeniden bakılmadı.

### 8.2 İlk araştırma (2026-12-06; kısa listesi geçersiz, bkz. §8.1)

Kaynak: sağlayıcı sayfaları ve 2026 tarihli karşılaştırma siteleri (2026-12-06'da arandı). Fiyatlar kampanyalı/kur
bazlı ve birbiriyle tutarsız olabilir; **hepsi teklifle doğrulanacak**. Hedef paket: 4 vCPU, 8 GB RAM, ≥160 GB NVMe.

| Sağlayıcı | Hedefe en yakın paket (bulunan) | Aylık fiyat (doğrulanmadı) | Veri merkezi | SLA | Destek | Not |
|---|---|---|---|---|---|---|
| Natro | VDS Pro 4 vCPU / 8 GB / 300 GB NVMe (DDR5) | ~1.525–2.290 TL (~37–45 USD), kampanyalı | **Hollanda** (2026-12-24 düzeltmesi) | Bulunamadı | 7/24 (teyit) | En iyi fiyat/donanım; kampanya sonrası fiyat sorulmalı |
| Turhost | VDS TR 4: 4 vCPU / 8 GB / 200 GB SSD | ~72,79 USD | **Amsterdam** (2026-12-24 düzeltmesi) | %99,99 (üçüncü taraf iddiası) | 7/24 (teyit) | Pahalı; SSD/NVMe teyit |
| Radore | Cloud Server (üst paket) | 8,5–72 USD aralığı (tarihsiz sayfa) | İstanbul (kendi veri merkezi) | %99,99 (üçüncü taraf) | 7/24 NOC | Köklü veri merkezi işletmecisi; güncel fiyat yok |
| Ownhost | İstanbul VPS (VMware) | Bulunamadı | Kuzey Veri Merkezi, İstanbul, Tier III | %99,95 hedef; %99,9–99,99 SLA ücretli ek | 7/24 telefon, bilet, e-posta (İstanbul) | Yazılı SLA belgesi var (`ownhost.net/sla`) |
| sunucu.com.tr | Bulut Sunucu #2: 4 vCPU / 8 GB / 120 GB NVMe | ~1.831 TL KDV dahil | İstanbul | Bulunamadı | Bulunamadı | Disk hedefin altında |
| Turkcell Bulut | Yeni nesil sanal sunucu (1–16 vCPU, 1–32 GB) | Liste fiyatı bulunamadı | Türkiye (Turkcell veri merkezleri) | Kurumsal SLA (teklif) | Kurumsal | Kurumsal güvence; teklif gerekli |

**Ön değerlendirme:** Fiyat/donanımda Natro, yazılı SLA ve Tier III belgesinde Ownhost, kurumsal güvencede Turkcell Bulut
öne çıkıyor. Kısa liste: **Natro, Ownhost, Turkcell Bulut** (yedek sunucu `backup-1` farklı sağlayıcıdan seçilebilir:
ör. app Natro, yedek Ownhost — tek sağlayıcı arızasına karşı).

Her sağlayıcıya sorulacaklar (yazılı): veri merkezi adresi ve Tier belgesi; SLA metni ve tazminat; KVKK veri işleyen
sözleşmesi ve alt işleyenler; yurt dışına yedek/kopya gönderimi var mı; snapshot ve fiyatı; DDoS koruması; IPv4 + ters
DNS; kampanya sonrası yenileme fiyatı (TL mi USD mi, KDV); çıkışta veri imha belgesi.

## 9. Alan adı yapısı

| Ad | Hizmet | Barındırma |
|---|---|---|
| `pazarvision.com.tr`, `www` | Kurumsal tanıtım sitesi (statik: ürün, fiyatlar, iletişim, aydınlatma metni, çerez politikası) | `app-1` üzerinde Caddy ile statik dosya (ek maliyet yok); `www` → apex 301 |
| `app.pazarvision.com.tr` | Uygulama paneli (Next.js + BFF) | `app-1`, Caddy ters vekil → frontend |
| (yok) | Backend API | Yalnız iç ağ (`BACKEND_URL`) |

- Tanıtım sitesi ayrı depo/klasör (`site/`), uygulamadan bağımsız deploy; form toplamaz (kişisel veri yok) ya da
  iletişim formu eklenirse aydınlatma ve saklama kuralı ayrıca yazılır.
- Çerezler `app.` alanına bağlı (`Domain` verilmez); tanıtım sitesi oturum çerezini görmez.
- Tanıtım sitesinden panele "Giriş yap" bağlantısı `https://app.pazarvision.com.tr/login`.
- Aydınlatma metni hem `pazarvision.com.tr/aydinlatma-metni` hem panelde (`/aydinlatma-metni`) aynı sürümle yayınlanır.

## 10. KVKK: dış hizmet sağlayıcılarının veri aktarım durumu

Kod taraması (2026-12-06): backend/frontend çalışma zamanında yalnız Trendyol API'sine (`apigw.trendyol.com`) çağrı
yapıyor; `next/font/google` yazı tipini **derleme anında** indirip kendisi sunar (kullanıcı tarayıcısı Google'a gitmez);
analitik, hata izleme, yapay zekâ veya ödeme SDK'sı yok.

| Sağlayıcı | İşlenen veri | Konum | Yurt dışı aktarım | Durum / gerekli işlem |
|---|---|---|---|---|
| VPS (seçilecek; Natro/Ownhost/Turkcell) | Tüm uygulama verisi | Türkiye | Hayır (sözleşmede teyit) | Veri işleyen sözleşmesi |
| Yedek sunucu/depolama | Şifreli yedekler | Türkiye | Hayır | Veri işleyen sözleşmesi |
| Trendyol API | Ürün, sipariş, müşteri (alıcı) bilgisi | Türkiye | Hayır | Mevcut; satıcı–Trendyol ilişkisi |
| iyzico (SUB-02, planlı) | Ödeme | Türkiye | Hayır (teyit) | Entegrasyon başlamadı |
| SMTP (seçilmedi) | Ad, e-posta, davet/şifre bağlantıları | Seçime bağlı | Seçime bağlı | **Türkiye'de sağlayıcı seçilirse aktarım yok** |
| `info@pazarvision.com.tr` (başvuru adresi; 2026-12-15 karar) | Başvuru yazışmaları | Türkiye (kutu Türkiye'de barındırılırsa) | Hayır (kutu kurulunca teyit) | Aydınlatma metni "yurt dışı aktarım yok" der; posta kutusu Türkiye dışında barındırılırsa metin yanlış olur |
| DNS / alan adı (`.com.tr` kayıt firması) | Alan adı kayıtları (kişisel veri yok) | Türkiye | Hayır | Cloudflare gibi yurt dışı vekil **kullanılmaz** (trafik ve IP'ler yurt dışından geçer) |
| Let's Encrypt | Yalnız alan adları | ABD | Kişisel veri yok | İşlem gerekmez |
| GitHub (kod, CI) | Kod ve sentetik test verisi | ABD | Gerçek kişisel veri yok | Prod verisi, dump ve `.env` CI'ya/repoya konmaz |
| Docker Hub / npm (imaj ve paket indirme) | Kişisel veri yok | ABD | Hayır | İşlem gerekmez |
| AWS KMS | — | — | — | A seçeneğinde kullanılmıyor |

Sonuç: A seçeneğiyle tek açık aktarım Gmail başvuru adresi; SMTP Türkiye'den seçilirse uygulama yurt dışına kişisel veri
aktarmaz. Aydınlatma metnindeki "yurt dışı aktarım" alanı bu iki karardan sonra doldurulur.

## 11. INF-11 / INF-13 hazırlık (başladı 2026-12-06)

### INF-11 deploy pipeline (CRITICAL)
Bugün: CI (lint, typecheck, unit, e2e, Playwright) var; Dockerfile ve prod compose yok; dev deploy elle (`tm-backups/*.cmd`).
Tasarım:
1. `backend/Dockerfile`, `frontend/Dockerfile` (çok aşamalı, root olmayan kullanıcı, `next build` standalone).
2. `docker/docker-compose.prod.yml` (bölüm 5) ve `docker/Caddyfile` (apex statik site + `app.` vekil).
3. GitHub Actions `deploy.yml`: `main` CI yeşilse imajları SHA ile üretir ve kayıt deposuna gönderir (kayıt deposu
   Türkiye'de değilse imajda kişisel veri olmadığı için sorun yok).
4. Deploy adımı (elle tetiklenir, **environment onay kapısı**): yedek (`backup.sh`) → eski backend durdur →
   `prisma migrate deploy` (tm_migrator) → yeni imajlar → `/health` → `smoke.mjs`; başarısızsa önceki SHA'ya dön.
5. Staging: kullanıcı kararı 2026-12-06 — şimdilik yerel dev ortamı (bu makine, Docker); ayrı staging sunucusu sonra.
6. Geri dönüş tatbikatı kabul ölçütü: bir sürüm geri alınır, smoke yeşil.

### INF-13 secret yönetimi ve yapılandırma doğrulaması (CRITICAL)
Bugünkü doğrulama envanteri (kod taraması):

| Değişken | Açılışta doğrulama |
|---|---|
| `JWT_ACCESS_SECRET` | Var (≥32 karakter) |
| `SESSION_SECRET` | Var (frontend `env.ts`) |
| `CHANNEL_KEKS` | Var (biçim) ; `CHANNEL_KEK_ACTIVE` ayrıca kontrol edilmeli |
| `SMTP_*`, `ENFORCE_HTTPS`, `CORS_ORIGINS`, `APP_ORIGIN` | Var |
| `DATABASE_URL`, `REDIS_URL`, `STORAGE_SECRET_KEY`, `TRUST_PROXY` | Eksik/kısmi |

Plan:
1. Tek `config/env.schema.ts` (backend) ve `server/env.ts` (frontend) ile tüm değişkenler açılışta doğrulanır;
   `NODE_ENV=production`'da eksik, örnek değer (`change-me` vb.) veya kısa secret ile uygulama **açılmaz**.
2. Prod secret'ları `/etc/pazarvision/*.env` (`root:root 600`) ve Docker `env_file`; repo ve imajda secret yok.
   Secret manager (ör. HashiCorp Vault / Infisical, kendi sunucumuzda) ikinci aşama.
3. `CHANNEL_KEKS` rotasyon prosedürü ve çevrimdışı yedeği (`docs/SECURITY.md`).
4. Testler: her zorunlu değişken için "eksikse açılmaz" birim testi.

Uygulama ayrı CRITICAL PR'larda yapılır (bağımsız inceleme); bu bölüm hazırlıktır, kod değişikliği içermez.

## 12. Teklif talebi metni (ilk olarak Natro için yazıldı)

> **2026-12-24:** İlk muhatap Ownhost'tur (§8.1). Natro'ya sorulursa Türkiye lokasyonlu XCloud istenmeli; VDS Pro Hollanda'dadır.

> **Konu:** Türkiye lokasyonlu VDS/VPS teklif talebi — 4 vCPU / 16 GB RAM / ≥200 GB NVMe
>
> Merhaba,
>
> PazarVision (AYA Eğitim Danışmanlık Hizmetleri San. ve Tic. Ltd. Şti., VKN 9041027621) olarak çok kiracılı bir e-ticaret yönetim yazılımını Türkiye'de
> barındırmak için aşağıdaki sunucuya yönelik yazılı teklif rica ederiz.
>
> **Sunucu (`app-1`):** 4 vCPU (ayrılmış/dedike tercih), 16 GB RAM, en az 200 GB NVMe SSD, 1 adet IPv4 + ters DNS
> (PTR), en az 100 Mbit (tercihen 1 Gbit) port, Ubuntu 24.04 LTS, root erişimi, aylık sınırsız ya da en az 5 TB trafik.
> **İsteğe bağlı (`backup-1`):** 1 vCPU, 2 GB RAM, 200 GB disk, **farklı veri merkezinde** (varsa).
>
> Lütfen teklifte belirtiniz:
> 1. Aylık ve yıllık fiyat; TL mi USD mi, KDV dahil mi; kampanya bitiminden sonraki yenileme fiyatı.
> 2. Veri merkezinin adresi/il'i, sahibi ve Tier sertifikası.
> 3. Yazılı SLA metni: erişilebilirlik oranı, ölçüm yöntemi, kesinti tazminatı.
> 4. Destek: kanallar (telefon, bilet), 7/24 mü, yanıt süreleri.
> 5. Snapshot/yedek hizmeti, saklama süresi ve ücreti; yedeklerin **yurt dışına kopyalanıp kopyalanmadığı**.
> 6. DDoS koruması kapsamı.
> 7. KVKK: veri işleyen sözleşmesi örneği, alt işleyenler ve konumları, veri ihlali bildirim süresi.
> 8. Hizmet sonunda verinin imhası ve imha belgesi.
> 9. Kurulum süresi ve sözleşme süresi/iptal koşulları.
> 10. Kurumsal e-posta (2–3 posta kutusu, `pazarvision.com.tr`): fiyat, sunucuların Türkiye'de olup olmadığı,
>     DKIM/SPF/DMARC desteği, veri işleyen sözleşmesi.
>
> Teşekkürler, [ad soyad, telefon] — yanıt adresi: kvkk@pazarvision.com.tr hazır olana dek mevcut kurumsal adres.

Gönderim ve satın alma kullanıcı onayıyla yapılır.

## 13. Türkiye lokasyonlu SMTP sağlayıcıları (araştırma 2026-12-06; fiyatlar sağlayıcı beyanı)

| Sağlayıcı | Hizmet | Türkiye'de altyapı | Fiyat (beyan) | Not |
|---|---|---|---|---|
| SenderTR | İşlemsel e-posta, SMTP relay (`smtp.sendertr.com:587` STARTTLS) + REST API | Evet (beyan) | 10.000 e-posta 999 TL; TL fatura | **Öneri**: işlemsel e-posta ve Türkiye altyapısı açıkça beyan |
| Netlen MailGuard | Giden SMTP relay | Evet: sunucular ve gönderim IP'leri Türkiye'de (beyan) | ~1 USD/ay'dan | Düşük hacim için uygun; teslim edilebilirlik verisi yok |
| sunucu.com.tr | SMTP + API gönderimi | İstanbul | 10.000/ay 732 TL (KDV dahil, 2026-12-02 listesi) | Sunucu sağlayıcısıyla aynı ise tek sözleşme |
| Uzman Posta | İşlemsel e-posta servisi + kurumsal posta | Kurumsal posta Türkiye'de; işlemsel servisin konumu belirtilmemiş | Teklif | `kvkk@` posta kutusu için de aday |

Beklenen hacim: davet, şifre sıfırlama, doğrulama — başlangıçta < 5.000 e-posta/ay. Seçim ölçütleri: Türkiye'de
gönderim + yazılı KVKK sözleşmesi, SPF/DKIM desteği, STARTTLS/TLS (prod `SMTP_SECURE` ya da `SMTP_REQUIRE_TLS` zorunlu),
bounce/şikâyet bildirimi, TL fatura. Uygulama değişikliği gerekmez: `MAIL_TRANSPORT=smtp`, `SMTP_*` değişkenleri.

### 13.1 SenderTR fiyat ve hizmet koşulları (doğrulama 2026-12-06; kaynak: sendertr.com/fiyatlandirma, /islemsel-e-posta, /uyelik-sozlesmesi sürüm 2.6, 2 Aralık 2026)

- **Fiyat (KDV hariç, kredi paketi; abonelik yok):** 5.000 kredi 549 TL, 10.000 kredi 999 TL, 25.000 kredi 2.199 TL,
  50.000 kredi 3.699 TL, 100.000 kredi 6.999 TL, 250.000 kredi 15.999 TL, 500.000 kredi 27.999 TL. 1 kredi = 1 e-posta.
  KDV dahil 10.000 kredi: 1.198,80 TL.
- **Kredi süresi:** satın alımdan itibaren 12 ay; süresi dolan kredi silinir, iade edilmez. Kredi biterse API/SMTP
  402 ile reddeder (aşım ücreti yok) → kredi bakiyesi izlenmeli (e-posta hatırlatması 30 ve 7 gün önce gelir).
- **Limitler (hesap seviyesi):** Başlangıç (5–25 bin paketleri) günlük 1.000 / aylık 30.000 işlemsel; yeni alan adı
  ilk 30 gün günde 200 işlemsel. Ücretsiz deneme: alan adı doğrulanınca 1.000 kredi, 90 gün, kart istenmez
  (günlük 100 işlemsel).
- **Teknik:** `smtp.sendertr.com:587` STARTTLS (465 kapalı) → `SMTP_PORT=587`, `SMTP_SECURE=false`,
  `SMTP_REQUIRE_TLS=true`. Gönderen yalnız doğrulanmış alan adından (SPF/DKIM DNS kaydı gerekir).
- **KVKK:** sunucular ve yedekler Türkiye'de (sözleşme 11.2); SenderTR veri işleyen, Veri İşleme Sözleşmesi
  sözleşmenin parçası. İsteğe bağlı yapay zekâ özellikleri (ABD'ye aktarım) varsayılan kapalı → **kapalı tutulacak**.
  DPA ve alt işleyen listesi (/veri-isleme-sozlesmesi, /alt-isleyenler) imzadan önce okunmalı.
- **İade/fesih:** 14 gün içinde hiç kullanılmamış paket tam iade; kısmen kullanılan iade edilmez. Haklı nedenle
  fesihte kullanılmamış kredi iade edilmez. İşlemsel gönderimde son 24 saatte kalıcı bounce %5 veya şikâyet %0,3
  aşılırsa gönderim kimliği askıya alınır → geçersiz adreslere davet gönderimi engellenmeli.
- **SLA/destek:** aylık %99,8 hedef (tek çare hizmet kredisi); destek hafta içi 09–18, kritik ilk yanıt 1 saat.
  Yargı yeri İzmir.
- **Öneri:** ücretsiz deneme ile başla (staging dışı test alan adı değil, `pazarvision.com.tr` doğrulaması DNS
  gerektirir → DNS değişikliği onayından sonra); canlıda 10.000 kredi (999 TL + KDV) ~2 aylık başlangıç hacmine yeter.

## 14. KVKK iletişim adresi: kvkk@pazarvision.com.tr (plan)

1. Posta kutusu Türkiye'de barındırılan kurumsal e-postada açılır (ör. Uzman Posta, AkıllıPosta ya da Natro/Turhost
   kurumsal posta); `MX`, `SPF`, `DKIM`, `DMARC` kayıtları DNS planına eklenir (DNS değişikliği onayla).
2. Aydınlatma metnindeki başvuru adresi 2026-12-15'te `info@pazarvision.com.tr` yapıldı (kullanıcı kararı); posta kutusunun
   Türkiye'de barındırıldığı kutu kurulunca teyit edilir. Eski Gmail yazışmaları arşivlenir.
3. Gmail adresi başvuru kanalı olmaktan çıkınca yurt dışı aktarım (bölüm 10) kapanır; aydınlatma metnindeki "yurt dışı
   aktarım" alanı "yapılmamaktadır" olarak doldurulabilir (hukuki onayla).
4. Uygulamanın gönderen adresi ayrı: `MAIL_FROM=bildirim@pazarvision.com.tr` (SMTP sağlayıcısı, bölüm 13).

## 15. Kurumsal e-posta ve SenderTR kurulum planı (2026-12-07; uygulama kullanıcı onayıyla)

İki ayrı hizmet, iki ayrı alt alan: **posta kutuları** (insan yazışması: `kvkk@`, `destek@`) apex `pazarvision.com.tr`
üzerinde kurumsal posta sağlayıcısında; **uygulama e-postası** (davet, şifre sıfırlama) SenderTR üzerinden
`bildirim@pazarvision.com.tr` göndereniyle. Böylece SenderTR'deki bir askıya alma (bounce/şikâyet eşiği) posta
kutularını etkilemez.

### 15.1 Kararlar (kullanıcı)

| # | Karar | Öneri |
|---|---|---|
| K1 | Kurumsal posta sağlayıcısı (Türkiye'de barındırma, yazılı VİS) | Natro kurumsal posta (sunucu Natro ise tek sözleşme) ya da Uzman Posta; teklifte konum ve VİS sorulur |
| K2 | Posta kutuları | `kvkk@` (zorunlu, KVKK başvuru), `destek@`; `bildirim@` posta kutusu değil, yalnızca gönderen (yanıtlar `destek@`'e: `Reply-To`) |
| K3 | SenderTR paketi | Ücretsiz deneme (1.000 kredi, 90 gün) → canlıda 10.000 kredi (999 TL + KDV) |
| K4 | DMARC politikası | Başlangıç `p=none` (rapor), 2 hafta temiz rapordan sonra `p=quarantine` |

### 15.2 Sıra (DNS değişikliği ve satın alma her adımda onayla)

1. **Kurumsal posta açılır** (K1). Sağlayıcı paneline alan adı eklenir; `kvkk@`, `destek@` oluşturulur; parolalar
   parola yöneticisinde (repo'ya, sohbete yazılmaz).
2. **DNS kayıtları** (aşağıdaki tablo) tek değişiklik penceresinde girilir; TTL önceden 300 sn'ye düşürülür.
3. **SenderTR hesabı** açılır; alan adı `pazarvision.com.tr` eklenir; panelin verdiği DKIM ve doğrulama kayıtları
   girilir; yapay zekâ özellikleri kapalı kalır; DPA ve alt işleyen listesi okunup arşivlenir.
4. **Doğrulama:** `dig TXT/MX/CNAME` ile kayıtlar; Mailpit yerine SenderTR ile staging'den tek test e-postası
   (kendi adrese); başlıklarda `spf=pass`, `dkim=pass`, `dmarc=pass`.
5. **Uygulama yapılandırması** (secret'lar `secrets.env`'de, INF-13 doğrulaması zayıf parolayı reddeder):
   `MAIL_TRANSPORT=smtp`, `SMTP_HOST=smtp.sendertr.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`,
   `SMTP_REQUIRE_TLS=true`, `SMTP_USER`/`SMTP_PASSWORD` (SenderTR SMTP kimliği), `MAIL_FROM=bildirim@pazarvision.com.tr`.
6. **Aydınlatma metni**: `kvkk@` posta alıp gönderebildikten sonra `DATA_CONTROLLER` başvuru adresi değişir (yeni
   sürüm kimliği; §14 adım 2–3, hukuki onay).
7. **İzleme:** SenderTR kredi bakiyesi aylık kontrol; bounce oranı > %2 ise davet gönderimi incelenir (eşik %5'te
   askıya alma).

### 15.3 DNS kayıtları (değerler sağlayıcı panelinden alınır; şimdi girilmez)

| Ad | Tür | Değer | Amaç |
|---|---|---|---|
| `pazarvision.com.tr` | MX | Kurumsal posta sağlayıcısının MX'leri | Posta kutuları |
| `pazarvision.com.tr` | TXT | `v=spf1 include:<posta-sağlayıcı> include:<sendertr-spf> -all` | SPF (tek SPF kaydı; iki sağlayıcı birlikte) |
| `<seçici>._domainkey` | TXT/CNAME | Posta sağlayıcısının DKIM anahtarı | DKIM (posta kutuları) |
| `<sendertr-seçici>._domainkey` | TXT/CNAME | SenderTR DKIM | DKIM (uygulama) |
| `_dmarc` | TXT | `v=DMARC1; p=none; rua=mailto:kvkk@pazarvision.com.tr; adkim=r; aspf=r` | DMARC (K4) |
| (SenderTR doğrulama) | TXT | Panelin verdiği değer | Alan adı doğrulama |
| `app-1` IPv4 | PTR | `app.pazarvision.com.tr` | Sunucu sağlayıcısında (Natro teklif madde: ters DNS) |

SPF 10 DNS sorgu sınırı aşılmamalı (`include` sayısı kontrol edilir).

### 15.4 Bu planın dışında

Sunucu satın alma, DNS değişikliği, posta/SenderTR satın alma ve prod deploy yapılmadı; her biri kullanıcı onayı bekler.
