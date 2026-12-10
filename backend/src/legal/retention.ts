/**
 * OPS-05: retention periods (saklama süreleri) for personal data. DRAFT: to be
 * confirmed by a lawyer together with the privacy notice. The source of truth
 * for people is docs/SECURITY.md ("KVKK saklama süreleri"); keep both in step.
 * Shown to users in their personal data export.
 */
export const RETENTION_PERIODS = [
  {
    data: 'Hesap bilgileri (ad, e-posta)',
    period: 'Hesap açık olduğu sürece; silme talebinde hemen anonimleştirilir',
  },
  {
    data: 'İşlem (audit) kayıtları',
    period:
      '10 yıl (ticari defter ve belge saklama yükümlülüğü); değiştirilemez, hesap açılış ve davet kayıtlarında ad ve e-posta bulunabilir',
  },
  {
    data: 'Oturum (refresh token) kayıtları',
    period: 'Süresi dolunca geçersiz; silme talebinde hemen iptal edilir',
  },
  {
    data: 'Alıcı (son müşteri) bilgileri',
    period:
      'Mağaza adına, mağazanın talimatıyla; mağaza silme talebinde şifreli alanlar anonimleştirilir',
  },
  {
    data: 'Sipariş ve fatura kayıtları',
    period: '10 yıl (VUK ve TTK saklama yükümlülükleri)',
  },
] as const;
