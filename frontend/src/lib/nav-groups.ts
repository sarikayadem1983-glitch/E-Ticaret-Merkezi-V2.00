/**
 * V2.0 menü: 5 grup, 16 portal (tasarım sistemi, bölüm 3). Veri burada, çizim sidebar'da.
 * `need` yetkisi olmayan üye öğeyi görmez; backend her istekte yine kontrol eder.
 */
export interface NavEntry {
  href: string;
  label: string;
  /** lucide ikon adı (sidebar eşler). */
  icon: string;
  /** Rozet türü. */
  badge?: 'orders' | 'questions' | 'ai' | 'new';
  need?: string;
}

export interface NavGroup {
  title: string;
  items: NavEntry[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'OPERASYON & KOMUTA',
    items: [
      { href: '/dashboard', label: 'Komuta Merkezi', icon: 'LayoutDashboard' },
      {
        href: '/orders',
        label: 'Siparişler & Kargo',
        icon: 'ShoppingCart',
        badge: 'orders',
      },
      {
        href: '/packing',
        label: 'Paketleme Asistanı',
        icon: 'PackageCheck',
        badge: 'new',
      },
    ],
  },
  {
    title: 'ÜRÜN, DEPO & AI',
    items: [
      {
        href: '/ai-upload',
        label: 'AI Ürün Yükleme',
        icon: 'Sparkles',
        badge: 'ai',
      },
      { href: '/stock', label: 'Çatı Depo & Stok', icon: 'Boxes' },
      {
        href: '/ai-assistant',
        label: 'AI Mağaza & Buybox',
        icon: 'Store',
        badge: 'ai',
      },
      { href: '/competitors', label: 'AI Rakip Satış Takibi', icon: 'Radar' },
      { href: '/campaigns', label: 'Kampanya Yönetimi', icon: 'Tag' },
    ],
  },
  {
    title: 'MÜŞTERİ & İTİBAR',
    items: [
      {
        href: '/customers',
        label: 'Soru-Cevap & Yorumlar',
        icon: 'MessageSquareText',
        badge: 'questions',
      },
    ],
  },
  {
    title: 'FİNANS & MUHASEBE',
    items: [
      {
        href: '/e-invoices',
        label: 'Ön Muhasebe & Fatura',
        icon: 'FileText',
        need: 'einvoice:manage',
      },
      { href: '/finance', label: 'Kâr-Zarar & Mutabakat', icon: 'Scale' },
      { href: '/reports', label: 'Çoklu Dönem Raporlar', icon: 'BarChart3' },
    ],
  },
  {
    title: 'SİSTEM & OTOMASYON',
    items: [
      {
        href: '/rules',
        label: 'Otomasyon Kuralları',
        icon: 'Workflow',
        badge: 'new',
      },
      { href: '/integrations', label: 'Entegrasyonlar & Portal', icon: 'Plug' },
      { href: '/system', label: 'Yedekleme & Sistem', icon: 'DatabaseBackup' },
      {
        href: '/ui-kit',
        label: 'Tasarım Sistemi (UI Kit)',
        icon: 'Palette',
        badge: 'new',
      },
    ],
  },
];

export const PORTAL_COUNT = NAV_GROUPS.reduce((n, g) => n + g.items.length, 0);

/** Menüde olmayan ama kullanılan sayfalar; "Diğer" bölümünde kalır, hiçbiri kaybolmaz. */
export const EXTRA_ITEMS: NavEntry[] = [
  { href: '/companies', label: 'Firmalar', icon: 'Building2' },
  { href: '/products', label: 'Ürünler', icon: 'Package' },
  { href: '/purchasing', label: 'Satın alma', icon: 'Truck' },
  { href: '/ad-spend', label: 'Reklam harcaması', icon: 'Megaphone' },
  { href: '/automations', label: 'Otomasyonlar (eski)', icon: 'Zap' },
  { href: '/notifications', label: 'Bildirimler', icon: 'Bell' },
  { href: '/profile', label: 'Profil', icon: 'UserRound' },
];
