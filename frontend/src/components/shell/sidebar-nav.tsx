"use client";

import {
  BadgeCheck,
  Bot,
  Building2,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ExternalLink,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  MessageSquareText,
  Package,
  Plug,
  Scale,
  Search,
  Settings2,
  Sparkles,
  TrendingUp,
  Upload,
  UserRound,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useProductScope } from "@/components/product-scope-provider";
import { useNewOrderCount } from "@/hooks/orders";
import { usePlan, useSession } from "@/hooks/queries";
import { AI_PANEL_LABEL, aiPanelUrl } from "@/lib/ai-panel";
import {
  NAV_SECTIONS,
  NAV_TOP,
  activeNavHref,
  matchesNav,
  navPath,
  searchNav,
  sectionKeyFor,
  visibleSections,
  type NavBadge,
  type NavTopItem,
} from "@/lib/nav-groups";
import { BRANDS, menuScope } from "@/lib/product-scope";
import { cn } from "@/lib/utils";
import {
  WAITING_QUESTIONS_KEY,
  fetchWaitingQuestionCount,
} from "@/services/channel-questions";
import { useUi } from "@/stores/ui";

const ICONS: Record<string, LucideIcon> = {
  BadgeCheck,
  Building2,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  MessageSquareText,
  Package,
  Plug,
  Scale,
  Settings2,
  Sparkles,
  TrendingUp,
  Upload,
  UserRound,
  Users,
  Warehouse,
};

/** FaturaKes menüsü düz kalır (bölüm ve arama yok). */
function faturakesItems(eInvoice: boolean, manage: boolean): NavTopItem[] {
  return [
    ...(eInvoice
      ? [{ href: "/e-invoices", label: "Ön Muhasebe & Fatura", icon: "FileText" }]
      : []),
    { href: "/companies", label: "Firmalar", icon: "Building2" },
    ...(manage
      ? [
          { href: "/users", label: "Kullanıcılar", icon: "Users" },
          { href: "/plan", label: "Paket", icon: "BadgeCheck" },
          { href: "/support-access", label: "Destek erişimi", icon: "LifeBuoy" },
        ]
      : []),
    { href: "/profile", label: "Profil", icon: "UserRound" },
  ];
}

const BADGE_TEXT: Record<NavBadge, string> = {
  orders: "yeni sipariş",
  questions: "bekleyen soru",
};

const FOCUS =
  "focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none";
const ROW = `flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-sm font-semibold transition-colors lg:min-h-10 ${FOCUS}`;
const ACTIVE = "bg-[var(--accent-orange-soft)] text-[#c2410c]";
const IDLE =
  "text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]";

function Badge({ kind, count }: { kind: NavBadge; count: number }) {
  if (count <= 0) return null;
  return (
    <span className="ml-auto shrink-0 rounded-full bg-[#c2410c] px-2 py-px text-xs font-semibold text-white">
      {count > 99 ? "99+" : count}
      <span className="sr-only"> {BADGE_TEXT[kind]}</span>
    </span>
  );
}

/** Elle açılan bölüm; yalnız `from` ve `to` sayfalarında geçerlidir, sonra etkin sayfanın bölümü açılır. */
interface ManualOpen {
  key: string | null;
  from: string;
  to: string;
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const session = useSession();
  const user = session.data?.user;
  const permissions = user?.permissions ?? [];
  const can = (need: string) =>
    permissions.includes("*") || permissions.includes(need);
  const hostScope = useProductScope();
  const plan = usePlan(!!user);
  const faturakes = menuScope(hostScope, plan.data?.products) === "faturakes";
  const panelUrl = aiPanelUrl();
  const panelLabel = `${AI_PANEL_LABEL} (yeni sekmede açılır)`;
  const manage = !!user?.canManageUsers;
  const canReadOrders = !!user && !faturakes && can("orders:read");
  const newOrders = useNewOrderCount(canReadOrders);
  const questions = useQuery({
    queryKey: WAITING_QUESTIONS_KEY,
    queryFn: fetchWaitingQuestionCount,
    enabled: canReadOrders,
    retry: false,
    refetchInterval: 60_000,
  });
  const counts: Record<NavBadge, number> = {
    orders: newOrders.isError ? 0 : (newOrders.data ?? 0),
    questions: questions.isError ? 0 : (questions.data ?? 0),
  };
  const { sidebarCollapsed, toggleSidebar } = useUi();
  // The mobile drawer is always full width.
  const collapsed = sidebarCollapsed && !onNavigate;
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState<ManualOpen | null>(null);

  const searching = !faturakes && !collapsed && query.trim() !== "";
  const topItems = faturakes
    ? faturakesItems(can("einvoice:manage"), manage)
    : NAV_TOP.filter((i) => !searching || matchesNav(i.label, query));
  const visible = faturakes
    ? []
    : visibleSections(NAV_SECTIONS, { permissions, manage });
  const sections = searching ? searchNav(visible, query) : visible;

  const activeHref = activeNavHref(pathname);
  const isActive = (href: string) =>
    faturakes
      ? pathname === href || pathname.startsWith(`${href}/`)
      : href === activeHref;
  const activeSection = sectionKeyFor(pathname);
  const openKey =
    manual && (pathname === manual.from || pathname === manual.to)
      ? manual.key
      : activeSection;
  const idPrefix = onNavigate ? "nav-mobile" : "nav";

  const leave = (key: string | null, href: string) => {
    setManual(key ? { key, from: pathname, to: navPath(href) } : null);
    setQuery("");
    onNavigate?.();
  };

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
            <span className="font-display block truncate text-sm font-bold text-[var(--text-primary)]">
              E-Ticaret Merkezi
            </span>
            <span className="rounded bg-[var(--accent-orange-soft)] px-1.5 py-px text-xs font-bold text-[var(--accent-orange-hover)]">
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
      {!faturakes && !collapsed && (
        <div className="relative shrink-0 px-2.5 pt-3">
          <Search
            className="absolute top-1/2 left-5 mt-1.5 size-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Menüde ara"
            placeholder="Menüde ara"
            className={cn(
              "h-11 w-full rounded-lg border border-[var(--border-default)] bg-white pr-2 pl-9 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] lg:h-10 lg:text-sm",
              FOCUS,
            )}
          />
        </div>
      )}
      <nav
        aria-label="Ana menü"
        className="flex-1 overflow-y-auto px-2.5 py-3"
      >
        <ul className="space-y-0.5">
          {topItems.map((item) => {
            const Icon = ICONS[item.icon] ?? FileText;
            const active = isActive(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => leave(null, item.href)}
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  title={collapsed ? item.label : undefined}
                  className={cn(
                    ROW,
                    collapsed && "justify-center px-0",
                    active ? ACTIVE : IDLE,
                  )}
                >
                  <Icon className="size-[18px] shrink-0" aria-hidden />
                  {!collapsed && <span className="min-w-0">{item.label}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
        {sections.map((section, index) => {
          const Icon = ICONS[section.icon] ?? FileText;
          const newArea = section.area !== sections[index - 1]?.area;
          const expanded = !collapsed && (searching || openKey === section.key);
          const current = section.key === activeSection;
          const panel = `${idPrefix}-${section.key}`;
          const badge = section.items.find((i) => i.badge)?.badge;
          return (
            <div key={section.key}>
              {newArea &&
                (collapsed ? (
                  <div
                    aria-hidden
                    className="mx-2 my-2 h-px bg-[var(--border-default)]"
                  />
                ) : (
                  <p className="px-3 pt-3.5 pb-1 text-xs font-semibold text-[var(--text-muted)]">
                    {section.area}
                  </p>
                ))}
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? panel : undefined}
                aria-label={collapsed ? section.label : undefined}
                title={collapsed ? section.label : undefined}
                onClick={() => {
                  if (collapsed) toggleSidebar();
                  setQuery("");
                  setManual({
                    key: expanded ? null : section.key,
                    from: pathname,
                    to: pathname,
                  });
                }}
                className={cn(
                  ROW,
                  collapsed && "justify-center px-0",
                  current && collapsed
                    ? ACTIVE
                    : current
                      ? "text-[#c2410c] hover:bg-[var(--bg-canvas)]"
                      : IDLE,
                )}
              >
                <Icon className="size-[18px] shrink-0" aria-hidden />
                {!collapsed && (
                  <>
                    <span className="min-w-0">{section.label}</span>
                    {badge && !expanded && (
                      <Badge kind={badge} count={counts[badge]} />
                    )}
                    <ChevronDown
                      className={cn(
                        "size-4 shrink-0 text-[var(--text-muted)] transition-transform motion-reduce:transition-none",
                        !(badge && !expanded && counts[badge] > 0) && "ml-auto",
                        !expanded && "-rotate-90",
                      )}
                      aria-hidden
                    />
                  </>
                )}
              </button>
              {expanded && (
                <ul
                  id={panel}
                  className="mt-0.5 mb-1.5 ml-[21px] space-y-0.5 border-l border-[var(--border-default)] pl-2.5"
                >
                  {section.items.map((item) => {
                    const active = isActive(item.href);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => leave(section.key, item.href)}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-1 text-sm transition-colors lg:min-h-10",
                            FOCUS,
                            active
                              ? cn(ACTIVE, "font-semibold")
                              : "font-medium hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]",
                          )}
                        >
                          <span className="min-w-0">{item.label}</span>
                          {item.badge && (
                            <Badge
                              kind={item.badge}
                              count={counts[item.badge]}
                            />
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
        {searching && topItems.length === 0 && sections.length === 0 && (
          <p role="status" className="px-3 py-2 text-sm">
            Bu adla bir sayfa yok.
          </p>
        )}
      </nav>
      {!faturakes && panelUrl && (
        <div className="shrink-0 border-t border-[var(--border-default)] px-2.5 py-2">
          <a
            href={panelUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onNavigate}
            aria-label={panelLabel}
            title={collapsed ? panelLabel : undefined}
            className={cn(ROW, IDLE, collapsed && "justify-center px-0")}
          >
            <span
              aria-hidden
              className="grid size-7 shrink-0 place-items-center rounded-md bg-[var(--accent-orange-soft)] text-[#c2410c]"
            >
              <Bot className="size-4" aria-hidden />
            </span>
            {!collapsed && (
              <>
                <span className="min-w-0 flex-1 leading-snug">
                  {AI_PANEL_LABEL}
                </span>
                <ExternalLink
                  className="size-3.5 shrink-0 text-[var(--text-muted)]"
                  aria-hidden
                />
              </>
            )}
          </a>
        </div>
      )}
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
              <span className="block truncate text-xs font-semibold text-[var(--text-primary)]">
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
