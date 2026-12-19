'use client';

import {
  BarChart3,
  BadgeCheck,
  Bell,
  Boxes,
  Building2,
  Contact,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Package,
  Plus,
  Printer,
  Receipt,
  ShoppingCart,
  Sparkles,
  Tag,
  SlidersHorizontal,
  Truck,
  Upload,
  UserRound,
  Users,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandLogo } from '@/components/brand-logo';
import { useUnreadCount } from '@/hooks/notifications';
import { useProductScope } from '@/components/product-scope-provider';
import { usePlan, useSession } from '@/hooks/queries';
import { unreadLabel } from '@/lib/notifications';
import { BRANDS, menuScope } from '@/lib/product-scope';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/companies', label: 'Firmalar', icon: Building2 },
  { href: '/products', label: 'Ürünler', icon: Package },
  { href: '/orders', label: 'Siparişler', icon: ShoppingCart },
  { href: '/customers', label: 'Müşteriler', icon: Contact },
  { href: '/stock', label: 'Stok', icon: Boxes },
  { href: '/purchasing', label: 'Satın alma', icon: Truck },
  { href: '/campaigns', label: 'Kampanyalar', icon: Tag },
  { href: '/ad-spend', label: 'Reklam harcaması', icon: Megaphone },

  { href: '/automations', label: 'Otomasyonlar', icon: Zap },
  { href: '/ai-assistant', label: 'AI Mağaza Asistanı', icon: Sparkles },
  { href: '/ai-upload', label: 'AI Ürün Önerisi', icon: Sparkles },
  { href: '/reports', label: 'Raporlar', icon: BarChart3 },
  { href: '/notifications', label: 'Bildirimler', icon: Bell },
  { href: '/profile', label: 'Profil', icon: UserRound },
];

const COMPANIES_ITEM = NAV[1];
const PROFILE_ITEM = NAV[NAV.length - 1];

/** Shown only to members who manage users; the backend checks again. */
const USERS_ITEM = { href: '/users', label: 'Kullanıcılar', icon: Users };
const PLAN_ITEM = { href: '/plan', label: 'Paket', icon: BadgeCheck };
/** OPS-04: only the owner may answer; the backend checks. */
const SUPPORT_ITEM = { href: '/support-access', label: 'Destek erişimi', icon: LifeBuoy };
/** FKC-02: e-invoice screens for members with einvoice:manage; the backend checks again. */
const EINVOICE_ITEM = {
  href: '/e-invoices',
  label: 'e-Fatura',
  icon: FileText,
};

/** Bulk shortcuts under Siparişler; the backend checks every action again. */
const BULK_ITEMS = [
  { href: '/orders?bulk=label', label: 'Toplu etiket yazdır', icon: Printer, need: 'orders:read' },
  { href: '/orders?bulk=invoice', label: 'Toplu fatura kes', icon: Receipt, need: 'orders:write' },
  { href: '/e-invoices?tab=pending', label: 'Toplu e-fatura kes', icon: FileText, need: 'einvoice:manage' },
];

/** Product portal shortcuts under Ürünler; the backend checks every action again. */
const PRODUCT_ITEMS = [
  { href: '/products/new', label: 'Tekil ürün ekle', icon: Plus, need: 'products:write' },
  { href: '/products/import', label: 'Toplu ürün ekle', icon: Upload, need: 'products:write' },
  { href: '/attributes', label: 'Özellikler', icon: SlidersHorizontal, need: 'products:read' },
];

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const session = useSession();
  const user = session.data?.user;
  const perms = user?.permissions ?? [];
  const canInvoice = perms.includes('*') || perms.includes('einvoice:manage');
  const hostScope = useProductScope();
  const plan = usePlan(!!user);
  // FKC-03: host view, narrowed by the subscription; the backend checks every request.
  const faturakes = menuScope(hostScope, plan.data?.products) === 'faturakes';
  const manage = !!user?.canManageUsers;
  const unread = useUnreadCount(!!user && !faturakes);
  const badge = unreadLabel(unread.data ?? 0);
  let items;
  if (faturakes) {
    items = [
      ...(canInvoice ? [EINVOICE_ITEM] : []),
      COMPANIES_ITEM,
      ...(manage ? [USERS_ITEM, PLAN_ITEM, SUPPORT_ITEM] : []),
      PROFILE_ITEM,
    ];
  } else {
    const base = canInvoice ? [...NAV.slice(0, 4), EINVOICE_ITEM, ...NAV.slice(4)] : NAV;
    items = manage
      ? [...base.slice(0, 2), USERS_ITEM, ...base.slice(2), PLAN_ITEM, SUPPORT_ITEM]
      : base;
  }
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="px-5 py-5">
        <BrandLogo inverted />
      </div>
      <nav aria-label="Ana menü" className="flex-1 space-y-6 px-3">
        <ul className="space-y-1">
          {items.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            const bulk =
              href === '/orders'
                ? BULK_ITEMS.filter((b) => perms.includes('*') || perms.includes(b.need))
                : href === '/products'
                  ? PRODUCT_ITEMS.filter((b) => perms.includes('*') || perms.includes(b.need))
                  : [];
            return (
              <li key={href}>
                <Link
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
                    active
                      ? 'bg-sidebar-primary text-sidebar-primary-foreground'
                      : 'hover:bg-sidebar-accent hover:text-white',
                  )}
                >
                  <Icon className="size-4.5" aria-hidden />
                  {label}
                  {href === '/notifications' && badge && (
                    <span className="ml-auto rounded-full bg-white/90 px-1.5 text-xs font-semibold text-brand-navy">
                      {badge}
                      <span className="sr-only"> okunmamış</span>
                    </span>
                  )}
                </Link>
                {bulk.length > 0 && (
                  <ul className="mt-1 space-y-0.5 border-l border-sidebar-foreground/20 pl-3 ml-5">
                    {bulk.map(({ href: to, label: text, icon: SubIcon }) => (
                      <li key={to}>
                        <Link
                          href={to}
                          onClick={onNavigate}
                          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-white focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
                        >
                          <SubIcon className="size-4" aria-hidden />
                          {text}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <p className="px-5 py-4 text-xs text-sidebar-foreground/50">
        © {new Date().getFullYear()} {BRANDS[hostScope].name}
      </p>
    </div>
  );
}
