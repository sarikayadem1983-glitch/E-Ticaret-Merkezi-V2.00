/**
 * OPS-05: KVKK aydınlatma metni (privacy notice) shown at registration.
 *
 * DRAFT: written as a template and NOT yet reviewed by a lawyer. Bracketed
 * fields ([…]) must be filled and the whole text approved before going live.
 * When the text changes, change PRIVACY_NOTICE_VERSION here and in
 * backend/src/legal/privacy-notice.ts (a test checks they match).
 */
export const PRIVACY_NOTICE_VERSION = '2026-12-15-taslak-3';

/** True until a lawyer approves the text; the page shows a draft banner. */
export const PRIVACY_NOTICE_DRAFT = false;

/** Data controller (veri sorumlusu) identity, shown as separate fields. */
export const DATA_CONTROLLER = {
  title: 'AYA Eğitim Danışmanlık Hizmetleri Sanayi ve Ticaret Limited Şirketi',
  taxOffice: 'Karabük',
  taxNumber: '9041027621',
  address:
    'Zonguldak Caddesi, Hürriyet Mahallesi, Çağrı İş Merkezi, Kat: 2, No: 204/5, Merkez/Karabük',
  email: 'info@pazarvision.com.tr',
  platform: 'PazarVision',
  domain: 'pazarvision.com.tr',
} as const;

export interface NoticeSection {
  title: string;
  paragraphs: string[];
}

export const PRIVACY_NOTICE_TITLE =
  'Kişisel Verilerin Korunması Hakkında Aydınlatma Metni';

export const PRIVACY_NOTICE_SECTIONS: NoticeSection[] = [
  {
    title: '1. Veri sorumlusu',
    paragraphs: [
      `6698 sayılı Kişisel Verilerin Korunması Kanunu ("KVKK") uyarınca, ${DATA_CONTROLLER.platform} (${DATA_CONTROLLER.domain}) platformunu sunan ${DATA_CONTROLLER.title} ("Şirket"), veri sorumlusu sıfatıyla, panel kullanıcılarının kişisel verilerini bu metinde açıklanan şekilde işler. Şirket bilgileri bu metnin başında yer almaktadır.`,
      'Mağazaların pazaryerlerinden aktardığı alıcı (son müşteri) verileri bakımından veri sorumlusu ilgili mağazadır; biz bu verileri mağaza adına ve onun talimatıyla, veri işleyen sıfatıyla işleriz.',
    ],
  },
  {
    title: '2. İşlenen kişisel veriler',
    paragraphs: [
      'Kimlik ve iletişim: ad soyad, e-posta adresi. Mağaza bilgisi: mağaza adı ve kısa adı, firma unvanı, vergi bilgileri. İşlem güvenliği: şifrenin geri döndürülemez özeti, oturum ve giriş kayıtları, IP adresi, tarayıcı bilgisi, işlem (audit) kayıtları.',
    ],
  },
  {
    title: '3. İşleme amaçları ve hukuki sebepler',
    paragraphs: [
      'Hesabın açılması ve hizmetin sunulması (KVKK m.5/2-c, sözleşmenin kurulması ve ifası); bilgi güvenliği, kötüye kullanımın önlenmesi ve işlem kaydı tutulması (m.5/2-ç hukuki yükümlülük ve m.5/2-f meşru menfaat); faturalandırma ve yasal saklama yükümlülükleri (m.5/2-ç).',
    ],
  },
  {
    title: '4. Aktarım',
    paragraphs: [
      'Kişisel veriler; barındırma ve e-posta gönderim hizmeti aldığımız tedarikçilere, ödeme kuruluşlarına ve talep hâlinde yetkili kamu kurumlarına, yukarıdaki amaçlarla sınırlı olarak aktarılabilir. Kişisel verileriniz yurt dışına aktarılmaz; barındırma ve e-posta hizmetleri Türkiye’de bulunan sunucular üzerinden sağlanır.',
    ],
  },
  {
    title: '5. Toplama yöntemi',
    paragraphs: [
      'Veriler; kayıt ve panel formları, pazaryeri entegrasyonları ve sistemin otomatik kayıtları aracılığıyla elektronik ortamda toplanır.',
    ],
  },
  {
    title: '6. Saklama süresi',
    paragraphs: [
      'Veriler, işleme amacının gerektirdiği süre ve ilgili mevzuattaki saklama süreleri boyunca saklanır; süre sonunda silinir, yok edilir veya anonim hâle getirilir. Saklama ve imha işlemleri, Şirketin Kişisel Verilerin Saklanması ve İmhası Politikası uyarınca yürütülür.',
    ],
  },
  {
    title: '7. Haklarınız',
    paragraphs: [
      'KVKK m.11 uyarınca; verilerinizin işlenip işlenmediğini öğrenme, bilgi talep etme, amacına uygun kullanılıp kullanılmadığını öğrenme, aktarıldığı üçüncü kişileri bilme, eksik veya yanlış işlenmişse düzeltilmesini, şartları oluşmuşsa silinmesini veya yok edilmesini isteme, itiraz etme ve zararın giderilmesini talep etme haklarına sahipsiniz.',
      `Başvurularınızı ${DATA_CONTROLLER.email} e-posta adresine veya ${DATA_CONTROLLER.address} adresine yazılı olarak iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz sonuçlandırılır.`,
    ],
  },
];
