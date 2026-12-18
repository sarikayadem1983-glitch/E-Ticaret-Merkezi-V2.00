# Kişisel Veri Saklama ve İmha Politikası (TASLAK)

> **Durum:** Taslak (2026-12-06). Hukuki inceleme tamamlanmadan yürürlüğe girmez. Kullanıcı hukuki onayı 2026-12-18'de verdi; `PRIVACY_NOTICE_DRAFT=false` (taslak bandı kalktı). Politika metni ayrıca taslak durumundadır.
> Dayanak: 6698 sayılı KVKK m.7, Kişisel Verilerin Silinmesi, Yok Edilmesi veya Anonim Hale Getirilmesi Hakkında Yönetmelik (Yönetmelik), KVKK m.9 (yurt dışı aktarım).

## 1. Veri sorumlusu

| Alan | Bilgi |
|---|---|
| Unvan | AYA Eğitim Danışmanlık Hizmetleri Sanayi ve Ticaret Limited Şirketi |
| Vergi dairesi / numarası | Karabük / 9041027621 |
| Adres | Zonguldak Caddesi, Hürriyet Mahallesi, Çağrı İş Merkezi, Kat: 2, No: 204/5, Merkez/Karabük |
| E-posta | info@pazarvision.com.tr |
| Platform | PazarVision (pazarvision.com.tr) |

Pazaryerlerinden aktarılan alıcı (son müşteri) verilerinde veri sorumlusu ilgili mağazadır; Şirket veri işleyen sıfatıyla, mağazanın talimatıyla işler.

## 2. Kayıt ortamları

| Ortam | Konum | İçerik |
|---|---|---|
| PostgreSQL veritabanı | Şirket sunucusu (bugün: dev ortamı yerel makine; prod barındırma kararı OPS-03 ile verilecek) | Hesap, üyelik, sipariş, şifreli alıcı verisi, audit |
| Redis | Aynı sunucu | Oturum (BFF), kuyruk işleri, hız sınırı sayaçları (kısa ömürlü) |
| Nesne depolama (S3 uyumlu, MinIO) | Aynı sunucu | Ürün görselleri, içe aktarma dosyaları |
| Yedekler | `tm-backups` (dev) / prod için OPS-03 | Veritabanı ve nesne arşivleri |
| E-posta | SMTP sağlayıcısı (dev: yerel Mailpit; prod: belirlenmedi) | Doğrulama, davet, şifre sıfırlama e-postaları |
| Uygulama logları | Sunucu | İstek kimliği, hata kodları; kişisel veri maskelenir (OPS-01) |

## 3. Saklama süreleri

| Veri kategorisi | Süre | Süre sonunda | Dayanak |
|---|---|---|---|
| Panel kullanıcısı hesap bilgileri (ad, e-posta, şifre özeti) | Hesap açık olduğu sürece | Silme talebinde veya hesap kapanışında hemen anonimleştirme (`POST /auth/me/erase`) | m.5/2-c sözleşmenin ifası |
| Aydınlatma metni kabul kaydı (sürüm, zaman) | Hesap kapanışından itibaren 10 yıl | Silme | İspat yükü, TBK zamanaşımı |
| İşlem (audit) kayıtları | 10 yıl | Silme (imha işi henüz yok, R-33) | Bilgi güvenliği, m.12 |
| Oturum kayıtları (refresh token) | Süresi dolana kadar; iptal edilenler en fazla 1 yıl | Silme | Bilgi güvenliği |
| BFF oturumu (Redis) | En fazla 12 saat (2 saat hareketsizlik) | Otomatik silinir (TTL) | Bilgi güvenliği |
| Hız sınırı sayaçları (IP, e-posta özeti) | Pencere süresi (en fazla 1 saat) | Otomatik silinir (TTL) | Meşru menfaat |
| E-posta doğrulama / şifre sıfırlama / davet token'ları | Geçerlilik süresi; kullanıldıktan sonra en fazla 1 yıl | Silme | Bilgi güvenliği |
| Alıcı (son müşteri) bilgileri | Mağaza ile sözleşme süresince; mağaza talebinde | Anonimleştirme (`POST /customers/:id/anonymize`) | Veri işleyen sözleşmesi |
| Sipariş ve fatura kayıtları | 10 yıl | Silme veya anonimleştirme | VUK m.253, TTK m.82 |
| Ürün görselleri ve içe aktarma dosyaları | Mağaza hesabı süresince; içe aktarma dosyaları işlem sonrası en fazla 30 gün | Silme | Sözleşmenin ifası |
| Yedekler | En fazla 35 gün (rotasyon) | Üzerine yazma / silme | Bilgi güvenliği |
| Uygulama logları | En fazla 90 gün | Silme | Bilgi güvenliği |

## 4. İmha yöntemleri

- **Anonimleştirme:** Kişiyi belirleyen alanların geri döndürülemez biçimde değiştirilmesi (ör. ad `Silinmiş kullanıcı`, e-posta `silinmis-<id>@erased.invalid`); ilişkili kayıtların bütünlüğü korunur.
- **Silme:** Veritabanı satırlarının silinmesi; nesne depolamada dosyanın silinmesi.
- **Yok etme:** Yedek ortamlarında rotasyonla üzerine yazma; fiziksel ortamlar için imha tutanağı.

## 5. Periyodik imha

Yönetmelik m.11 uyarınca periyodik imha süresi **6 ayı geçemez**. Yapılacaklar (iş olarak açılacak):

1. Süresi dolan refresh token, kullanılmış token ve 10 yılı aşan audit satırlarını silen zamanlanmış iş (R-33 ile birlikte; audit silme için değiştirilemezlik tetikleyicisinde kontrollü istisna gerekir).
2. 30 günü aşan içe aktarma dosyalarını silen iş.
3. Her imha işlemi için tutanak: tarih, kategori, adet, yöntem; tutanak 3 yıl saklanır.

## 6. Yurt dışına aktarım (inceleme sonucu, 2026-12-06)

| Hizmet | Bugünkü durum | Yurt dışı aktarım |
|---|---|---|
| Veritabanı, Redis, nesne depolama | Kendi sunucumuzda (dev: yerel) | Yok |
| E-posta gönderimi (SMTP) | Dev: yerel Mailpit; prod sağlayıcısı belirlenmedi | **Prod sağlayıcısına bağlı** |
| Trendyol API | Türkiye | Yok |
| Ödeme (SUB-02) | Mock; iyzico planlanıyor (Türkiye) | Yok (iyzico seçilirse) |
| Yapay zekâ sağlayıcısı | Entegre değil (AIU/AIE başlanmadı) | Bugün yok; eklenirse olası |
| Hata izleme (Sentry vb.) | Kullanılmıyor (OPS-01 kararı) | Yok |
| Başvuru e-postası `info@pazarvision.com.tr` (kurumsal) | Türkiye'de barındırılan kurumsal posta (kutu kurulunca teyit) | Hayır (teyit bekliyor) |
| GitHub / GitHub Actions | Kaynak kod ve CI (yalnızca test verisi) | Gerçek kişisel veri yok |

Sonuç: Uygulama bugün yurt dışına kişisel veri aktarmıyor. Başvuru kanalı olarak Gmail kullanılması, başvuru sahibinin yazışmalarını yurt dışına taşır. Seçenekler: başvuru için alan adına bağlı Türkiye'de barındırılan bir e-posta veya KEP adresi kullanmak ya da aydınlatma metninde KVKK m.9 kapsamında açıklama yapmak. Prod SMTP ve ileride yapay zekâ sağlayıcısı seçilirken aynı değerlendirme yapılmalıdır.

## 7. Güncelleme

Politika yılda en az bir kez ve yeni bir veri kategorisi veya sağlayıcı eklendiğinde gözden geçirilir. Değişiklikler sürüm ve tarih ile kaydedilir.
