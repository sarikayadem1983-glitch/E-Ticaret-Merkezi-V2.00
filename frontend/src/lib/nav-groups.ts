/**
 * V2.0 yan menü: üstte iki sabit sayfa, altında iş türüne göre 9 bölüm.
 * Veri ve seçim kuralları burada, çizim sidebar'da. `need` yetkisi olmayan üye
 * sayfayı görmez; backend her istekte yine kontrol eder.
 */
export type NavBadge = 'orders' | 'questions';

export interface NavItem {
  href: string;
  label: string;
  need?: string;
  /** Yalnız kullanıcı yönetebilen üye (sahip/yönetici) görür. */
  manageOnly?: boolean;
  badge?: NavBadge;
}

export interface NavTopItem extends NavItem {
  /** lucide ikon adı (sidebar eşler). */
  icon: string;
}

export interface NavSection {
  key: string;
  /** Bölümün üstündeki küçük başlık; aynı alan art arda bir kez yazılır. */
  area: string;
  label: string;
  icon: string;
  items: NavItem[];
}

export const NAV_TOP: NavTopItem[] = [
  { href: '/dashboard', label: 'Komuta Merkezi', icon: 'LayoutDashboard' },
  { href: '/ai-assistant', label: 'Bugün ne yapmalıyım?', icon: 'Sparkles' },
];

export const NAV_SECTIONS: NavSection[] = [
  {
    key: 'operations',
    area: 'Günlük işler',
    label: 'Operasyon',
    icon: 'Package',
    items: [
      { href: '/orders', label: 'Siparişler & kargo', badge: 'orders' },
      { href: '/packing', label: 'Paketleme Asistanı' },
      { href: '/orders?bulk=label', label: 'Toplu etiket yazdır', need: 'orders:read' },
      { href: '/orders/new', label: 'Elle sipariş gir', need: 'orders:write' },
    ],
  },
  {
    key: 'invoices',
    area: 'Günlük işler',
    label: 'Fatura',
    icon: 'FileText',
    items: [
      { href: '/e-invoices', label: 'Fatura listesi', need: 'einvoice:manage' },
      { href: '/orders?bulk=invoice', label: 'Toplu fatura kes', need: 'orders:write' },
      { href: '/e-invoices?tab=pending', label: 'Toplu e-fatura kes', need: 'einvoice:manage' },
    ],
  },
  {
    key: 'customers',
    area: 'Günlük işler',
    label: 'Müşteri',
    icon: 'MessageSquareText',
    items: [
      { href: '/qa-reviews', label: 'Sorular & yorumlar', badge: 'questions' },
      { href: '/customers', label: 'Müşteriler' },
    ],
  },
  {
    key: 'products',
    area: 'Ürün ve satış',
    label: 'Ürün Yükleme',
    icon: 'Upload',
    items: [
      { href: '/ai-upload', label: 'AI ile ürün yükle' },
      { href: '/products/new', label: 'Tek ürün ekle', need: 'products:write' },
      { href: '/products/import', label: 'Toplu ürün ekle', need: 'products:write' },
      { href: '/products', label: 'Ürün listesi' },
      { href: '/attributes', label: 'Özellikler', need: 'products:read' },
    ],
  },
  {
    key: 'stock',
    area: 'Ürün ve satış',
    label: 'Depo & Stok',
    icon: 'Warehouse',
    items: [
      { href: '/stock', label: 'Stok durumu' },
      { href: '/reports/restock', label: 'Stok yenileme önerisi' },
      { href: '/purchasing', label: 'Satın alma' },
      { href: '/reports/stock', label: 'Stok raporu' },
    ],
  },
  {
    key: 'sales',
    area: 'Ürün ve satış',
    label: 'Satış & Rekabet',
    icon: 'TrendingUp',
    items: [
      { href: '/buybox', label: 'Buybox takibi' },
      { href: '/competitors', label: 'Rakip satış takibi' },
      { href: '/campaigns', label: 'Kampanyalar' },
      { href: '/ad-spend', label: 'Reklam harcaması' },
    ],
  },
  {
    key: 'profit',
    area: 'Para',
    label: 'Kâr & Zarar',
    icon: 'Scale',
    items: [
      { href: '/finance', label: 'Kâr-zarar özeti' },
      { href: '/reports/profit', label: 'Kâr raporu' },
      { href: '/reports/settlements', label: 'Hakediş & mutabakat' },
      { href: '/reports/analytics', label: 'Satış analizi' },
      { href: '/reports', label: 'Dönem raporları' },
    ],
  },
  {
    key: 'integrations',
    area: 'Yönetim',
    label: 'Entegrasyonlar',
    icon: 'Plug',
    items: [
      { href: '/integrations', label: 'Pazaryeri bağlantıları' },
      { href: '/companies', label: 'Firmalar' },
    ],
  },
  {
    key: 'system',
    area: 'Yönetim',
    label: 'Sistem Yönetimi',
    icon: 'Settings2',
    items: [
      { href: '/rules', label: 'Otomasyon kuralları' },
      { href: '/automations', label: 'Fiyat kuralları' },
      { href: '/users', label: 'Kullanıcılar', manageOnly: true },
      { href: '/plan', label: 'Paket & abonelik', manageOnly: true },
      { href: '/support-access', label: 'Destek erişimi', manageOnly: true },
      { href: '/system', label: 'Yedekleme & sistem' },
    ],
  },
];

export interface NavAccess {
  permissions: readonly string[];
  manage: boolean;
}

/** Üyenin görebildiği bölümler; boş kalan bölüm çıkar. */
export function visibleSections(
  sections: NavSection[],
  { permissions, manage }: NavAccess,
): NavSection[] {
  const can = (i: NavItem) =>
    (!i.need || permissions.includes('*') || permissions.includes(i.need)) &&
    (!i.manageOnly || manage);
  return sections
    .map((s) => ({ ...s, items: s.items.filter(can) }))
    .filter((s) => s.items.length > 0);
}

/** Bağlantının sayfa yolu (sorgu parametresi olmadan). */
export const navPath = (href: string) => href.split('?')[0];

const PAGE_HREFS = [...NAV_TOP, ...NAV_SECTIONS.flatMap((s) => s.items)]
  .map((i) => i.href)
  .filter((h) => !h.includes('?'));

/** Etkin menü sayfası: yola uyan en uzun adres (`/products/new`, `/products`'tan önce gelir). */
export function activeNavHref(pathname: string): string | null {
  return PAGE_HREFS.filter((h) => pathname === h || pathname.startsWith(`${h}/`)).reduce<
    string | null
  >((best, h) => (best === null || h.length > best.length ? h : best), null);
}

export function sectionKeyFor(pathname: string): string | null {
  const active = activeNavHref(pathname);
  return NAV_SECTIONS.find((s) => s.items.some((i) => i.href === active))?.key ?? null;
}

const lower = (text: string) => text.toLocaleLowerCase('tr-TR');

export const matchesNav = (label: string, query: string) =>
  lower(label).includes(lower(query.trim()));

/** Bölüm adı uyarsa bütün sayfaları, yoksa yalnız adı uyan sayfaları döner. */
export function searchNav(sections: NavSection[], query: string): NavSection[] {
  if (!query.trim()) return sections;
  return sections
    .map((s) =>
      matchesNav(s.label, query)
        ? s
        : { ...s, items: s.items.filter((i) => matchesNav(i.label, query)) },
    )
    .filter((s) => s.items.length > 0);
}
