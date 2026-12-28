'use client';

import { useQueries } from '@tanstack/react-query';
import {
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileEdit,
  Layers,
  Package,
  Pencil,
  Plus,
  Search,
  Settings2,
  Tag,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { NativeSelect, ProductStatusBadge } from '@/components/catalog/common';
import { BulkActions } from '@/components/catalog/bulk-actions';
import { TaxonomyDialog, type TaxonomyKind } from '@/components/catalog/taxonomy-dialog';
import { ExportButton } from '@/components/export-button';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  catalogKeys,
  type ProductListParams,
  useBrands,
  useCategories,
  useProducts,
} from '@/hooks/catalog';
import { useLowStockSummary } from '@/hooks/inventory';
import { hasNoPrice, useVariantProfits } from '@/hooks/product-profit';
import { useCompanies, useSession } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { bff, errorMessage } from '@/lib/api';
import { STATUS_LABEL } from '@/lib/catalog';
import { formatAmount, LIST_CHANNEL } from '@/lib/money';
import { pageItems } from '@/lib/pagination';
import type { Page, Product } from '@/lib/types';
import { cn } from '@/lib/utils';

const PER_PAGE = 10;

/** Lowest list price among the variants, or "—". Compared as strings of equal scale. */
function listPrice(p: Product): string {
  const prices = p.variants
    .flatMap((v) => v.prices)
    .filter((x) => x.channel === LIST_CHANNEL);
  if (prices.length === 0) return '—';
  const key = (a: string) => a.padStart(14, '0');
  const min = prices.reduce((m, x) => (key(x.amount) < key(m.amount) ? x : m));
  const many = new Set(prices.map((x) => x.amount)).size > 1;
  return `${many ? 'en az ' : ''}${formatAmount(min.amount, min.currency)}`;
}

type ColumnKey = 'company' | 'barcode' | 'variants' | 'price' | 'cost' | 'desi' | 'profit';
const COLUMN_LABEL: Record<ColumnKey, string> = {
  company: 'Firma',
  barcode: 'Barkod',
  variants: 'Varyant sayısı',
  price: 'Liste fiyatı',
  cost: 'Alış',
  desi: 'Desi',
  profit: 'Net kâr (Trendyol)',
};

/** Cost-related columns need products:write; the backend checks again. */
const COST_COLUMNS: ColumnKey[] = ['cost', 'profit'];

const money = (v: string | null | undefined, currency = 'TRY') =>
  v === null || v === undefined ? '—' : formatAmount(v, currency);

/** One-row list queries: only meta.total is used (KPI cards and category chips). */
function useCounts(
  base: { companyId: string; brandId: string },
  sets: { key: string; status?: string; categoryId?: string }[],
): Record<string, number | undefined> {
  const results = useQueries({
    queries: sets.map((s) => {
      const params = new URLSearchParams({ page: '1', per_page: '1' });
      if (s.status) params.set('status', s.status);
      if (s.categoryId) params.set('category_id', s.categoryId);
      if (base.companyId) params.set('company_id', base.companyId);
      if (base.brandId) params.set('brand_id', base.brandId);
      return {
        queryKey: catalogKeys.productList(Object.fromEntries(params)),
        queryFn: () => bff<Page<Product>>(`products?${params}`),
      };
    }),
  });
  return Object.fromEntries(sets.map((s, i) => [s.key, results[i].data?.meta.total]));
}

export default function ProductsPage() {
  return (
    <Suspense>
      <ProductsView />
    </Suspense>
  );
}

function ProductsView() {
  const searchParam = useSearchParams().get('search') ?? '';
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const [input, setInput] = useState(searchParam);
  const [filters, setFilters] = useState<Omit<ProductListParams, 'page' | 'companyId'>>({
    search: searchParam.trim(),
    status: 'all',
    categoryId: '',
    brandId: '',
    perPage: PER_PAGE,
  });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState<TaxonomyKind | null>(null);
  const [cols, setCols] = useState<Record<ColumnKey, boolean>>({
    company: true,
    barcode: false,
    variants: true,
    price: true,
    cost: true,
    desi: true,
    profit: true,
  });
  const [picked, setPicked] = useState<{ scope: string; ids: Set<string> }>({
    scope: '',
    ids: new Set(),
  });
  const [quick, setQuick] = useState<'all' | 'loss' | 'target'>('all');
  const [targetPct, setTargetPct] = useState(10);
  const [prevSearchParam, setPrevSearchParam] = useState(searchParam);
  if (prevSearchParam !== searchParam) {
    setPrevSearchParam(searchParam);
    setInput(searchParam);
    setFilters((f) => ({ ...f, search: searchParam.trim() }));
    setPage(1);
  }
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setPage(1);
    setPicked({ scope: '', ids: new Set() });
  }

  useEffect(() => {
    const t = setTimeout(() => {
      const next = input.trim();
      setFilters((f) => (f.search === next ? f : { ...f, search: next }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [input]);

  const set = <K extends keyof typeof filters>(k: K, v: (typeof filters)[K]) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };

  const clientFiltered = quick !== 'all';
  const perPage = clientFiltered ? 100 : (filters.perPage ?? PER_PAGE);
  const list = useProducts({ ...filters, perPage, companyId, page });
  const companies = useCompanies({ page: 1, search: '', status: 'all', perPage: 100 });
  const categories = useCategories();
  const brands = useBrands();
  const lowStock = useLowStockSummary(companyId);
  const session = useSession();
  const perms = session.data?.user.permissions ?? [];
  const canCost = perms.includes('*') || perms.includes('products:write');
  const companyName = new Map((companies.data?.data ?? []).map((c) => [c.id, c.legalName]));
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const base = list.data?.data ?? [];
  const wantProfit = canCost && (cols.cost || cols.profit || quick !== 'all');
  const profits = useVariantProfits(
    base.flatMap((p) => (p.variants[0] ? [p.variants[0].id] : [])),
    'trendyol',
    wantProfit,
  );
  const profitOf = (p: Product) => (p.variants[0] ? profits[p.variants[0].id] : undefined);
  // Loss / target filters narrow the loaded page only (cost data is read per variant).
  const rows = base.filter((p) => {
    if (quick === 'all') return true;
    const pr = profitOf(p);
    if (!pr || hasNoPrice(pr)) return false;
    const net = Number(pr.result.netProfit);
    if (quick === 'loss') return net < 0;
    return pr.purchaseCost !== null && net < (Number(pr.purchaseCost) * targetPct) / 100;
  });
  const filtered =
    filters.search !== '' ||
    filters.status !== 'all' ||
    (!companyLocked && companyId !== '') ||
    filters.categoryId !== '' ||
    filters.brandId !== '' ||
    quick !== 'all';

  // A selection never outlives the page or filter it was made on.
  const scope = `${page}|${companyId}|${JSON.stringify(filters)}|${quick}`;
  const selectedIds = useMemo(
    () => (picked.scope === scope ? picked.ids : new Set<string>()),
    [picked, scope],
  );
  const chosen = rows.filter((p) => selectedIds.has(p.id));
  const allOnPage = rows.length > 0 && chosen.length === rows.length;
  const someOnPage = chosen.length > 0 && !allOnPage;
  const toggle = (id: string, on: boolean) => {
    const n = new Set(selectedIds);
    if (on) n.add(id);
    else n.delete(id);
    setPicked({ scope, ids: n });
  };
  const toggleAll = (on: boolean) =>
    setPicked({ scope, ids: on ? new Set(rows.map((p) => p.id)) : new Set() });

  const cats = (categories.data ?? []).slice(0, 12);
  const counts = useCounts({ companyId, brandId: filters.brandId }, [
    { key: 'all' },
    { key: 'active', status: 'active' },
    { key: 'draft', status: 'draft' },
    ...cats.map((c) => ({ key: `cat:${c.id}`, categoryId: c.id })),
  ]);
  const allCount = counts.all;
  const activeCount = counts.active;
  const lowCount = lowStock.data?.rows.length;
  const outOfStock = lowStock.data?.outOfStock;
  const lowStockHint =
    outOfStock !== undefined && outOfStock > 0
      ? { text: `${outOfStock} varyant stoksuz`, cls: 'text-red-600' }
      : lowCount === 0 && (outOfStock ?? 0) === 0
        ? { text: 'Sorun yok', cls: 'text-emerald-600' }
        : { text: 'Eşiğin altında', cls: lowCount ? 'text-red-600' : 'text-emerald-600' };

  const cards = [
    {
      title: 'Toplam ürün',
      value: allCount,
      hint: 'Katalogdaki ürünler',
      hintCls: 'text-emerald-600',
      icon: Package,
      tone: 'bg-orange-50 text-orange-500',
    },
    {
      title: 'Satışta',
      value: activeCount,
      hint:
        allCount && activeCount !== undefined
          ? `%${Math.round((activeCount / allCount) * 100)} ürün aktif`
          : 'Aktif ürünler',
      hintCls: 'text-emerald-600',
      icon: CheckCircle2,
      tone: 'bg-emerald-50 text-emerald-600',
    },
    {
      title: 'Stok azalan',
      value: lowCount,
      hint: lowStockHint.text,
      hintCls: lowStockHint.cls,
      icon: Boxes,
      tone: 'bg-sky-50 text-sky-600',
    },
    {
      title: 'Taslak',
      value: counts.draft,
      hint: counts.draft ? 'Yayınlanmayı bekliyor' : 'Taslak yok',
      hintCls: counts.draft ? 'text-amber-600' : 'text-emerald-600',
      icon: FileEdit,
      tone: 'bg-violet-50 text-violet-600',
    },
  ];

  return (
    <>
      <PageHeader
        title="Ürünler"
        description="Ürün kataloğunuzu, stok durumunuzu ve pazaryeri görünürlüğünüzü yönetin."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/products/import">Toplu Ürün Ekle</Link>
            </Button>
            <Button asChild variant="brand" size="sm">
              <Link href="/products/new">
                <Plus className="size-4" aria-hidden />
                Tekil Ürün Ekle
              </Link>
            </Button>
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        {cards.map((c) => (
          <div
            key={c.title}
            className="flex items-center justify-between gap-2 rounded-2xl border bg-card p-3 shadow-sm sm:p-5"
          >
            <div className="min-w-0">
              <p className="truncate text-xs text-muted-foreground sm:text-sm">{c.title}</p>
              <p className="mt-0.5 text-xl font-bold text-brand-navy tabular-nums sm:mt-1 sm:text-3xl">
                {c.value ?? '—'}
              </p>
              <p className={cn('mt-0.5 truncate text-[11px] font-medium sm:mt-1 sm:text-xs', c.hintCls)}>{c.hint}</p>
            </div>
            <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full sm:size-11', c.tone)}>
              <c.icon className="size-4 sm:size-5" aria-hidden />
            </span>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b p-4">
          <div className="relative min-w-60 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ürün adı, SKU veya barkod ara…"
              aria-label="Ürün ara"
              className="h-10 pl-9"
            />
          </div>
          <NativeSelect
            aria-label="Durum"
            className="w-44"
            value={filters.status}
            onChange={(e) => set('status', e.target.value as ProductListParams['status'])}
          >
            <option value="all">Tüm ürünler</option>
            {Object.entries(STATUS_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
          {canCost && (
            <NativeSelect
              aria-label="Hızlı filtre"
              className="w-52"
              value={quick}
              onChange={(e) => {
                setQuick(e.target.value as typeof quick);
                setPage(1);
              }}
            >
              <option value="all">Kâr: tümü</option>
              <option value="loss">Zararda satılanlar</option>
              <option value="target">Hedef kârın altındakiler</option>
            </NativeSelect>
          )}
          <NativeSelect
            aria-label="Kategori"
            className="w-48"
            value={filters.categoryId}
            onChange={(e) => set('categoryId', e.target.value)}
          >
            <option value="">Tüm kategoriler</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Firma"
            className="w-48"
            value={companyId}
            disabled={companyLocked}
            title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Tüm firmalar</option>
            {(companies.data?.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Marka"
            className="w-40"
            value={filters.brandId}
            onChange={(e) => set('brandId', e.target.value)}
          >
            <option value="">Tüm markalar</option>
            {(brands.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </NativeSelect>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-10 gap-1.5">
                <Settings2 className="size-4" aria-hidden /> Araçlar
                <ChevronDown className="size-3.5 opacity-60" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel>Tabloda göster</DropdownMenuLabel>
              {(Object.keys(COLUMN_LABEL) as ColumnKey[])
                .filter((k) => canCost || !COST_COLUMNS.includes(k))
                .map((k) => (
                <DropdownMenuCheckboxItem
                  key={k}
                  checked={cols[k]}
                  onCheckedChange={(v) => setCols((c) => ({ ...c, [k]: v === true }))}
                  onSelect={(e) => e.preventDefault()}
                >
                  {COLUMN_LABEL[k]}
                </DropdownMenuCheckboxItem>
              ))}
              {canCost && (
                <label className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm" onKeyDown={(e) => e.stopPropagation()}>
                  Hedef kâr (alışın %)
                  <Input
                    type="number"
                    min={0}
                    max={500}
                    value={targetPct}
                    onChange={(e) => setTargetPct(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
                    className="h-8 w-20"
                  />
                </label>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setAdding('category')}>Kategori ekle</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAdding('brand')}>Marka ekle</DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/attributes">Özellikler</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/products/import">İçe aktar</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <div className="p-1">
                <ExportButton kind="products" companyId={companyId || undefined} />
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {clientFiltered && (
          <p
            role="status"
            className="border-b bg-amber-50/80 px-4 py-2 text-xs font-medium text-amber-900"
          >
            Yalnız bu sayfadaki kayıtlar süzülür (sayfa başına en çok 100 kayıt).
          </p>
        )}

        <nav aria-label="Kategoriler" className="flex flex-wrap gap-2 border-b px-4 py-3">
          <button
            type="button"
            onClick={() => set('categoryId', '')}
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors',
              filters.categoryId === ''
                ? 'border-brand-orange bg-brand-orange text-brand-navy'
                : 'bg-background text-brand-navy hover:bg-muted',
            )}
          >
            <Layers className="size-4" aria-hidden /> Tümü
            <span className="rounded-full bg-white/90 px-1.5 text-xs text-brand-navy">
              {allCount ?? '…'}
            </span>
          </button>
          {cats.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => set('categoryId', c.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors',
                filters.categoryId === c.id
                  ? 'border-brand-orange bg-brand-orange text-brand-navy'
                  : 'bg-background text-brand-navy hover:bg-muted',
              )}
            >
              <Tag className="size-4" aria-hidden /> {c.name}
              <span className="rounded-full bg-muted px-1.5 text-xs text-brand-navy">
                {counts[`cat:${c.id}`] ?? '…'}
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setAdding('category')}
            className="inline-flex items-center gap-1 rounded-full border border-dashed px-3 py-1.5 text-sm font-semibold text-brand-orange hover:bg-brand-orange/10"
          >
            <Plus className="size-4" aria-hidden /> Kategori
          </button>
        </nav>

        {canCost && chosen.length > 0 && (
          <BulkActions
            selected={chosen}
            categories={categories.data ?? []}
            onClear={() => setPicked({ scope, ids: new Set() })}
          />
        )}

        {list.isError ? (
          <Alert variant="destructive" className="m-4 w-auto">
            <AlertDescription>{errorMessage(list.error)}</AlertDescription>
          </Alert>
        ) : list.isLoading ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <Package className="mx-auto size-10 text-brand-orange" aria-hidden />
            <p className="mt-3 font-medium text-brand-navy">
              {filtered ? 'Aramanıza/filtrenize uyan ürün yok.' : 'Henüz ürün yok'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filtered
                ? 'Arama veya filtreleri değiştirmeyi deneyin.'
                : '“Tekil Ürün Ekle” ile başlayın ya da içe aktarın.'}
            </p>
          </div>
        ) : (
          <>
            <Table className="hidden md:table">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  {canCost && (
                    <TableHead className="w-10 pl-4">
                      <Checkbox
                        aria-label="Sayfadaki tüm ürünleri seç"
                        checked={allOnPage ? true : someOnPage ? 'indeterminate' : false}
                        onCheckedChange={(v) => toggleAll(v === true)}
                      />
                    </TableHead>
                  )}
                  <TableHead className={cn('max-w-[22rem]', canCost ? 'px-3' : 'pr-3 pl-4')}>Ürün</TableHead>
                  {cols.company && <TableHead className="border-l px-3">Firma</TableHead>}
                  {cols.barcode && <TableHead className="border-l px-3">Barkod</TableHead>}
                  {cols.variants && <TableHead className="border-l px-3">Varyant</TableHead>}
                  {cols.price && <TableHead className="border-l px-3">Liste fiyatı</TableHead>}
                  {canCost && cols.cost && <TableHead className="border-l px-3">Alış</TableHead>}
                  {cols.desi && <TableHead className="border-l px-3">Desi</TableHead>}
                  {canCost && cols.profit && <TableHead className="border-l px-3">Net kâr</TableHead>}
                  <TableHead className="border-l px-3">Durum</TableHead>
                  <TableHead className="sticky right-0 z-10 w-28 border-l bg-[var(--bg-canvas)] px-3 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                    İşlem
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p) => (
                  <TableRow key={p.id} data-state={selectedIds.has(p.id) ? 'selected' : undefined}>
                    {canCost && (
                      <TableCell className="w-10 pl-4">
                        <Checkbox
                          aria-label={`${p.name} seç`}
                          checked={selectedIds.has(p.id)}
                          onCheckedChange={(v) => toggle(p.id, v === true)}
                        />
                      </TableCell>
                    )}
                    <TableCell className={cn('max-w-[22rem] whitespace-normal', canCost ? 'px-3' : 'pr-3 pl-4')}>
                      <div className="flex items-center gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/40 text-muted-foreground">
                          <Package className="size-4" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <Link
                            href={`/products/${p.id}`}
                            title={p.name}
                            className="line-clamp-2 break-words font-semibold text-brand-navy hover:underline"
                          >
                            {p.name}
                          </Link>
                          {p.titleSuffix && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span
                                title='Ek Trendyol’a yalnız "içerik gönder" ile gider.'
                                className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200"
                              >
                                Başlık eki: {p.titleSuffix}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {'Ek Trendyol\'a yalnız "içerik gönder" ile gider.'}
                              </span>
                            </div>
                          )}
                          <span className="font-mono text-xs text-muted-foreground">
                            {p.variants[0]?.sku ?? '—'}
                            {p.variants.length > 1 && ' …'}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    {cols.company && (
                      <TableCell className="border-l px-4">
                        {companyName.get(p.companyId) ?? '—'}
                      </TableCell>
                    )}
                    {cols.barcode && (
                      <TableCell className="border-l px-4 font-mono text-xs">
                        {p.variants[0]?.barcode ?? '—'}
                      </TableCell>
                    )}
                    {cols.variants && (
                      <TableCell className="border-l px-4 tabular-nums">{p.variants.length}</TableCell>
                    )}
                    {cols.price && (
                      <TableCell className="border-l px-4 font-semibold tabular-nums">
                        {listPrice(p)}
                      </TableCell>
                    )}
                    {canCost && cols.cost && (
                      <TableCell className="border-l px-4 tabular-nums">
                        {money(profitOf(p)?.purchaseCost, profitOf(p)?.currency)}
                      </TableCell>
                    )}
                    {cols.desi && (
                      <TableCell className="border-l px-4 tabular-nums">
                        {p.variants[0]?.desi ?? '—'}
                      </TableCell>
                    )}
                    {canCost && cols.profit && (
                      <TableCell className="border-l px-4 font-semibold tabular-nums">
                        {(() => {
                          const pr = profitOf(p);
                          if (!pr) return '—';
                          if (hasNoPrice(pr)) return <span className="text-xs font-normal text-muted-foreground">fiyat yok</span>;
                          if (pr.missingCost) return <span className="text-xs font-normal text-muted-foreground">alış yok</span>;
                          const net = Number(pr.result.netProfit);
                          return (
                            <span className={net >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                              {net >= 0 ? '+' : ''}
                              {formatAmount(pr.result.netProfit, pr.currency)}
                            </span>
                          );
                        })()}
                      </TableCell>
                    )}
                    <TableCell className="border-l px-3">
                      <ProductStatusBadge status={p.status} />
                    </TableCell>
                    <TableCell className="sticky right-0 z-10 border-l bg-card px-3 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                      <Button asChild size="sm" variant="brand">
                        <Link href={`/products/${p.id}`}>
                          <Pencil className="size-3.5" aria-hidden /> Düzenle
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <ul className="divide-y md:hidden">
              {rows.map((p) => (
                <li key={p.id}>
                  <Link href={`/products/${p.id}`} className="block p-4 hover:bg-muted/60">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-medium">{p.name}</span>
                      <ProductStatusBadge status={p.status} />
                    </div>
                    {p.titleSuffix && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">
                          Başlık eki: {p.titleSuffix}
                        </span>
                        <span className="text-muted-foreground">
                          {'Ek Trendyol\'a yalnız "içerik gönder" ile gider.'}
                        </span>
                      </div>
                    )}
                    <p className="mt-1 text-sm text-muted-foreground">
                      {p.variants.length} varyant · {listPrice(p)}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                      {p.variants.map((v) => v.sku).join(', ')}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}

        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              Gösterilen: {(page - 1) * perPage + 1}-{Math.min(page * perPage, total)} / {total} ürün
            </span>
            <nav aria-label="Sayfalama" className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="size-8"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                aria-label="Önceki sayfa"
              >
                <ChevronLeft className="size-4" />
              </Button>
              {pageItems(page, pages).map((p, i) =>
                p === null ? (
                  <span key={`gap-${i}`} className="px-1 text-muted-foreground">
                    …
                  </span>
                ) : (
                  <Button
                    key={p}
                    variant={p === page ? 'brand' : 'ghost'}
                    size="sm"
                    className="size-8 p-0"
                    aria-current={p === page ? 'page' : undefined}
                    onClick={() => setPage(p)}
                  >
                    {p}
                  </Button>
                ),
              )}
              <Button
                variant="ghost"
                size="sm"
                className="size-8"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
                aria-label="Sonraki sayfa"
              >
                <ChevronRight className="size-4" />
              </Button>
            </nav>
            <label className="flex items-center gap-2 text-muted-foreground">
              Sayfa başına:
              <NativeSelect
                aria-label="Sayfa başına"
                className="w-20"
                value={String(perPage)}
                onChange={(e) => set('perPage', Number(e.target.value))}
              >
                {[10, 20, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>
        )}
      </div>
      {adding && <TaxonomyDialog kind={adding} open onOpenChange={(o) => !o && setAdding(null)} />}
    </>
  );
}
