'use client';

import {
  BadgeCheck,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  ChevronsLeft,
  ChevronsRight,
  DatabaseBackup,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquareText,
  Package,
  PackageCheck,
  Palette,
  Plug,
  Plus,
  Printer,
  Radar,
  Receipt,
  Scale,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  Truck,
  Upload,
  UserRound,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useProductScope } from '@/components/product-scope-provider';
import { usePlan, useSession } from '@/hooks/queries';
import { useUnreadCount } from '@/hooks/notifications';
import { EXTRA_ITEMS, NAV_GROUPS, type NavEntry } from '@/lib/nav-groups';
import { unreadLabel } from '@/lib/notifications';
import { BRANDS, menuScope } from '@/lib/product-scope';
import { cn } from '@/lib/utils';
import { useUi } from '@/stores/ui';

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard,
  ShoppingCart,
  PackageCheck,
  Sparkles,
  Boxes,
  Store,
  Radar,
  Tag,
  MessageSquareText,
  FileText,
  Scale,
  BarChart3,
  Workflow,
  Plug,
  DatabaseBackup,
  Palette,
  Building2,
  Package,
  Truck,
  Megaphone,
  Zap,
  Bell,
  UserRound,
};

/** Only the owner/manager sees these; the backend checks again. */
const USERS_ITEM: NavEntry = {
  href: '/users',
  label: 'Kullanıcılar',
  icon: 'Users',
};
const PLAN_ITEM: NavEntry = {
  href: '/plan',
  label: 'Paket',
  icon: 'BadgeCheck',
};
const SUPPORT_ITEM: NavEntry = {
  href: '/support-access',
  label: 'Destek erişimi',
  icon: 'LifeBuoy',
};
const MORE_ICONS: Record<string, LucideIcon> = { Users, BadgeCheck, LifeBuoy };

/** Bulk shortcuts under Siparişler; the backend checks every action again. */
const BULK_ITEMS = [
  {
    href: '/orders?bulk=label',
    label: 'Toplu etiket yazdır',
    icon: Printer,
    need: 'orders:read',
  },
  {
    href: '/orders?bulk=invoice',
    label: 'Toplu fatura kes',
    icon: Receipt,
    need: 'orders:write',
  },
  {
    href: '/e-invoices?tab=pending',
    label: 'Toplu e-fatura kes',
    icon: FileText,
    need: 'einvoice:manage',
  },
];

/** Product portal shortcuts under Ürünler; the backend checks every action again. */
const PRODUCT_ITEMS = [
  {
    href: '/products/new',
    label: 'Tekil ürün ekle',
    icon: Plus,
    need: 'products:write',
  },
  {
    href: '/products/import',
    label: 'Toplu ürün ekle',
    icon: Upload,
    need: 'products:write',
  },
  {
    href: '/attributes',
    label: 'Özellikler',
    icon: SlidersHorizontal,
    need: 'products:read',
  },
];

function Badge({
  kind,
  unread,
}: {
  kind: NavEntry['badge'];
  unread: string | null;
}) {
  if (kind === 'ai')
    return (
      <span className="ml-auto rounded bg-[var(--ai-indigo-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ai-indigo-text)]">
        AI
      </span>
    );
  if (kind === 'new')
    return (
      <span className="ml-auto rounded bg-[var(--finance-green-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--finance-green-text)]">
        Yeni
      </span>
    );
  if (kind === 'orders' && unread)
    return (
      <span className="ml-auto rounded-full bg-[var(--accent-orange)] px-1.5 text-[11px] font-semibold text-white tabular-nums">
        {unread}
        <span className="sr-only"> okunmamış</span>
      </span>
    );
  return null;
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const session = useSession();
  const user = session.data?.user;
  const perms = user?.permissions ?? [];
  const can = (need?: string) =>
    !need || perms.includes('*') || perms.includes(need);
  const hostScope = useProductScope();
  const plan = usePlan(!!user);
  const faturakes = menuScope(hostScope, plan.data?.products) === 'faturakes';
  const manage = !!user?.canManageUsers;
  const unread = useUnreadCount(!!user && !faturakes);
  const unreadText = unreadLabel(unread.data ?? 0);
  const { sidebarCollapsed, toggleSidebar } = useUi();
  // The mobile drawer is always full width.
  const collapsed = sidebarCollapsed && !onNavigate;

  const groups = faturakes
    ? [
        {
          title: 'FATURAKES',
          items: [
            ...(can('einvoice:manage')
              ? [
                  {
                    href: '/e-invoices',
                    label: 'Ön Muhasebe & Fatura',
                    icon: 'FileText',
                  },
                ]
              : []),
            { href: '/companies', label: 'Firmalar', icon: 'Building2' },
            ...(manage ? [USERS_ITEM, PLAN_ITEM, SUPPORT_ITEM] : []),
            { href: '/profile', label: 'Profil', icon: 'UserRound' },
          ] as NavEntry[],
        },
      ]
    : [
        ...NAV_GROUPS.map((g) => ({
          ...g,
          items: g.items.filter((i) => can(i.need)),
        })),
        {
          title: 'DİĞER',
          items: [
            ...EXTRA_ITEMS.slice(0, 1),
            ...(manage ? [USERS_ITEM] : []),
            ...EXTRA_ITEMS.slice(1),
            ...(manage ? [PLAN_ITEM, SUPPORT_ITEM] : []),
          ],
        },
      ].filter((g) => g.items.length > 0);

  const iconOf = (name: string) => ICONS[name] ?? MORE_ICONS[name] ?? Package;

  return (
    <div className="flex h-full flex-col border-r border-[var(--border-default)] bg-white text-[var(--text-body)]">
      <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-[var(--border-default)] px-4">
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-[#fb923c] to-[#ea580c] text-sm font-bold text-white"
        >
          {BRANDS[hostScope].mark}
        </span>
        {!collapsed && (
          <span className="min-w-0 flex-1 leading-tight">
            <span className="font-display block truncate text-[14px] font-bold text-[var(--text-primary)]">
              E-Ticaret Merkezi
            </span>
            <span className="rounded bg-[var(--accent-orange-soft)] px-1.5 py-px text-[10px] font-bold text-[var(--accent-orange-hover)]">
              V2.0 ERP
            </span>
          </span>
        )}
        {!onNavigate && (
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            className="ml-auto grid size-7 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
          >
            {collapsed ? (
              <ChevronsRight className="size-4" />
            ) : (
              <ChevronsLeft className="size-4" />
            )}
          </button>
        )}
      </div>
      <nav
        aria-label="Ana menü"
        className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3"
      >
        {groups.map((group) => (
          <div key={group.title}>
            {!collapsed && (
              <p className="px-3 pb-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--text-muted)]">
                {group.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = iconOf(item.icon);
                const active =
                  pathname === item.href ||
                  pathname.startsWith(`${item.href}/`);
                const sub =
                  item.href === '/orders'
                    ? BULK_ITEMS.filter((b) => can(b.need))
                    : item.href === '/products'
                      ? PRODUCT_ITEMS.filter((b) => can(b.need))
                      : [];
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={cn(
                        'relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none',
                        collapsed && 'justify-center px-0',
                        active
                          ? 'bg-[var(--accent-orange-soft)] font-semibold text-[var(--accent-orange-hover)]'
                          : 'font-medium hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]',
                      )}
                    >
                      {active && (
                        <span
                          aria-hidden
                          className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[var(--accent-orange-hover)]"
                        />
                      )}
                      <Icon className="size-[18px] shrink-0" aria-hidden />
                      {!collapsed && (
                        <>
                          {item.label}
                          <Badge kind={item.badge} unread={unreadText} />
                        </>
                      )}
                    </Link>
                    {!collapsed && sub.length > 0 && (
                      <ul className="mt-0.5 ml-5 space-y-0.5 border-l border-[var(--border-default)] pl-3">
                        {sub.map(({ href: to, label: text, icon: SubIcon }) => (
                          <li key={to}>
                            <Link
                              href={to}
                              onClick={onNavigate}
                              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
                            >
                              <SubIcon className="size-3.5" aria-hidden />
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
          </div>
        ))}
      </nav>
      <div className="shrink-0 border-t border-[var(--border-default)] p-3">
        <Link
          href="/profile"
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-2.5 rounded-lg p-1.5 hover:bg-[var(--bg-canvas)] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none',
            collapsed && 'justify-center',
          )}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--text-primary)] text-xs font-semibold text-white">
            {(user?.name ?? '…')
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p[0]?.toLocaleUpperCase('tr-TR'))
              .join('')}
          </span>
          {!collapsed && (
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px] font-semibold text-[var(--text-primary)]">
                {user?.name}
              </span>
              <span className="block truncate text-xs text-[var(--text-muted)]">
                {user?.canManageUsers ? 'Yönetici' : 'Üye'}
              </span>
            </span>
          )}
        </Link>
      </div>
    </div>
  );
}
