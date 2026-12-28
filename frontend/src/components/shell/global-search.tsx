'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Compass, Package, Search, ShoppingBag, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useSession } from '@/hooks/queries';
import { bff } from '@/lib/api';
import { formatAmount } from '@/lib/money';
import {
  NAV_SECTIONS,
  NAV_TOP,
  matchesNav,
  searchNav,
  visibleSections,
} from '@/lib/nav-groups';
import { orderLabel } from '@/lib/order-actions';
import { channelName } from '@/lib/orders';
import type { Order, Page, Product } from '@/lib/types';
import { cn } from '@/lib/utils';

const GROUP_LIMIT = 5;

interface SearchOption {
  id: string;
  href: string;
  label: string;
  sub?: string;
}

/**
 * Global topbar search: debounced (300 ms) or Enter opens a combobox listbox with
 * Orders, Products and Pages (up to 5 each) plus "search all" actions.
 */
export function GlobalSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listboxId = useId();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

  const session = useSession();
  const user = session.data?.user;
  const companyId = session.data?.selectedCompanyId ?? '';
  const permissions = useMemo(() => user?.permissions ?? [], [user]);
  const manage = !!user?.canManageUsers;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setMobileOpen(true);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setActiveIdx(-1);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const queryEnabled = open && query !== '';

  const ordersParams = new URLSearchParams({
    page: '1',
    per_page: String(GROUP_LIMIT),
    search: query,
  });
  if (companyId) ordersParams.set('company_id', companyId);

  const ordersQuery = useQuery({
    queryKey: ['global-search', 'orders', Object.fromEntries(ordersParams)],
    queryFn: () => bff<Page<Order>>(`orders?${ordersParams}`),
    enabled: queryEnabled,
    retry: false,
    staleTime: 15_000,
  });

  const productsParams = new URLSearchParams({
    page: '1',
    per_page: String(GROUP_LIMIT),
    search: query,
  });
  if (companyId) productsParams.set('company_id', companyId);

  const productsQuery = useQuery({
    queryKey: ['global-search', 'products', Object.fromEntries(productsParams)],
    queryFn: () => bff<Page<Product>>(`products?${productsParams}`),
    enabled: queryEnabled,
    retry: false,
    staleTime: 15_000,
  });

  const orderOptions = useMemo<SearchOption[]>(
    () =>
      (ordersQuery.data?.data ?? []).slice(0, GROUP_LIMIT).map((o) => ({
        id: `${listboxId}-order-${o.id}`,
        href: `/orders/${o.id}`,
        label: orderLabel(o),
        sub: `${channelName(o.channel)} · ${formatAmount(o.total, o.currency)}`,
      })),
    [ordersQuery.data, listboxId],
  );

  const productOptions = useMemo<SearchOption[]>(
    () =>
      (productsQuery.data?.data ?? []).slice(0, GROUP_LIMIT).map((p) => ({
        id: `${listboxId}-product-${p.id}`,
        href: `/products/${p.id}`,
        label: p.name,
        sub: p.variants[0]?.sku ?? undefined,
      })),
    [productsQuery.data, listboxId],
  );

  const pageOptions = useMemo<SearchOption[]>(() => {
    if (!query) return [];
    const seen = new Set<string>();
    const out: SearchOption[] = [];
    const push = (href: string, label: string, sub?: string) => {
      if (seen.has(href) || out.length >= GROUP_LIMIT) return;
      seen.add(href);
      out.push({ id: `${listboxId}-page-${out.length}`, href, label, sub });
    };
    for (const item of NAV_TOP) {
      if (matchesNav(item.label, query)) push(item.href, item.label);
    }
    const visible = visibleSections(NAV_SECTIONS, { permissions, manage });
    for (const section of searchNav(visible, query)) {
      for (const item of section.items) {
        push(item.href, item.label, section.label);
      }
    }
    return out;
  }, [query, permissions, manage, listboxId]);

  const footerOptions = useMemo<SearchOption[]>(() => {
    if (!query) return [];
    const encoded = encodeURIComponent(query);
    return [
      {
        id: `${listboxId}-all-orders`,
        href: `/orders?search=${encoded}`,
        label: 'Tüm siparişlerde ara',
      },
      {
        id: `${listboxId}-all-products`,
        href: `/products?search=${encoded}`,
        label: 'Tüm ürünlerde ara',
      },
    ];
  }, [query, listboxId]);

  const allOptions = useMemo(
    () => [...orderOptions, ...productOptions, ...pageOptions, ...footerOptions],
    [orderOptions, productOptions, pageOptions, footerOptions],
  );

  const indexOf = (id: string) => allOptions.findIndex((o) => o.id === id);
  const activeOption = activeIdx >= 0 ? allOptions[activeIdx] : undefined;
  const showListbox = open && query !== '';
  const loading = ordersQuery.isLoading || productsQuery.isLoading;
  const failed = ordersQuery.isError || productsQuery.isError;

  const clearDebounce = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const closeAll = () => {
    clearDebounce();
    setOpen(false);
    setMobileOpen(false);
    setActiveIdx(-1);
  };

  const selectOption = (opt: SearchOption) => {
    closeAll();
    router.push(opt.href);
  };

  const handleChange = (next: string) => {
    clearDebounce();
    setText(next);
    const trimmed = next.trim();
    if (!trimmed) {
      setQuery('');
      setOpen(false);
      setActiveIdx(-1);
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setQuery(trimmed);
      setOpen(true);
      setActiveIdx(-1);
    }, 300);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open && text.trim()) {
        clearDebounce();
        setQuery(text.trim());
        setOpen(true);
        setActiveIdx(0);
        return;
      }
      if (allOptions.length > 0) {
        setActiveIdx((i) => (i + 1) % allOptions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open && allOptions.length > 0) {
        setActiveIdx((i) => (i <= 0 ? allOptions.length - 1 : i - 1));
      }
    } else if (e.key === 'Escape') {
      if (open || mobileOpen) {
        e.preventDefault();
        closeAll();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showListbox && activeOption) {
        selectOption(activeOption);
        return;
      }
      const trimmed = text.trim();
      if (trimmed) {
        clearDebounce();
        setQuery(trimmed);
        setOpen(true);
        setActiveIdx(-1);
      }
    }
  };

  const renderGroup = (
    groupKey: string,
    title: string,
    Icon: typeof ShoppingBag,
    items: SearchOption[],
  ) => {
    if (items.length === 0) return null;
    const headingId = `${listboxId}-group-${groupKey}`;
    return (
      <div role="group" aria-labelledby={headingId} className="border-b border-[var(--border-table)] py-1.5 last:border-b-0">
        <div
          id={headingId}
          className="flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] uppercase"
        >
          <Icon className="size-3.5" aria-hidden />
          {title}
        </div>
        {items.map((opt) => {
          const idx = indexOf(opt.id);
          const active = idx === activeIdx;
          return (
            <div
              key={opt.id}
              id={opt.id}
              role="option"
              aria-selected={active}
              onMouseEnter={() => setActiveIdx(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                selectOption(opt);
              }}
              className={cn(
                'flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm',
                active
                  ? 'bg-[var(--accent-orange-soft)] text-[var(--text-primary)]'
                  : 'text-[var(--text-body)] hover:bg-[var(--bg-canvas)]',
              )}
            >
              <span className="min-w-0 truncate font-medium">{opt.label}</span>
              {opt.sub && (
                <span className="shrink-0 truncate text-xs text-[var(--text-muted)]">
                  {opt.sub}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={containerRef} className="relative shrink-0 md:w-full md:min-w-0 md:shrink md:max-w-sm md:flex-1">
      {!mobileOpen && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="md:hidden"
          aria-label="Aramayı aç"
          onClick={() => {
            setMobileOpen(true);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          <Search className="size-5" aria-hidden />
        </Button>
      )}

      <div
        role="search"
        className={cn(
          mobileOpen
            ? 'fixed inset-x-0 top-0 z-50 flex h-16 items-center gap-2 border-b border-[var(--border-default)] bg-white px-4 shadow-sm md:static md:inset-auto md:z-auto md:block md:h-auto md:border-none md:bg-transparent md:p-0 md:shadow-none'
            : 'hidden md:block',
        )}
      >
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Genel arama"
            aria-autocomplete="list"
            aria-expanded={showListbox}
            aria-controls={listboxId}
            aria-activedescendant={activeOption?.id}
            value={text}
            onChange={(e) => handleChange(e.target.value)}
            onFocus={() => {
              if (query) setOpen(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Sipariş, ürün veya sayfa ara…"
            className="h-11 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] pr-14 pl-9 text-sm text-[var(--text-body)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-orange)] focus:bg-white focus:ring-2 focus:ring-[var(--accent-orange-soft)] focus:outline-none"
          />
          <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-[var(--border-default)] bg-white px-1.5 py-0.5 font-mono text-xs text-[var(--text-muted)] md:inline-block">
            Ctrl K
          </kbd>

          {showListbox && (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Arama sonuçları"
              className="absolute right-0 left-0 z-50 mt-1 max-h-[min(28rem,70vh)] md:right-auto md:w-[34rem] md:max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-[var(--border-default)] bg-white shadow-lg"
            >
              {renderGroup('orders', 'Siparişler', ShoppingBag, orderOptions)}
              {renderGroup('products', 'Ürünler', Package, productOptions)}
              {renderGroup('pages', 'Sayfalar', Compass, pageOptions)}
              {failed && (
                <p
                  role="alert"
                  className="border-b border-[var(--border-table)] px-3 py-2 text-xs text-destructive"
                >
                  Arama sonuçlarının bir kısmı yüklenemedi.
                </p>
              )}
              {!loading &&
                !failed &&
                orderOptions.length === 0 &&
                productOptions.length === 0 &&
                pageOptions.length === 0 && (
                  <p className="border-b border-[var(--border-table)] px-3 py-3 text-sm text-[var(--text-muted)]">
                    Eşleşen sonuç bulunamadı.
                  </p>
                )}
              {loading &&
                orderOptions.length === 0 &&
                productOptions.length === 0 && (
                  <p className="border-b border-[var(--border-table)] px-3 py-2 text-xs text-[var(--text-muted)]">
                    Aranıyor…
                  </p>
                )}
              <div className="bg-[var(--bg-canvas)] py-1">
                {footerOptions.map((opt) => {
                  const idx = indexOf(opt.id);
                  const active = idx === activeIdx;
                  return (
                    <div
                      key={opt.id}
                      id={opt.id}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectOption(opt);
                      }}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-medium',
                        active
                          ? 'bg-[var(--accent-orange-soft)] text-[#c2410c]'
                          : 'text-[#c2410c] hover:bg-[var(--accent-orange-soft)]/60',
                      )}
                    >
                      <span>{opt.label}</span>
                      <ArrowRight className="size-3.5 shrink-0" aria-hidden />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {mobileOpen && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0 md:hidden"
            aria-label="Aramayı kapat"
            onClick={closeAll}
          >
            <X className="size-5" aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
}
