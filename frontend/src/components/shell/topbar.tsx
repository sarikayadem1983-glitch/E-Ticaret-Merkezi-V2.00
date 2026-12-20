'use client';

import { Bell, CheckCircle2, Menu, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { CompanySelector } from '@/components/shell/company-selector';
import { TenantSelector } from '@/components/shell/tenant-selector';
import { UserMenu } from '@/components/shell/user-menu';
import { useProductScope } from '@/components/product-scope-provider';
import { Button } from '@/components/ui/button';
import { useUnreadCount } from '@/hooks/notifications';
import { usePlan, useSession } from '@/hooks/queries';
import { unreadLabel } from '@/lib/notifications';
import { menuScope } from '@/lib/product-scope';
import { useUi } from '@/stores/ui';

/** Global search: Ctrl+K focuses it, Enter opens the orders page filtered by the text. */
function GlobalSearch() {
  const ref = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [text, setText] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <form
      role="search"
      className="relative hidden w-full max-w-sm md:block"
      onSubmit={(e) => {
        e.preventDefault();
        const q = text.trim();
        if (q) router.push(`/orders?search=${encodeURIComponent(q)}`);
      }}
    >
      <Search
        className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--text-muted)]"
        aria-hidden
      />
      <input
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Genel arama"
        placeholder="Sipariş, ürün veya SKU ara…"
        className="h-9 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] pr-14 pl-9 text-sm text-[var(--text-body)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-orange)] focus:bg-white focus:ring-2 focus:ring-[var(--accent-orange-soft)] focus:outline-none"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-[var(--border-default)] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
        Ctrl K
      </kbd>
    </form>
  );
}

export function Topbar() {
  const { setMobileNavOpen } = useUi();
  const session = useSession();
  const user = session.data?.user;
  const hostScope = useProductScope();
  const plan = usePlan(!!user);
  const faturakes = menuScope(hostScope, plan.data?.products) === 'faturakes';
  const unread = useUnreadCount(!!user && !faturakes);
  const badge = unreadLabel(unread.data ?? 0);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-[var(--border-default)] bg-white/90 px-4 backdrop-blur sm:px-6">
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
      <div className="ml-auto flex items-center gap-2">
        {!faturakes && (
          <>
            <Link
              href="/system"
              className="hidden items-center gap-1.5 rounded-full bg-[var(--finance-green-soft)] px-2.5 py-1 text-xs font-medium text-[var(--finance-green-text)] lg:inline-flex"
            >
              <CheckCircle2 className="size-3.5" aria-hidden />
              Yedek: Bugün 03:00 ✓
            </Link>
            <Link
              href="/notifications"
              aria-label="Bildirimler"
              className="relative grid size-9 place-items-center rounded-lg text-[var(--text-body)] hover:bg-[var(--bg-canvas)] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
            >
              <Bell className="size-5" aria-hidden />
              {badge && (
                <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-[var(--danger-red)] px-1 text-center text-[10px] font-semibold text-white tabular-nums">
                  {badge}
                </span>
              )}
            </Link>
            <Link
              href="/ai-upload"
              className="hidden h-9 items-center gap-1.5 rounded-lg bg-[var(--accent-orange)] px-3.5 text-sm font-semibold text-white hover:bg-[var(--accent-orange-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:ring-offset-2 focus-visible:outline-none sm:inline-flex"
            >
              <Plus className="size-4" aria-hidden />
              AI Ürün Yükle
            </Link>
          </>
        )}
        <UserMenu />
      </div>
    </header>
  );
}
