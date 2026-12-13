# OPS-04: Platform yöneticisi paneli — tasarım

Durum: **onaylandı** (kullanıcı, 2026-12-13; portal bazlı satış bölümü dahil). Mod: CRITICAL.

## Amaç

Platformu işleten kişi, mağaza rollerinden bağımsız bir panelden tüm mağazaları görür, sorunlu mağazayı askıya alır ve destek için mağaza onayıyla, süreli ve yalnız okuma erişimi alır. Mağazalar arası erişim ilk kez açıldığı için en sıkı seçenek esas alınır.

## Hedefler

- Mağaza listesi ve özeti; askıya alma ve geri açma.
- Mağaza sahibinin onayladığı, süresi dolunca kapanan, yalnız okuma destek erişimi.
- Her adım kayıtlı; mağazaya ilişkin erişim mağazanın kendi denetim kaydında görünür.
- Normal kullanıcı hiçbir yoldan panele erişemez.

## Hedef olmayanlar

Mağaza adına yazma; kullanıcı kılığına girme (impersonation); mağaza silme; plan limitlerini düzenleme; arayüzden yönetici oluşturma; dosya indirme veya dışa aktarma.

## Yaklaşımlar

| | Ne | Artı | Eksi |
|---|---|---|---|
| A | `User` üzerinde yönetici bayrağı, aynı giriş | Az kod | Ele geçirilen normal oturum platform erişimi verir; aynı JWT sırrı |
| **B (seçilen)** | Ayrı kimlik, ayrı giriş, ayrı sır; aynı uygulama | Mağaza ve platform oturumları birbirine geçemez | Daha çok kod |
| C | Ayrı servis, ayrı DB rolü, ağ kısıtı | En güçlü ayrım | Yeni deploy ve altyapı; bugün orantısız |

"En hassas şekil" isteğine göre B seçildi (benim kararım; C'ye sonradan geçiş mümkün).

## Kimlik ve oturum

- Yeni tablo `platform_admins`: e-posta, parola özeti, şifreli TOTP sırrı, `is_active`, `auth_version`, hatalı deneme ve kilit alanları. `users` ile ilişkisi yoktur.
- Yönetici yalnız sunucuda CLI betiğiyle oluşturulur, kapatılır ve TOTP'si sıfırlanır. API veya ekran yoktur.
- Giriş: parola **ve** TOTP zorunlu; TOTP'siz yönetici giriş yapamaz. Kullanılan TOTP kodu tekrar kabul edilmez. 5 hatalı denemede 15 dakika kilit; IP başına hız sınırı; hata mesajı hep aynıdır.
- Erişim belirteci ayrı sır (`PLATFORM_JWT_SECRET`) ve ayrı `aud` ile imzalanır, ömrü 15 dakikadır, yenileme belirteci yoktur.
- Her istek yöneticinin `is_active` ve `auth_version` değerini yeniden okur.
- `PLATFORM_JWT_SECRET` tanımlı değilse `/platform/*` uçları 404 döner (varsayılan kapalı).
- İsteğe bağlı `PLATFORM_IP_ALLOWLIST`; prod'da kullanılması önerilir.
- Platform belirteci mağaza uçlarında, mağaza belirteci platform uçlarında 401 alır (iki yön de test edilir).

## Arayüz

`/platform` altında ayrı alan, ayrı BFF yolu ve ayrı `HttpOnly`, `SameSite=Strict` çerez. Mağaza menüsünde bağlantı yoktur.

## Mağaza listesi ve askıya alma

- Liste: ad, slug, plan, oluşturma tarihi, durum, kullanıcı ve firma sayısı, sahip e-postası.
- Askıya alma ve geri açma: gerekçe (zorunlu) ve **yeni bir TOTP kodu** ister.
- Etki mevcut mekanizmadır: `tenants.is_active = false`. Guard her istekte okuduğu için açık oturumlar hemen kesilir; giriş, yenileme, davet ve kuyruk işleri de reddedilir. Senkron dahil arka plan işleri durur.
- Sahibe e-posta gider (benim kararım). Veri silinmez.

## Destek erişimi

1. Yönetici gerekçe ve süre (varsayılan 1 saat, en çok 4 saat) ile talep açar. Talep 24 saatte onaylanmazsa düşer.
2. **Yalnız mağaza sahibi** onaylar veya reddeder; onayda parolasını, 2FA açıksa kodunu yeniden girer. Sahibe e-posta gider.
3. Süre onay anında başlar. Sahip istediği an iptal eder. Bitiş her istekte veritabanından kontrol edilir; zamanlayıcıya bağlı değildir.
4. Onay yalnız talebi açan yönetici ve o mağaza için geçerlidir.
5. Askıdaki mağazanın sahibi giriş yapamadığı için askıdaki mağazaya destek erişimi verilemez.

Veri erişimi:

- Mağaza JWT'si **üretilmez**. Yalnız `/platform/support/:grantId/...` altındaki sabit GET uçları vardır.
- Okumalar `TenantContext.run(tenantId)` ile, normal tenant filtresinden geçer; veri okumasında `runAsSystem` kullanılmaz.
- Okumalar `READ ONLY` transaction içinde yapılır: kod hatası olsa da veritabanı yazmayı reddeder.
- Görünümler: genel özet, firmalar, kullanıcılar (rol ve durum; e-posta maskeli), ürün ve stok, siparişler (müşteri bilgisi ve adres **yok**), senkron işleri ve hata kodları, kanal hesabı durumu, denetim kaydı (işlem, modül, zaman; `before`/`after` yok).
- **Asla dönmez:** pazaryeri ve e-fatura kimlik bilgileri, müşteri kişisel verisi, parola ve 2FA alanları, belirteçler, dosyalar. Yanıtlar alan alan seçilir (izin listesi).
- Her okuma, yanıt dönmeden **önce** mağazanın `audit_logs` tablosuna yazılır. Kayıt yazılamazsa veri dönmez.

## Kayıt

- `platform_audit_logs`: giriş (başarılı ve başarısız), liste ve özet görüntüleme, askıya alma, talep, erişim. Yalnız ekleme: uygulama DB rolünden `UPDATE` ve `DELETE` yetkisi migration ile alınır.
- Mağazayı ilgilendiren her olay (askı, talep, onay, iptal, okuma) mağazanın denetim kaydına da yazılır; sahip görür.
- Parola, TOTP kodu ve belirteç hiçbir kayda veya loga girmez.

## Yeni veri

`platform_admins`, `platform_audit_logs`, `support_access_grants` (tenant, yönetici, gerekçe, süre, durum, onaylayan, `approved_at`, `expires_at`, `revoked_at`). Mevcut tablolar değişmez.

## Portal bazlı satış ve açma/kapatma

- **Katalog (kodda):** her portal ayrı satılır: `efatura`, `panel` (ürün, stok, sipariş), `trendyol`, `hepsiburada` ve diğer kanallar. Kanal portalları `panel` gerektirir; `efatura` tek başına alınabilir. Giriş, kullanıcı ve firma ekranları en az bir açık portalı olan mağazada açıktır.
- **Kayıt:** `tenant_modules` (tenant, modül, durum: `pending_payment` / `active` / `disabled` / `ended`, kaynak: satın alma / yönetici, dönem sonu, değiştiren, gerekçe). Mevcut `pazarvision_enabled` ve `faturakes_plan` erişimi aynen taşınır.
- **Satın alma:** müşteri portalları tek tek veya "tümünü seç" ile işaretler, yalnız seçtiklerinin toplamını öder. Her portalın kendi dönemi vardır.
- **Açılma:** ödeme doğrulanınca otomatik (kullanıcı kararı). Yönetici sonradan kapatabilir; havale veya hediye için ödemesiz açabilir.
- **Kapatma:** her istekte sunucuda kontrol edilir, erişim hemen kesilir, o portalın arka plan işleri durur, veri silinmez, otomatik iade yoktur. Yöneticinin kapattığı portal yeni ödemeyle kendiliğinden açılmaz.
- **Ödeme:** önce test ödemesi (mock sağlayıcı). Gerçek tahsilat ayrı karardır. Fiyatlar kullanıcıdan gelecek; o zamana kadar testte yer tutucu.

## Aşamalar (her biri ayrı PR; CRITICAL olanlarda bağımsız güvenlik incelemesi)

1. Yönetici kimliği, CLI, giriş, TOTP, platform denetim kaydı.
2. Portal altyapısı: katalog, `tenant_modules`, sunucu kontrolü, mevcut erişimin taşınması.
3. Yönetici ekranı: mağaza listesi, askıya alma, portal aç/kapat (tek ve toplu).
4. Satın alma ekranı ve portal bazlı test ödemesi.
5. Destek erişimi: talep, sahip onayı, okuma görünümleri.

## Zorunlu testler

- Mağaza sahibi dahil her mağaza rolü, her `/platform/*` ucunda reddedilir (uçlar listeden taranır).
- TOTP'siz, yanlış veya tekrar kullanılan kodla giriş ve askıya alma reddedilir.
- Onaysız, süresi dolmuş, iptal edilmiş, başka yöneticiye veya başka mağazaya ait erişimle veri dönmez.
- Destek yanıtlarında yasaklı alanların hiçbiri yoktur.
- Destek okuma transaction'ında yazma denemesi veritabanı hatası verir.
- Askıya alınan mağazanın açık oturumu sonraki istekte kesilir.

## Kalan riskler

- Sunucuya veya veritabanına erişimi olan kişi bu önlemlerin dışındadır.
- Tenant ayrımı veritabanında (RLS) değil uygulama katmanındadır; bu iş bunu değiştirmez.
- Yönetici TOTP'sini kaybederse kurtarma yalnız sunucudaki CLI iledir.
