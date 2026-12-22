"use client";

import {
  BarChart3,
  BadgeCheck,
  Boxes,
  Building2,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  DatabaseBackup,
  FileText,
  LayoutDashboard,
  MessageSquareText,
  PackageCheck,
  Palette,
  Plug,
  Radar,
  Scale,
  ShoppingCart,
  Sparkles,
  Store,
  Tag,
  Workflow,
  LifeBuoy,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useProductScope } from "@/components/product-scope-provider";
import { usePlan, useSession } from "@/hooks/queries";
import { useQuery } from "@tanstack/react-query";
import {
  WAITING_QUESTIONS_KEY,
  fetchWaitingQuestionCount,
} from "@/services/channel-questions";
import { useUnreadCount } from "@/hooks/notifications";
import { NAV_GROUPS, type NavChild, type NavEntry } from "@/lib/nav-groups";
import { unreadLabel } from "@/lib/notifications";
import { BRANDS, menuScope } from "@/lib/product-scope";
import { cn } from "@/lib/utils";
import { useUi } from "@/stores/ui";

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
};

/** FaturaKes menüsü düz kalır (ağaç yok). */
const FK_ICONS: Record<string, LucideIcon> = {
  FileText,
  Building2,
  Users,
  BadgeCheck,
  LifeBuoy,
  UserRound,
};
const FK_USERS: NavEntry = {
  href: "/users",
  label: "Kullanıcılar",
  icon: "Users",
};
const FK_PLAN: NavEntry = { href: "/plan", label: "Paket", icon: "BadgeCheck" };
const FK_SUPPORT: NavEntry = {
  href: "/support-access",
  label: "Destek erişimi",
  icon: "LifeBuoy",
};

/** Ağaçtaki sayfa yolu (sorgu parametresi olmadan). */
const pathOf = (href: string) => href.split("?")[0];

function Badge({
  kind,
  unread,
  questions = 0,
}: {
  kind: NavEntry["badge"];
  unread: string | null;
  questions?: number;
}) {
  if (kind === "questions" && questions > 0)
    return (
      <span className="ml-auto rounded-md bg-[var(--danger-red-soft)] px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--danger-red)] tabular-nums">
        {questions}
        <span className="sr-only"> bekleyen soru</span>
      </span>
    );
  if (kind === "ai")
    return (
      <span className="ml-auto rounded bg-[var(--ai-indigo-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ai-indigo-text)]">
        AI
      </span>
    );
  if (kind === "new")
    return (
      <span className="ml-auto rounded bg-[var(--finance-green-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--finance-green-text)]">
        Yeni
      </span>
    );
  if (kind === "orders" && unread)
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
    !need || perms.includes("*") || perms.includes(need);
  const hostScope = useProductScope();
  const plan = usePlan(!!user);
  const faturakes = menuScope(hostScope, plan.data?.products) === "faturakes";
  const manage = !!user?.canManageUsers;
  const unread = useUnreadCount(!!user && !faturakes);
  const unreadText = unreadLabel(unread.data ?? 0);
  const canReadQuestions = !!user && !faturakes && can("orders:read");
  const qa = useQuery({
    queryKey: WAITING_QUESTIONS_KEY,
    queryFn: fetchWaitingQuestionCount,
    enabled: canReadQuestions,
    retry: false,
    refetchInterval: 60_000,
  });
  const pendingQuestions = qa.isError ? 0 : Math.max(0, qa.data ?? 0);
  const { sidebarCollapsed, toggleSidebar } = useUi();
  // The mobile drawer is always full width.
  const collapsed = sidebarCollapsed && !onNavigate;
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const groups: { title: string; items: NavEntry[] }[] = faturakes
    ? [
        {
          title: "FATURAKES",
          items: [
            ...(can("einvoice:manage")
              ? [
                  {
                    href: "/e-invoices",
                    label: "Ön Muhasebe & Fatura",
                    icon: "FileText",
                  },
                ]
              : []),
            { href: "/companies", label: "Firmalar", icon: "Building2" },
            ...(manage ? [FK_USERS, FK_PLAN, FK_SUPPORT] : []),
            { href: "/profile", label: "Profil", icon: "UserRound" },
          ],
        },
      ]
    : NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((i) => can(i.need)),
      })).filter((g) => g.items.length > 0);

  const iconOf = (name: string) => ICONS[name] ?? FK_ICONS[name] ?? FileText;

  /** Üyenin görebildiği alt menüler. */
  const visibleChildren = (item: NavEntry): NavChild[] =>
    faturakes
      ? []
      : (item.children ?? []).filter(
          (c) => can(c.need) && (!c.manageOnly || manage),
        );

  const isActivePath = (href: string) => {
    const p = pathOf(href);
    return pathname === p || pathname.startsWith(`${p}/`);
  };
  /** Bu dal açık mı: kullanıcının seçimi varsa o, yoksa etkin sayfa bu dalda mı. */
  const isOpen = (item: NavEntry, kids: NavChild[]) =>
    open[item.href] ??
    (isActivePath(item.href) || kids.some((c) => pathname === pathOf(c.href)));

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
            aria-label={collapsed ? "Menüyü genişlet" : "Menüyü daralt"}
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
                const kids = visibleChildren(item);
                const expanded = kids.length > 0 && isOpen(item, kids);
                const active = isActivePath(item.href);
                const panel = `nav-${item.href.replace(/\W+/g, "-")}`;
                return (
                  <li key={item.href}>
                    <div className="relative flex items-center">
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={
                          pathname === item.href ? "page" : undefined
                        }
                        title={collapsed ? item.label : undefined}
                        className={cn(
                          "relative flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none",
                          collapsed && "justify-center px-0",
                          active
                            ? "bg-[var(--accent-orange-soft)] font-semibold text-[var(--accent-orange-hover)]"
                            : "font-medium hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]",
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
                            <span className="min-w-0 leading-tight">
                              {item.label}
                            </span>
                            <Badge
                              kind={item.badge}
                              unread={unreadText}
                              questions={pendingQuestions}
                            />
                          </>
                        )}
                      </Link>
                      {!collapsed && kids.length > 0 && (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={panel}
                          aria-label={`${item.label} alt menüsü`}
                          onClick={() =>
                            setOpen((o) => ({ ...o, [item.href]: !expanded }))
                          }
                          className="ml-0.5 grid size-7 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
                        >
                          <ChevronDown
                            className={cn(
                              "size-4 transition-transform",
                              expanded && "rotate-180",
                            )}
                            aria-hidden
                          />
                        </button>
                      )}
                    </div>
                    {!collapsed && expanded && (
                      <ul
                        id={panel}
                        className="mt-0.5 mb-1 ml-[21px] space-y-0.5 border-l border-[var(--border-default)]"
                      >
                        {kids.map((c) => {
                          const childActive =
                            !c.href.includes("?") &&
                            pathname === pathOf(c.href);
                          return (
                            <li key={c.href} className="relative">
                              <span
                                aria-hidden
                                className="absolute top-1/2 left-0 h-px w-3 bg-[var(--border-default)]"
                              />
                              <Link
                                href={c.href}
                                onClick={onNavigate}
                                aria-current={childActive ? "page" : undefined}
                                className={cn(
                                  "ml-4 block rounded-md px-2.5 py-1.5 text-[12.5px] transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none",
                                  childActive
                                    ? "bg-[var(--accent-orange-soft)] font-semibold text-[var(--accent-orange-hover)]"
                                    : "text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]",
                                )}
                              >
                                {c.label}
                              </Link>
                            </li>
                          );
                        })}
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
            "flex items-center gap-2.5 rounded-lg p-1.5 hover:bg-[var(--bg-canvas)] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none",
            collapsed && "justify-center",
          )}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--text-primary)] text-xs font-semibold text-white">
            {(user?.name ?? "…")
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p[0]?.toLocaleUpperCase("tr-TR"))
              .join("")}
          </span>
          {!collapsed && (
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px] font-semibold text-[var(--text-primary)]">
                {user?.name}
              </span>
              <span className="block truncate text-xs text-[var(--text-muted)]">
                {user?.canManageUsers ? "Yönetici" : "Üye"}
              </span>
            </span>
          )}
        </Link>
      </div>
    </div>
  );
}
