# Deploy (INF-11)

Üretim ve staging'in derleme, yedekleme, deploy ve geri dönüş süreci. Altyapı planı: `docs/PROD_KURULUM_PLANI.md`.
Secret'lar: `docs/SECURITY.md` (INF-13). Yedek/geri yükleme ilkeleri: `docs/BACKUP.md`.

## 1. Bileşenler

| Dosya | Görev |
|---|---|
| `deploy/backend.Dockerfile` | `runtime` (API + kuyruk işçileri, `node dist/main`) ve `migrate` (`prisma migrate deploy`, `tm_migrator`) imajları |
| `deploy/frontend.Dockerfile` | Next.js + BFF (`server.mjs`); yalnızca prod bağımlılıkları ve build çıktısı |
| `deploy/docker-compose.prod.yml` | postgres, redis (şifreli, `noeviction`), minio, migrate (`tools` profili), backend, frontend, caddy. Yalnızca Caddy port açar. Ağlar: `edge` (caddy, frontend, backend), `data` (internal: backend, postgres, redis, minio, caddy), `session` (internal: frontend, redis) ve `storage` (backend, caddy; sabit alt ağ). Uygulama container'larında `cap_drop: ALL`, `no-new-privileges` |
| `deploy/Caddyfile` | Ana alan adı = kurumsal site (`deploy/site/`), `app.` = panel, `files.` = nesne depolama: internete yalnızca bucket içi GET/HEAD (imza MinIO'da doğrulanır; `nosniff`, `CSP sandbox`), yazma/listeleme/yönetim yalnızca `storage` alt ağından (yalnız backend; gateway hariç), diğer her şey 403. Backend dışa açık değil |
| `deploy/deploy.sh` | `init` / `deploy <sha>` / `rollback` |
| `deploy/backup.sh` | Doğrulanmış yedek (aşağıda §4) |
| `deploy/deploy-host.sh` | Prod sunucu giriş noktası (root, `/etc/pazarvision/deploy.env`, log `/var/log/pazarvision/`) |
| `deploy/host/pv-deploy`, `deploy/host/pv-deploy-root` | SSH zorunlu komutu (yalnız `deploy|rollback <sha>`) ve root tarafı (commit `origin/main` üzerinde mi, root'a ait klondan checkout) |
| `deploy/smoke.mjs` | Tam smoke (hesap oluşturur) — **yalnızca staging** |
| `deploy/smoke-isolated.sh` | Yerel yalıtılmış smoke: e2e Postgres (`tm-e2e-pg`) içinde geçici `smoke_iso_*` DB, migration, 4100 portunda backend, `smoke.mjs` (`SMOKE_FRESH=1`), sonra DB silinir. Migration öncesi `DATABASE_URL` ve `MIGRATION_DATABASE_URL` hedefi doğrulanır; dev `.env` portu veya DB adıyla çakışırsa çıkış 2. Kanal hesabı oluşturulamazsa bağlı testler `skip` |
| `deploy/staging/` | Yerel staging kurulumu (`setup.sh`) ve compose eki (TLS'li Mailpit, yerel CA) |
| `.github/workflows/images.yml` | PR'da imajları derler (push yok); `main`'de GHCR'a `:<commit sha>` (amd64, prod) ve `:<commit sha>-arm64` (yalnız ARM test sunucusu) ile gönderir. İki etikette de `STORAGE_ENDPOINT` prod adresidir; başka alan adlı test sunucusunda frontend imajı yeniden derlenir |
| `.github/workflows/deploy.yml` | Elle başlatılan, `production` ortam onaylı deploy/rollback (SSH ile `deploy-host.sh`) |

Sunucudaki dosyalar (repo dışında, commit edilmez): `/etc/pazarvision/secrets.env` (root 600,
`node deploy/generate-secrets.mjs`), `/etc/pazarvision/app.env` (`deploy/app.env.example`),
`/etc/pazarvision/deploy.env` (`deploy/deploy.env.example`).

### Platform yöneticisi paneli (OPS-04)

Varsayılan kapalıdır. Açmak için sunucuda **root** olarak, sırayla:

1. `/etc/pazarvision/secrets.env` dosyasına `PLATFORM_JWT_SECRET=` satırı ekleyin (`openssl rand -base64 48`).
2. İsteğe bağlı: `app.env` içinde `PLATFORM_IP_ALLOWLIST`.
3. `/opt/pazarvision` içinde backend'i yeniden oluşturun (`restart` env dosyasını yeniden okumaz):

   ```bash
   set -a; . /etc/pazarvision/deploy.env; set +a
   export APP_TAG=$(cat /var/lib/pazarvision/current)
   docker compose -f deploy/docker-compose.prod.yml up -d --no-build --no-deps backend
   ```

4. Yöneticiyi oluşturun (parola sorulur, doğrulama bağlantısı bir kez yazdırılır):
   `docker compose -f deploy/docker-compose.prod.yml exec backend node dist/platform/create-admin.cli.js create <e-posta>`

### Eski `secrets.env` (ve yerel staging)

`TOTP_ENCRYPTION_KEY` satırı olmayan dosyayla deploy durur. Bir kez ekleyin:
`echo "TOTP_ENCRYPTION_KEY=$(openssl rand -base64 48)" >> /etc/pazarvision/secrets.env`.
Var olan bir değeri **asla değiştirmeyin**: kayıtlı doğrulayıcılar ve kurtarma kodları geçersiz olur.
`CHANNEL_KEKS` ile birlikte bunun da çevrimdışı kopyasını saklayın.

## 2. Deploy akışı (`deploy.sh deploy <sha>`)

1. İmajları çek (`IMAGE_PREFIX`), postgres/redis/minio'yu başlat.
2. Önceki sürüm varsa **doğrulanmış yedek** (`backup.sh`); başarısızsa deploy durur.
3. Uygulanmış migration sayısını kaydet, **backend'i durdur** (eski kod yeni şemada çalışmasın; kuyruk işçileri de durur).
4. `migrate` imajıyla `prisma migrate deploy`.
5. Tüm servisleri yeni etiketle başlat; sağlık kontrolleri: container healthcheck, `/api/v1/health` = ok,
   `APP_URL/login` (Caddy + TLS üzerinden), **giriş zinciri** (Caddy → BFF → backend; hatalı girişte 401 beklenir —
   426 BFF'in prod modunda olmadığını/HTTPS iletmediğini gösterir), staging'de tam smoke.
6. Başarılı → `STATE_DIR/current` = yeni, `previous` = eski, `migrations-<sha>` = önce/sonra sayısı.

Başarısızlıkta:

| Durum | Davranış | Çıkış kodu |
|---|---|---|
| Migration uygulanmadı (imaj/başlangıç/sağlık/smoke hatası, ya da migration hiç adım atmadan düştü) | Önceki sürüm otomatik başlatılır ve kontrol edilir | 1 |
| Migration uygulandı, sonra kontrol düştü | **Otomatik geri dönüş yok.** backend + frontend durdurulur, `current` = yeni sürüm olarak işaretlenir | 3 |
| İlk deploy (önceki yok) | Elle müdahale | 1 |

## 3. Rollback (`deploy.sh rollback`)

`current` → `previous` imajına döner. `current` sürümü migration uyguladıysa **reddeder** (çıkış 2).
Bilerek devam: `ALLOW_SCHEMA_AHEAD=1` — yalnızca migration'ın **eklemeli** olduğu (yeni nullable sütun,
yeni tablo/indeks; eski kodun okumadığı) doğrulandıysa.

## 4. Yedek ve geri yükleme provası

`backup.sh <klasör> [saklanacak=14]`:
1. `pg_dump -Fc` (postgres container'ında), `.part` → yeniden adlandırma.
2. **Doğrulama:** aynı container'da geçici veritabanına `pg_restore`; tablo bazında satır sayısı, **dump'ın içindeki**
   satır sayısıyla karşılaştırılır (aynı anlık görüntü; canlı yazmalar doğrulamayı bozmaz). Eşit değilse hata.
3. MinIO verisi `objects.tar`, `SHA256SUMS`.
4. Yarım kalan yedek klasörü silinir. Saklama yalnızca kendi `backup-*` klasörlerini temizler; saklama sayısı ≥ 1.

**Zamanlanmış yedek:** `deploy/host/pazarvision-backup.timer` her gece 03:00'te `deploy/host/pv-backup` betiğini çalıştırır:
`backup.sh` + (ayarlıysa) `backup-1`'e `age` ile şifreli kopya. Kurulum §7 adım 5. Sonuç:
`journalctl -u pazarvision-backup`; başarısızlık `systemctl --failed` içinde görünür ve
`pazarvision-backup-alert.service` `ALERT_EMAIL` adresine e-posta yollar (`app.env`; SMTP ayarları uygulamanınki).
Posta gitmezse 10 dakika arayla iki kez daha denenir; yine gitmezse uyarı birimi `failed` kalır.

**Uyarının görmediği durumlar:** sunucu kapalı, zamanlayıcı hiç çalışmadı, Docker başlamıyor veya disk tamamen dolu
(uyarı container'ı açılamaz). Bunlar için dışarıdan `/health` ve disk denetimi gerekir. Bu özellikten eski bir sürüme
geri dönülürse (§3) uyarı postası gitmez.

**Kapsam dışı (OPS-03 kurulumunda):** WAL arşivi + `pg_basebackup` ile PITR. WAL arşivi, taban yedek ve temizleme olmadan diski doldurduğu için şimdilik **kapalı**; RPO = son
doğrulanmış `backup.sh` yedeği (her deploy öncesi ve zamanlayıcı ile).

**Bu yedeklerden geri yükleme** (`restore-rehearsal.sh` yalnız dev yedek biçimini okur, bunlarda kullanılmaz):

1. Kopyayı aç: `age -d -i anahtar.txt backup-….tar.age | tar -xf -`, klasörde `sha256sum -c SHA256SUMS`.
2. `secrets.env` dosyasını çevrimdışı kopyadan yerine koy. Hiçbir yedekte yoktur; `CHANNEL_KEKS` ve
   `TOTP_ENCRYPTION_KEY` olmadan pazaryeri kimlik bilgileri ve 2FA okunamaz.
3. Sunucuda **root** olarak, `/opt/pazarvision` içinde: `set -a; . /etc/pazarvision/deploy.env; set +a; export APP_TAG=<sha>`.
   Boş kümede `deploy/deploy-host.sh init`; backend kapalıyken
   `docker compose -f deploy/docker-compose.prod.yml exec -T postgres pg_restore -U postgres -d ticaret_merkezi --clean --if-exists < db.dump`.
4. MinIO durdurulmuşken (arşivin kökü `/data`'dır; birim adı `pazarvision_minio-data`):
   `docker run --rm -i -v pazarvision_minio-data:/data alpine tar -C /data -xf - < objects.tar`.
5. `deploy/deploy-host.sh deploy <sha>`, sonra giriş ve bir görselle kontrol.

Bu adımlar sunucuda henüz denenmedi; ilk kurulumda bir kez tatbikat yapılır.

## 5. Migration sonrası rollback güvenliği

Kurallar (her migration PR'ında kontrol edilir):

- **Genişlet → daralt (expand/contract).** Sütun/tablo silme, yeniden adlandırma, NOT NULL ekleme gibi geriye
  uyumsuz değişiklikler iki deploy'a bölünür: önce yeni yapı + kodun iki biçimi de okuması, sonraki
  sürümde eskinin kaldırılması (örnek: USR-18 iki aşama).
- Her migration klasöründe `down.sql` ve `verify.sql`; `backup-and-rehearse.sh` ile izole prova (CRITICAL).
- Migration uygulanmış bir deploy'da otomatik geri dönüş yapılmaz (§2). Seçenekler:
  1. Migration eklemeliyse: `ALLOW_SCHEMA_AHEAD=1 deploy.sh rollback`.
  2. Değilse: `down.sql` (provası yapılmış) + o migration'ın `_prisma_migrations` satırı elle silinir →
     `ALLOW_SCHEMA_AHEAD=1 deploy.sh rollback` (kayıt dosyası migration'ı hâlâ gösterdiği için bayrak gerekir),
     veya deploy öncesi yedekten geri yükleme (yedek sonrası yazılan veri kaybolur; uygulama deploy sırasında
     durdurulduğu için bu aralık kısadır).
- Uygulama durdurulmadan migration yapılmaz: `deploy.sh` backend'i durdurur; kuyruktaki işler Redis'te kalır ve
  yeni sürümde işlenir.

## 6. Staging (yerel geliştirme makinesi; OPS-03 §11)

```bash
bash deploy/staging/setup.sh ~/pazarvision-staging      # bir kez: CA, sertifika, secrets.env, app.env, staging.env
set -a; . ~/pazarvision-staging/staging.env; set +a
docker build -f deploy/backend.Dockerfile --target runtime -t pazarvision-backend:<etiket> .
docker build -f deploy/backend.Dockerfile --target migrate -t pazarvision-migrate:<etiket> .
docker build -f deploy/frontend.Dockerfile --build-arg STORAGE_ENDPOINT=https://files.pazarvision.localhost -t pazarvision-frontend:<etiket> .
bash deploy/deploy.sh init         # ilk sefer: roller
bash deploy/deploy.sh deploy <etiket>
```

- Alan adları: `pazarvision.localhost`, `app.`, `files.` (127.0.0.1:443). Tarayıcı için `certs/ca.crt` güvenilir
  köklere eklenebilir; curl için `--cacert` (Windows'ta ayrıca `--ssl-no-revoke`, `CURL_OPTS`).
- Staging `NODE_ENV=production` ile çalışır (INF-13 kuralları geçerli); e-posta TLS'li Mailpit'e gider
  (UI: `http://127.0.0.1:18025`), `SYNC_LIVE_CALLS=false`.
- Tam smoke her koşuda yeni hesap açar (`SMOKE_FRESH=1`, koşu başına TEST-NET-2 istemci IP'si).
- Dev ortamı (`tm-postgres`, port 4000) ayrıdır; staging ona dokunmaz.

## 7. Prod ilk kurulum (sunucu alındıktan ve DNS onayından sonra; şimdi yapılmaz)

1. Docker + compose; `git clone` → `/opt/pazarvision` **root'a ait** (deploy kullanıcısı yazamaz).
   `install -o root -g root -m 755 deploy/host/pv-deploy deploy/host/pv-deploy-root /usr/local/sbin/`;
   `/etc/sudoers.d/pazarvision`: `deploy ALL=(root) NOPASSWD: /usr/local/sbin/pv-deploy-root`;
   `~deploy/.ssh/authorized_keys`: `command="/usr/local/sbin/pv-deploy",restrict <CI açık anahtarı>`.
2. `/etc/pazarvision/{secrets,app,deploy}.env`; `secrets.env` üretici ile, root 600.
3. GitHub: `production` ortamı (gerekli onaylayıcı, **deployment branches: yalnızca `main`**),
   `DEPLOY_HOST/USER/SSH_KEY/KNOWN_HOSTS` ortam secret'ları;
   GHCR okuma için sunucuda `docker login ghcr.io` (salt okuma token).
4. `deploy-host.sh init`, ardından Actions → Deploy (sha).
   `storage` ağı sabit `172.31.0.0/24` kullanır; sunucuda çakışan bir Docker ağı varsa `deploy.env` içinde
   `STORAGE_SUBNET` / `STORAGE_GATEWAY` ile değiştirilir (Caddy kuralı aynı değişkenleri okur).
5. Yedek zamanlayıcısı (root):
   - `apt install age`. Anahtar çifti **kendi bilgisayarınızda** üretilir (`age-keygen`); açık anahtar `deploy.env`
     içine `BACKUP_AGE_RECIPIENT` olarak yazılır, özel anahtar sunuculara konmaz, çevrimdışı saklanır
     (kaybı = kopyalar açılamaz).
   - App sunucusunda root anahtarı (zamanlayıcı parola soramaz): `ssh-keygen -t ed25519 -N '' -f /root/.ssh/id_ed25519`.
   - `backup-1`: ayrı bir kullanıcı (`pvbackup`) ve onun yazabildiği klasör;
     `install -o root -g root -m 755 pv-receive /usr/local/sbin/`; kullanıcının `authorized_keys` satırı:
     `command="/usr/local/sbin/pv-receive /srv/pazarvision-backups",restrict <root açık anahtarı>`.
     Bu anahtar yalnız yeni kopya ekleyebilir; okuyamaz, silemez, ezemez.
   - `known_hosts` bir kez elle doğrulanır. `deploy.env`: `BACKUP_REMOTE=pvbackup@host`.
   - Saklama `backup-1` üzerinde (35 gün, KVKK politikası), günlük cron:
     `find /srv/pazarvision-backups -name 'backup-*.tar.age*' -mtime +35 -delete`.
   - `cp deploy/host/pazarvision-backup{.service,.timer,-alert.service} /etc/systemd/system/ && systemctl daemon-reload &&
     systemctl enable --now pazarvision-backup.timer`; ilk koşu elle: `systemctl start pazarvision-backup`.
     Uyarı için `app.env` içinde `ALERT_EMAIL` tek bir adres olmalı. Postayı bir kez dene:
     `systemctl start pazarvision-backup-alert` (gerçek e-posta gider). `OnFailure=` zincirini de dene: `deploy.env`
     içine geçici `BACKUP_SCRIPT=/yok` ekle, `systemctl start pazarvision-backup` çalıştır, sonra satırı sil.
     Günlükteki `/yok: No such file or directory` satırı bu denemede beklenir. Uyarı birimi saatte en çok 3 kez
     başlar; `start-limit-hit` alırsan `systemctl reset-failed pazarvision-backup-alert`.
   - Geri yükleme: §4.

## 8. Açık riskler (INF-11 bağımsız inceleme, kabul edilenler)

| Risk | Ciddiyet | Plan |
|---|---|---|
| MinIO root anahtarı = uygulama anahtarı (en az yetkili servis hesabı yok) | Düşük (yazma yalnız `storage` ağından) | Prod kurulumunda `mc admin user add` + bucket politikası |
| Taban imajlar ve Actions digest ile sabitlenmemiş | Düşük | Prod öncesi digest sabitleme + Dependabot |
| Secret'lar servis bazında ayrılmamış (postgres/redis/minio tüm `secrets.env`'i alır) | Düşük | Servis başına env dosyası |
| PITR yok (en çok 24 saatlik veri kaybı) | Orta | OPS-03 kurulumu: WAL + taban yedek |
| Deploy giriş kontrolü sabit adresle başarısız giriş kaydı üretir | Düşük | Kabul (`deploy-check@invalid.example`) |
