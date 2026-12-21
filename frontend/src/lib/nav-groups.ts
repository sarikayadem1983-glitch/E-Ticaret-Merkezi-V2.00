/**
 * V2.0 menü: 5 grup, 16 portal (tasarım sistemi, bölüm 3). Veri burada, çizim sidebar'da.
 * `need` yetkisi olmayan üye öğeyi görmez; backend her istekte yine kontrol eder.
 */
/** Alt menü: ana menünün altında ağaç olarak açılır. */
export interface NavChild {
  href: string;
  label: string;
  need?: string;
  /** Yalnız kullanıcı yönetebilen üye (sahip/yönetici) görür. */
  manageOnly?: boolean;
}

export interface NavEntry {
  href: string;
  label: string;
  /** lucide ikon adı (sidebar eşler). */
  icon: string;
  /** Rozet türü. */
  badge?: 'orders' | 'questions' | 'ai' | 'new';
  need?: string;
  /** Alt menüler (ağaç). */
  children?: NavChild[];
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
        children: [
          { href: '/orders/new', label: 'Elle sipariş', need: 'orders:write' },
          {
            href: '/orders?bulk=label',
            label: 'Toplu etiket yazdır',
            need: 'orders:read',
          },
          {
            href: '/orders?bulk=invoice',
            label: 'Toplu fatura kes',
            need: 'orders:write',
          },
          {
            href: '/e-invoices?tab=pending',
            label: 'Toplu e-fatura kes',
            need: 'einvoice:manage',
          },
        ],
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
      {
        href: '/stock',
        label: 'Çatı Depo & Stok',
        icon: 'Boxes',
        children: [
          { href: '/products', label: 'Ürünler' },
          {
            href: '/products/new',
            label: 'Tekil ürün ekle',
            need: 'products:write',
          },
          {
            href: '/products/import',
            label: 'Toplu ürün ekle',
            need: 'products:write',
          },
          { href: '/attributes', label: 'Özellikler', need: 'products:read' },
          { href: '/purchasing', label: 'Satın alma' },
        ],
      },
      {
        href: '/buybox',
        label: 'AI Mağaza & Buybox',
        icon: 'Store',
        badge: 'ai',
        children: [{ href: '/ai-assistant', label: 'AI Asistan' }],
      },
      { href: '/competitors', label: 'AI Rakip Satış Takibi', icon: 'Radar' },
      { href: '/campaigns', label: 'Kampanya Yönetimi', icon: 'Tag' },
    ],
  },
  {
    title: 'MÜŞTERİ & İTİBAR',
    items: [
      {
        href: '/qa-reviews',
        label: 'Soru-Cevap & Yorumlar',
        icon: 'MessageSquareText',
        badge: 'questions',
        children: [{ href: '/customers', label: 'Müşteriler' }],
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
      {
        href: '/finance',
        label: 'Kâr-Zarar & Mutabakat',
        icon: 'Scale',
        children: [{ href: '/ad-spend', label: 'Reklam harcaması' }],
      },
      {
        href: '/reports',
        label: 'Çoklu Dönem Raporlar',
        icon: 'BarChart3',
        children: [
          { href: '/reports/analytics', label: 'Satış analizi' },
          { href: '/reports/profit', label: 'Kâr raporu' },
          { href: '/reports/stock', label: 'Stok raporu' },
          { href: '/reports/restock', label: 'Yeniden sipariş' },
          { href: '/reports/settlements', label: 'Hakediş' },
        ],
      },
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
        children: [{ href: '/automations', label: 'Otomasyonlar (eski)' }],
      },
      {
        href: '/integrations',
        label: 'Entegrasyonlar & Portal',
        icon: 'Plug',
        children: [
          { href: '/companies', label: 'Firmalar' },
          { href: '/users', label: 'Kullanıcılar', manageOnly: true },
          { href: '/plan', label: 'Paket', manageOnly: true },
          {
            href: '/support-access',
            label: 'Destek erişimi',
            manageOnly: true,
          },
        ],
      },
      {
        href: '/system',
        label: 'Yedekleme & Sistem',
        icon: 'DatabaseBackup',
        children: [
          { href: '/notifications', label: 'Bildirimler' },
          { href: '/profile', label: 'Profil' },
        ],
      },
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
