"use client";

import { Activity, Menu, Plus } from "lucide-react";
import Link from "next/link";
import { AlertBell } from "@/components/shell/alert-bell";
import { CompanySelector } from "@/components/shell/company-selector";
import { GlobalSearch } from "@/components/shell/global-search";
import { TenantSelector } from "@/components/shell/tenant-selector";
import { UserMenu } from "@/components/shell/user-menu";
import { useProductScope } from "@/components/product-scope-provider";
import { Button } from "@/components/ui/button";
import { useUnreadCount } from "@/hooks/notifications";
import { usePlan, useSession } from "@/hooks/queries";
import { unreadLabel } from "@/lib/notifications";
import { menuScope } from "@/lib/product-scope";
import { useUi } from "@/stores/ui";

export function Topbar() {
  const { setMobileNavOpen } = useUi();
  const session = useSession();
  const user = session.data?.user;
  const perms = user?.permissions ?? [];
  const canAddProduct = perms.includes("*") || perms.includes("products:write");
  const hostScope = useProductScope();
  const plan = usePlan(!!user);
  const faturakes = menuScope(hostScope, plan.data?.products) === "faturakes";
  const unread = useUnreadCount(!!user && !faturakes);
  const badge = unreadLabel(unread.data ?? 0);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-[var(--border-default)] bg-white/90 px-3 backdrop-blur sm:gap-3 sm:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        aria-label="Menüyü aç"
        onClick={() => setMobileNavOpen(true)}
      >
        <Menu className="size-5" />
      </Button>
      {!faturakes && <GlobalSearch />}
      <TenantSelector />
      <CompanySelector />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {!faturakes && (
          <>
            <Link
              href="/system"
              className="hidden items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-slate-700 2xl:inline-flex"
            >
              <Activity className="size-3.5" aria-hidden />
              Sistem durumu
            </Link>
            <AlertBell unread={badge} />
            {canAddProduct && (
              <Link
                href="/products/new"
                className="hidden h-11 items-center gap-1.5 rounded-lg bg-[var(--accent-orange)] px-4 text-sm font-bold whitespace-nowrap text-[#0f172a] hover:bg-[#fb923c] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:ring-offset-2 focus-visible:outline-none sm:inline-flex"
              >
                <Plus className="size-4" aria-hidden />
                Ürün Ekle
              </Link>
            )}
          </>
        )}
        <UserMenu />
      </div>
    </header>
  );
}
