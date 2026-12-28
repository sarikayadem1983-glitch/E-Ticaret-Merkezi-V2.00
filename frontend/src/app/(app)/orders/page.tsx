'use client';

import {
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileDown,
  FileText,
  MoreHorizontal,
  Package,
  PackageCheck,
  Plus,
  Printer,
  Receipt,
  Search,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { OrderStatusBadge } from '@/components/orders/common';
import { EconomicsBackfillButton } from '@/components/orders/economics-backfill-button';
import { LabelPrintDialog } from '@/components/orders/label-print-dialog';
import { LandedCostDrawer } from '@/components/orders/landed-cost-drawer';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { type OrderListParams, orderKeys, useOrders } from '@/hooks/orders';
import { usePendingInvoices } from '@/hooks/command-center';
import { useCompanies, useSession } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { bff, errorMessage } from '@/lib/api';
import { usePrintedLabels } from '@/lib/label-printed';
import { formatAmount, formatIsoDay, formatPercent } from '@/lib/money';
import { canPrintLabel } from '@/lib/shipping-label';
import {
  type BulkResult,
  canCargoLabel,
  canIssueInvoice,
  hasInvoice,
  invoicePdfUrl,
  issueInvoice,
  orderLabel,
  runSequential,
  saveCargoLabel,
} from '@/lib/order-actions';
import { sendToPack, sendToPackMessage } from '@/services/packing';
import { channelName, formatDateTime, ORDER_STATUS_LABEL } from '@/lib/orders';
import { trendyolCarrierLabel } from '@/lib/trendyol-carriers';
import type { Order } from '@/lib/types';
import { cn } from '@/lib/utils';

const PER_PAGE = 10;

type ActionKind = 'invoice' | 'cargo' | 'download';

const ACTION_TEXT: Record<ActionKind, { title: string; done: string }> = {
  invoice: { title: 'Fatura kes', done: 'fatura kesildi' },
  cargo: { title: 'Kargo etiketi', done: 'etiket indirildi' },
  download: { title: 'Fatura indir', done: 'fatura bağlantısı alındı' },
};

export default function OrdersPage() {
  return (
    <Suspense>
      <OrdersView />
    </Suspense>
  );
}

const OK_CLS = 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100';
const NO_CLS = 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100';

type CountKey = 'all' | 'created' | 'picking' | 'shipped' | 'delivered' | 'cancelled';

const TABS: { key: CountKey; status: OrderListParams['status']; label: string }[] = [
  { key: 'all', status: 'all', label: 'Tümü' },
  { key: 'picking', status: 'picking', label: 'Hazırlanıyor' },
  { key: 'shipped', status: 'shipped', label: 'Kargoda' },
  { key: 'delivered', status: 'delivered', label: 'Teslim Edildi' },
  { key: 'cancelled', status: 'cancelled', label: 'İptal' },
];

const STAT_CARDS = [
  {
    key: 'all',
    title: 'Toplam Sipariş',
    hint: 'Tüm siparişler',
    chip: 'bg-slate-100 text-slate-700',
    icon: 'bg-slate-100 text-slate-600',
    Icon: ShoppingBag,
  },
  {
    key: 'picking',
    title: 'Hazırlanıyor',
    hint: 'Hazırlık aşamasında',
    chip: 'bg-orange-50 text-orange-700',
    icon: 'bg-orange-50 text-orange-500',
    Icon: Package,
  },
  {
    key: 'shipped',
    title: 'Kargoda',
    hint: 'Yolda',
    chip: 'bg-sky-50 text-sky-700',
    icon: 'bg-sky-50 text-sky-600',
    Icon: Truck,
  },
  {
    key: 'invoicePending',
    title: 'Fatura Bekleyen',
    hint: 'Faturası kesilmemiş',
    chip: 'bg-red-50 text-red-700',
    icon: 'bg-red-50 text-red-500',
    Icon: FileText,
    href: '/e-invoices?tab=pending',
  },
] as const;

/** 1 … 4 5 6 … 25: page numbers with gaps (null). */
function pageItems(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const out: (number | null)[] = [];
  let prev = 0;
  for (const p of [...keep].sort((a, b) => a - b)) {
    if (p - prev > 1) out.push(null);
    out.push(p);
    prev = p;
  }
  return out;
}

/** CSV of the rows on screen; cells starting with a formula character are neutralised. */
function exportCsv(rows: Order[], companyName: Map<string, string>): void {
  const cell = (v: string) => {
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [
    ['Sipariş no', 'Tarih', 'Kanal', 'Firma', 'Tutar', 'Para birimi', 'Durum', 'Takip no'],
    ...rows.map((o) => [
      orderLabel(o),
      o.orderedAt,
      channelName(o.channel),
      companyName.get(o.companyId) ?? '',
      o.total,
      o.currency,
      ORDER_STATUS_LABEL[o.status],
      o.trackingNo ?? '',
    ]),
  ].map((r) => r.map(cell).join(';'));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'siparisler.csv';
  a.click();
  URL.revokeObjectURL(url);
}


/** Icon-only filter: a button that opens a radio list; orange when a filter is active. */
function FilterIcon({
  Icon,
  label,
  value,
  onChange,
  options,
  neutral = '',
  disabled = false,
  disabledTitle,
}: {
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
  neutral?: string;
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const active = !disabled && value !== neutral;
  const current = options.find(([v]) => v === value)?.[1] ?? label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className={cn(
            'relative h-10 shrink-0 gap-1.5 px-3 font-normal',
            active && 'border-brand-orange bg-brand-orange/10 text-brand-orange',
          )}
          title={disabled && disabledTitle ? disabledTitle : `${label}: ${current}`}
          aria-label={`${label} filtresi: ${current}`}
        >
          <Icon className="size-4" aria-hidden />
          <span className="hidden max-w-32 truncate lg:inline">
            {value !== neutral ? current : label}
          </span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden />
          {active && (
            <span className="absolute top-1 right-1 size-2 rounded-full bg-brand-orange" aria-hidden />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map(([v, l]) => (
            <DropdownMenuRadioItem key={v} value={v}>
              {l}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Date range filter: presets and two date inputs. */
function DateFilter({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}) {
  const active = from !== '' || to !== '';
  const lastDays = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - (n - 1));
    onChange(isoDay(d), isoDay(new Date()));
  };
  const presets: [string, () => void][] = [
    ['Bugün', () => lastDays(1)],
    ['Son 7 gün', () => lastDays(7)],
    ['Son 14 gün', () => lastDays(14)],
    ['Son 30 gün', () => lastDays(30)],
  ];
  const text = active
    ? `${from ? formatIsoDay(from) : '…'} – ${to ? formatIsoDay(to) : '…'}`
    : 'Tarih';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'relative h-10 shrink-0 gap-1.5 px-3 font-normal',
            active && 'border-brand-orange bg-brand-orange/10 text-brand-orange',
          )}
          title={`Tarih: ${text}`}
          aria-label={`Tarih filtresi: ${text}`}
        >
          <CalendarDays className="size-4" aria-hidden />
          <span className="hidden max-w-40 truncate lg:inline">{text}</span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden />
          {active && (
            <span className="absolute top-1 right-1 size-2 rounded-full bg-brand-orange" aria-hidden />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {presets.map(([l, fn]) => (
          <DropdownMenuItem key={l} onSelect={fn}>
            {l}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <div className="space-y-2 p-2" onKeyDown={(e) => e.stopPropagation()}>
          <label className="block text-xs text-muted-foreground">
            Başlangıç
            <Input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => onChange(e.target.value, to)}
              className="mt-1 h-9"
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            Bitiş
            <Input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => onChange(from, e.target.value)}
              className="mt-1 h-9"
            />
          </label>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!active} onSelect={() => onChange('', '')}>
          <X className="size-4" aria-hidden /> Tarihi temizle
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const BULK_HELP = {
  label: {
    title: 'Toplu etiket yazdır',
    text: 'Kargo takip numarası olan siparişleri seçin, ardından “Etiket oluştur / yazdır”a basın.',
    eligible: canPrintLabel,
  },
  invoice: {
    title: 'Toplu fatura kes',
    text: 'Fatura kesilecek siparişleri seçin, ardından “Toplu fatura kes”e basın (onay istenir).',
    eligible: canIssueInvoice,
  },
} as const;

function OrdersView() {
  const searchParams = useSearchParams();
  const bulkParam = searchParams.get('bulk');
  const searchParam = searchParams.get('search') ?? '';
  const bulk = bulkParam === 'label' || bulkParam === 'invoice' ? BULK_HELP[bulkParam] : null;
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const [input, setInput] = useState(searchParam);
  const [filters, setFilters] = useState<Omit<OrderListParams, 'page' | 'companyId'>>({
    search: searchParam.trim(),
    status: 'all',
    channel: '',
    perPage: PER_PAGE,
  });
  const [page, setPage] = useState(1);
  const [labelFilter, setLabelFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [costFor, setCostFor] = useState<{
    id: string;
    no: string | null;
    companyId: string;
  } | null>(null);
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [picked, setPicked] = useState<{ scope: string; ids: Set<string> }>({
    scope: '',
    ids: new Set(),
  });
  const [confirm, setConfirm] = useState<Order[] | null>(null);
  const [labelFor, setLabelFor] = useState<Order[] | null>(null);
  const [busy, setBusy] = useState<{ kind: ActionKind; done: number; total: number } | null>(
    null,
  );
  const [report, setReport] = useState<{
    kind: ActionKind;
    result: BulkResult;
    links: { label: string; url: string }[];
  } | null>(null);
  const [activeIdx, setActiveIdx] = useState(-1);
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
    setConfirm(null);
    setLabelFor(null);
    setActiveIdx(-1);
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

  const clientFiltered = labelFilter !== 'all' || invoiceFilter !== 'all';
  const perPage = clientFiltered ? 100 : (filters.perPage ?? PER_PAGE);
  const list = useOrders({ ...filters, perPage, companyId, page });
  const qc = useQueryClient();
  const releaseHold = useMutation({
    mutationFn: (orderId: string) =>
      bff<{ data: { id: string; released: boolean } }>(
        `orders/${orderId}/release-invoice-hold`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      toast.success('Fatura durdurması kaldırıldı');
    },
    onError: (err) => toast.error(errorMessage(err)),
    // Also after an error: someone else may have released it already.
    onSettled: () => qc.invalidateQueries({ queryKey: orderKeys.orders }),
  });
  const session = useSession();
  const printed = usePrintedLabels();
  // Passive companies are not offered: their orders are not listed either.
  const companies = useCompanies({ page: 1, search: '', status: 'active', perPage: 100 });
  const companyName = new Map((companies.data?.data ?? []).map((c) => [c.id, c.legalName]));
  // The backend decides per company; this only hides a button a viewer cannot use.
  const perms = session.data?.user.permissions ?? [];
  const canWrite = perms.includes('*') || perms.includes('orders:write');
  const canInvoice = perms.includes('*') || perms.includes('einvoice:manage');
  const pendingInvoices = usePendingInvoices(companyId || null, canInvoice);
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / perPage));
  // Tab and card counts: one-row queries, only meta.total is used.
  const useCount = (status: OrderListParams['status']) =>
    useOrders({
      page: 1,
      perPage: 1,
      search: '',
      status,
      companyId,
      channel: filters.channel,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
    }).data?.meta.total;
  const cAll = useCount('all');
  const cPicking = useCount('picking');
  const cShipped = useCount('shipped');
  const cDelivered = useCount('delivered');
  const cCancelled = useCount('cancelled');
  const counts: Record<string, number | undefined> = {
    all: cAll,
    picking: cPicking,
    shipped: cShipped,
    delivered: cDelivered,
    cancelled: cCancelled,
    invoicePending: pendingInvoices.state === 'ok' ? pendingInvoices.value : undefined,
  };
  const visibleCards = STAT_CARDS.filter(
    (c) => c.key !== 'invoicePending' || pendingInvoices.state !== 'hidden',
  );
  // Label and invoice state are not server filters: they narrow the loaded page only.
  const rows = useMemo(
    () =>
      (list.data?.data ?? []).filter(
        (o) =>
          (labelFilter === 'all' || (labelFilter === 'yes') === printed.has(o.id)) &&
          (invoiceFilter === 'all' || (invoiceFilter === 'yes') === hasInvoice(o)),
      ),
    [list.data, labelFilter, invoiceFilter, printed],
  );
  const filtered =
    labelFilter !== 'all' ||
    invoiceFilter !== 'all' ||
    !!filters.dateFrom ||
    !!filters.dateTo ||
    filters.search !== '' ||
    filters.status !== 'all' ||
    (!companyLocked && companyId !== '') ||
    filters.channel !== '';

  // A selection never outlives the page or filter it was made on.
  const scope = `${page}|${companyId}|${JSON.stringify(filters)}|${labelFilter}|${invoiceFilter}`;
  const selected = useMemo(
    () => (picked.scope === scope ? picked.ids : new Set<string>()),
    [picked, scope],
  );
  const setSelected = (next: Set<string>) => setPicked({ scope, ids: next });

  const chosen = rows.filter((o) => selected.has(o.id));
  const allOnPage = rows.length > 0 && chosen.length === rows.length;
  const someOnPage = chosen.length > 0 && !allOnPage;
  const toggle = (id: string, on: boolean) => {
    const n = new Set(selected);
    if (on) n.add(id);
    else n.delete(id);
    setSelected(n);
  };
  const toggleAll = (on: boolean) => setSelected(on ? new Set(rows.map((o) => o.id)) : new Set());

  const run = async (kind: ActionKind, orders: Order[]) => {
    const eligible =
      kind === 'cargo'
        ? orders.filter(canCargoLabel)
        : kind === 'download'
          ? orders.filter(
              (o) => o.status === 'invoiced' || o.status === 'shipped' || o.status === 'delivered',
            )
          : orders.filter(canIssueInvoice);
    const skipped = orders.length - eligible.length;
    if (eligible.length === 0) {
      toast.error(
        kind === 'cargo'
          ? 'Seçili siparişlerde indirilebilir kargo etiketi yok (yalnız takip numaralı Trendyol siparişleri).'
          : kind === 'invoice'
            ? 'Seçili siparişlerde faturası kesilebilecek sipariş yok (durdurulmuş veya zaten kesilmiş).'
            : 'Seçili siparişlerde indirilecek kesilmiş fatura yok.',
      );
      return;
    }
    setBusy({ kind, done: 0, total: eligible.length });
    // Invoice PDFs are shown as links: a popup opened after an await is blocked by browsers.
    const links: { label: string; url: string }[] = [];
    const fn =
      kind === 'invoice'
        ? issueInvoice
        : kind === 'cargo'
          ? saveCargoLabel
          : async (o: Order) => {
              links.push({ label: orderLabel(o), url: await invoicePdfUrl(o) });
            };
    const result = await runSequential(eligible, fn, (done, t) =>
      setBusy({ kind, done, total: t }),
    );
    setBusy(null);
    setConfirm(null);
    if (skipped > 0) {
      result.failed.push({
        label: `${skipped} sipariş`,
        message: 'Bu işlem için uygun değil, atlandı.',
      });
    }
    if (result.failed.length === 0 && orders.length === 1 && kind !== 'download') {
      toast.success(`1 ${ACTION_TEXT[kind].done}.`);
    } else {
      setReport({ kind, result, links });
    }
    // A refused invoice may mean the order was held meanwhile: show the current state.
    if (result.ok > 0 || kind === 'invoice') void list.refetch();
  };

  // Invoices go to GİB and cannot be undone: always ask first.
  const ask = (kind: ActionKind, orders: Order[]) =>
    kind === 'invoice' ? setConfirm(orders) : void run(kind, orders);

  // Keyboard shortcuts (J/K move, Space selects, E label, F invoice, Enter detail).
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        el?.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]')
      )
        return;
      const key = e.key.toLowerCase();
      if (key === 'j') setActiveIdx((i) => Math.min(rows.length - 1, i + 1));
      else if (key === 'k') setActiveIdx((i) => Math.max(0, i - 1));
      else {
        const row = rows[activeIdx];
        if (!row) return;
        if (key === ' ') {
          e.preventDefault();
          toggle(row.id, !selected.has(row.id));
        } else if (key === 'enter') router.push(`/orders/${row.id}`);
        else if (key === 'e' && canWrite && busy === null) ask('cargo', [row]);
        else if (key === 'f' && canWrite && busy === null && canIssueInvoice(row)) ask('invoice', [row]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const menu = (o: Order) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="size-9"
          aria-label={`${orderLabel(o)} işlemleri`}
          disabled={busy !== null}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem asChild>
          <Link href={`/orders/${o.id}`}>
            <FileText className="size-4" aria-hidden /> Siparişi aç
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {canWrite && (
          <DropdownMenuItem
            disabled={!canIssueInvoice(o)}
            onSelect={() => ask('invoice', [o])}
          >
            <Receipt className="size-4" aria-hidden /> Fatura kes
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => ask('download', [o])}>
          <FileDown className="size-4" aria-hidden /> Fatura indir
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canCargoLabel(o)} onSelect={() => ask('cargo', [o])}>
          <Truck className="size-4" aria-hidden /> Kargo etiketi indir
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canPrintLabel(o)} onSelect={() => setLabelFor([o])}>
          <Printer className="size-4" aria-hidden /> Kargo etiketi oluştur
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const rowActions = (o: Order) => {
    const printedNow = printed.has(o.id);
    const invoiced = hasInvoice(o);
    const iconBtn = 'size-9 border';
    return (
      <div className="flex items-center justify-start gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          className={cn(iconBtn, printedNow ? OK_CLS : NO_CLS)}
          disabled={busy !== null || !canPrintLabel(o)}
          title={printedNow ? 'Etiket yazdırıldı (tekrar yazdır)' : 'Etiket yazdırılmadı (yazdır)'}
          aria-label={`${orderLabel(o)} kargo etiketi yazdır`}
          onClick={() => setLabelFor([o])}
        >
          <Printer className="size-4" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={cn(iconBtn, invoiced ? OK_CLS : NO_CLS)}
          disabled={busy !== null || (!invoiced && !(canWrite && canIssueInvoice(o)))}
          title={
            invoiced
              ? 'Fatura oluşturuldu (bağlantıyı aç)'
              : o.invoiceHoldAt
                ? `Fatura durduruldu${o.invoiceHoldNote ? `: ${o.invoiceHoldNote}` : ''}`
                : 'Fatura oluşturulmadı (kes)'
          }
          aria-label={`${orderLabel(o)} ${invoiced ? 'faturayı aç' : 'fatura kes'}`}
          onClick={() => ask(invoiced ? 'download' : 'invoice', [o])}
        >
          <FileText className="size-4" aria-hidden />
        </Button>
        <Button asChild variant="ghost" size="sm" className={cn(iconBtn, 'text-muted-foreground')}>
          <Link href={`/orders/${o.id}`} aria-label={`${orderLabel(o)} siparişi aç`}>
            <Eye className="size-4" aria-hidden />
          </Link>
        </Button>
        {menu(o)}
      </div>
    );
  };

  const invoiceHoldBlock = (o: Order) => {
    if (!o.invoiceHoldAt) return null;
    const releasing = releaseHold.isPending && releaseHold.variables === o.id;
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <span
          title={o.invoiceHoldNote ?? undefined}
          className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-amber-800 ring-1 ring-amber-200"
        >
          Fatura durduruldu
        </span>
        {canWrite && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={releasing}
            onClick={(e) => {
              e.stopPropagation();
              releaseHold.mutate(o.id);
            }}
          >
            {releasing ? 'Kaldırılıyor…' : 'Durdurmayı kaldır'}
          </Button>
        )}
      </div>
    );
  };

  const suggestedCarrierBadge = (o: Order) => {
    // Once shipped or invoiced the carrier can no longer be changed.
    if (!o.suggestedCarrier || !['created', 'picking'].includes(o.status)) return null;
    return (
      <div className="mt-1.5">
        <span
          title={o.suggestedCarrierNote ?? undefined}
          className="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-sky-800 ring-1 ring-sky-200"
        >
          Kargo önerisi: {trendyolCarrierLabel(o.suggestedCarrier)}
        </span>
      </div>
    );
  };

  return (
    <>
      <PageHeader
        title="Siparişler"
        description="Pazaryeri ve manuel sipariş yönetimi"
        actions={
          <>
            <EconomicsBackfillButton />
            <Button asChild variant="outline" size="sm">
              <Link href="/orders?bulk=label">
                <Printer className="size-4" aria-hidden />
                Toplu Etiket
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/orders?bulk=invoice">
                <FileText className="size-4" aria-hidden />
                Toplu Fatura
              </Link>
            </Button>
            {canWrite && (
              <Button asChild variant="brand" size="sm">
                <Link href="/orders/new">
                  <Plus className="size-4" aria-hidden />
                  Elle Sipariş
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div
        aria-label="Klavye kısayolları"
        className="mb-4 hidden flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-900 px-4 py-2 text-xs text-slate-300 md:flex"
      >
        {[
          ['J/K', 'Satır Gez'],
          ['Space', 'Seç'],
          ['E', 'Etiket'],
          ['F', 'e-Fatura'],
          ['Enter', 'Detay'],
        ].map(([k, t]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <kbd className="rounded bg-slate-700 px-1.5 py-0.5 font-mono text-xs text-white">{k}</kbd>
            {t}
          </span>
        ))}
      </div>

      <div
        className={cn(
          'mb-6 grid grid-cols-2 gap-2.5 sm:gap-4',
          visibleCards.length === 3 ? 'xl:grid-cols-3' : 'xl:grid-cols-4',
        )}
      >
        {visibleCards.map((c) => {
          const inner = (
            <>
              <div className="min-w-0">
                <p className="truncate text-xs text-muted-foreground sm:text-sm">{c.title}</p>
                <p className="mt-0.5 text-xl font-semibold text-brand-navy tabular-nums sm:mt-1 sm:text-2xl">
                  {counts[c.key] ?? '—'}
                </p>
                <span className={cn('mt-1.5 inline-block truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium sm:mt-2 sm:px-2 sm:text-xs', c.chip)}>
                  {c.hint}
                </span>
              </div>
              <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full sm:size-11', c.icon)}>
                <c.Icon className="size-4 sm:size-5" aria-hidden />
              </span>
            </>
          );
          if ('href' in c) {
            return (
              <Link
                key={c.title}
                href={c.href}
                className="flex items-center justify-between gap-2 saas-card p-3 shadow-xs transition-colors hover:border-brand-orange/60 sm:p-5"
              >
                {inner}
              </Link>
            );
          }
          return (
            <div key={c.title} className="flex items-center justify-between gap-2 saas-card p-3 shadow-xs sm:p-5">
              {inner}
            </div>
          );
        })}
      </div>

      <div className="overflow-hidden saas-card">
        <div role="tablist" aria-label="Sipariş durumu" className="flex gap-6 overflow-x-auto border-b px-5">
          {TABS.map((t) => {
            const on = filters.status === t.status;
            return (
              <button
                key={t.status}
                role="tab"
                aria-selected={on}
                type="button"
                onClick={() => set('status', t.status)}
                className={cn(
                  '-mb-px whitespace-nowrap border-b-2 py-3 text-sm font-medium transition-colors',
                  on
                    ? 'border-brand-orange text-brand-orange'
                    : 'border-transparent text-muted-foreground hover:text-brand-navy',
                )}
              >
                {t.label} ({counts[t.key] ?? '…'})
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 border-b p-4">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Sipariş no ara..."
              aria-label="Sipariş ara"
              className="h-10 bg-background pl-9"
            />
          </div>
          <DateFilter
            from={filters.dateFrom ?? ''}
            to={filters.dateTo ?? ''}
            onChange={(from, to) => {
              setFilters((f) => ({ ...f, dateFrom: from, dateTo: to }));
              setPage(1);
            }}
          />
          <FilterIcon
            Icon={Building2}
            label="Tüm firmalar"
            value={companyId}
            disabled={companyLocked}
            disabledTitle={LOCKED_COMPANY_TITLE}
            onChange={(v) => {
              setCompanyId(v);
              setPage(1);
            }}
            options={[
              ['', 'Tüm firmalar'],
              ...(companies.data?.data ?? []).map((c): [string, string] => [c.id, c.legalName]),
            ]}
          />
          <FilterIcon
            Icon={Store}
            label="Tüm kanallar"
            value={filters.channel}
            onChange={(v) => set('channel', v)}
            options={[
              ['', 'Tüm kanallar'],
              ['trendyol', 'Trendyol'],
              ['manual', 'Elle'],
            ]}
          />
          <FilterIcon
            Icon={Truck}
            label="Kargo"
            value={labelFilter}
            onChange={(v) => {
              setLabelFilter(v as 'all' | 'yes' | 'no');
              setPage(1);
            }}
            options={[
              ['all', 'Kargo: tümü'],
              ['yes', 'Kargolandı (etiket yazdırıldı)'],
              ['no', 'Kargolanmadı (etiket yazdırılmadı)'],
            ]}
            neutral="all"
          />
          <FilterIcon
            Icon={FileText}
            label="Fatura"
            value={invoiceFilter}
            onChange={(v) => {
              setInvoiceFilter(v as 'all' | 'yes' | 'no');
              setPage(1);
            }}
            options={[
              ['all', 'Fatura: tümü'],
              ['yes', 'Fatura kesildi'],
              ['no', 'Fatura kesilmedi'],
            ]}
            neutral="all"
          />
          <Button
            variant="outline"
            size="sm"
            className="h-10 shrink-0 gap-1.5 px-3 font-normal"
            disabled={rows.length === 0}
            title="Dışa Aktar"
            aria-label="Dışa Aktar"
            onClick={() => exportCsv(rows, companyName)}
          >
            <Download className="size-4" aria-hidden />
            <span className="hidden lg:inline">Dışa Aktar</span>
          </Button>
        </div>

        {clientFiltered && (
          <p
            role="status"
            className="border-b bg-amber-50/80 px-4 py-2 text-xs font-medium text-amber-900"
          >
            Yalnız bu sayfadaki kayıtlar süzülür (sayfa başına en çok 100 kayıt).
          </p>
        )}

        {bulk && (
          <div className="flex flex-wrap items-center gap-3 border-b bg-brand-orange/10 px-4 py-2.5 text-sm">
            <span className="font-medium text-brand-navy">{bulk.title}:</span>
            <span className="text-muted-foreground">{bulk.text}</span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => setSelected(new Set(rows.filter(bulk.eligible).map((o) => o.id)))}
            >
              Sayfadaki uygun siparişleri seç ({rows.filter(bulk.eligible).length})
            </Button>
          </div>
        )}

        {chosen.length > 0 && (
          <div
            role="toolbar"
            aria-label="Toplu işlemler"
            className="flex flex-wrap items-center gap-2 border-b bg-brand-navy px-4 py-2.5 text-white"
          >
            <span className="mr-2 text-sm font-medium">{chosen.length} sipariş seçili</span>
            {canWrite && (
              <Button
                size="sm"
                variant="brand"
                disabled={busy !== null}
                onClick={() => ask('invoice', chosen)}
              >
                <Receipt className="size-4" aria-hidden /> Toplu fatura kes
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={busy !== null}
              onClick={() => ask('download', chosen)}
            >
              <FileDown className="size-4" aria-hidden /> Toplu fatura indir
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy !== null}
              onClick={() => ask('cargo', chosen)}
            >
              <Truck className="size-4" aria-hidden /> Toplu kargo etiketi
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy !== null}
              onClick={() => {
                const printable = chosen.filter(canPrintLabel);
                if (printable.length === 0) {
                  toast.error('Seçili siparişlerde kargo takip numarası yok; etiket oluşturulamaz.');
                  return;
                }
                setLabelFor(printable);
              }}
            >
              <Printer className="size-4" aria-hidden /> Etiket oluştur / yazdır
            </Button>
            {canWrite && (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy !== null}
                onClick={() => {
                  void sendToPack(chosen.map((o) => o.id))
                    .then((r) => {
                      toast.success(sendToPackMessage(r));
                      void list.refetch();
                    })
                    .catch((e: unknown) => toast.error(errorMessage(e)));
                }}
              >
                <PackageCheck className="size-4" aria-hidden /> Paketlemeye gönder
              </Button>
            )}
            {busy && (
              <span className="text-sm" role="status">
                {ACTION_TEXT[busy.kind].title}: {busy.done}/{busy.total}
              </span>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-white hover:bg-white/10 hover:text-white"
              onClick={() => setSelected(new Set())}
              aria-label="Seçimi temizle"
            >
              <X className="size-4" aria-hidden /> Temizle
            </Button>
          </div>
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
            <ShoppingCart className="mx-auto size-10 text-brand-orange" aria-hidden />
            <p className="mt-3 font-medium text-brand-navy">
              {filtered ? 'Sonuç bulunamadı' : 'Henüz sipariş yok'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filtered
                ? 'Arama veya filtreleri değiştirmeyi deneyin.'
                : 'Pazaryeri siparişleri entegrasyon bağlandığında burada görünür.'}
            </p>
          </div>
        ) : (
          <>
            <Table className="ops-table hidden md:table">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="w-10 pl-4">
                    <Checkbox
                      aria-label="Sayfadaki tüm siparişleri seç"
                      checked={allOnPage ? true : someOnPage ? 'indeterminate' : false}
                      onCheckedChange={(v) => toggleAll(v === true)}
                    />
                  </TableHead>
                  <TableHead className="border-l px-4 text-left">Sipariş &amp; Tarih</TableHead>
                  <TableHead className="border-l px-4 text-left">Kanal &amp; Firma</TableHead>
                  <TableHead className="w-36 border-l px-4 text-left">Tutar</TableHead>
                  <TableHead className="w-32 border-l px-4 text-left">Net kâr</TableHead>
                  <TableHead className="w-40 border-l px-4 text-left">Durum</TableHead>
                  <TableHead className="w-52 border-l px-4 text-left">İşlemler</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o) => (
                  <TableRow
                    key={o.id}
                    data-state={selected.has(o.id) ? 'selected' : undefined}
                    className={rows[activeIdx]?.id === o.id ? 'kbd-active-row' : undefined}
                    onClick={() => setActiveIdx(rows.findIndex((r) => r.id === o.id))}
                  >
                    <TableCell className="pl-4">
                      <Checkbox
                        aria-label={`${orderLabel(o)} seç`}
                        checked={selected.has(o.id)}
                        onCheckedChange={(v) => toggle(o.id, v === true)}
                      />
                    </TableCell>
                    <TableCell className="border-l px-4 text-left">
                      <Link
                        href={`/orders/${o.id}`}
                        className="font-semibold text-brand-navy hover:underline"
                      >
                        {orderLabel(o)}
                      </Link>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(o.orderedAt)}
                      </p>
                    </TableCell>
                    <TableCell className="border-l px-4 text-left">
                      <MarketplaceBadge channel={o.channel} showName />
                      <p className="max-w-56 truncate text-sm uppercase">
                        {companyName.get(o.companyId) ?? '—'}
                      </p>
                    </TableCell>
                    <TableCell className="border-l px-4 text-left font-semibold tabular-nums">
                      {formatAmount(o.total, o.currency)}
                    </TableCell>
                    <TableCell className="border-l px-4 text-left tabular-nums">
                      <button
                        type="button"
                        onClick={() =>
                          setCostFor({ id: o.id, no: o.externalOrderNo, companyId: o.companyId })
                        }
                        aria-label="Maliyet dökümünü aç"
                        className="rounded text-left hover:underline focus-visible:ring-2 focus-visible:ring-[var(--accent-orange)] focus-visible:outline-none"
                      >
                        {o.netProfit === null ? (
                          <span className="text-muted-foreground" title="Hesaplanmadı veya alış maliyeti eksik; dökümü açmak için tıkla">
                            —
                          </span>
                        ) : (
                          <>
                            <span
                              className={`font-semibold ${Number(o.netProfit) < 0 ? 'text-red-600' : 'text-emerald-700'}`}
                            >
                              {formatAmount(o.netProfit, o.currency)}
                            </span>
                            {o.profitMargin !== null && (
                              <span className="block text-xs text-muted-foreground">
                                {formatPercent(o.profitMargin)}
                              </span>
                            )}
                          </>
                        )}
                      </button>
                    </TableCell>
                    <TableCell className="border-l px-4 text-left">
                      <OrderStatusBadge status={o.status} />
                      {invoiceHoldBlock(o)}
                      {suggestedCarrierBadge(o)}
                    </TableCell>
                    <TableCell className="border-l px-4">{rowActions(o)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <ul className="divide-y md:hidden">
              {rows.map((o) => (
                <li key={o.id} className="flex items-start gap-3 p-4">
                  <Checkbox
                    className="mt-1"
                    aria-label={`${orderLabel(o)} seç`}
                    checked={selected.has(o.id)}
                    onCheckedChange={(v) => toggle(o.id, v === true)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <Link
                        href={`/orders/${o.id}`}
                        className="font-medium break-all text-brand-navy"
                      >
                        {orderLabel(o)}
                      </Link>
                      <OrderStatusBadge status={o.status} />
                    </div>
                    {invoiceHoldBlock(o)}
                    {suggestedCarrierBadge(o)}
                    <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                      <MarketplaceBadge channel={o.channel} className="mr-1 align-middle" /> {formatDateTime(o.orderedAt)}
                    </p>
                    <p className="mt-0.5 flex justify-between gap-3 text-sm">
                      <span className="truncate text-muted-foreground">
                        {companyName.get(o.companyId) ?? '—'}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatAmount(o.total, o.currency)}
                      </span>
                    </p>
                    <div className="mt-2 flex justify-end">{rowActions(o)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              Gösterilen: {(page - 1) * perPage + 1}-{Math.min(page * perPage, total)} / {total}{' '}
              sipariş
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

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && busy === null && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm?.length} sipariş için fatura kesilsin mi?</DialogTitle>
            <DialogDescription>
              Faturalar entegratör üzerinden GİB&apos;e gönderilir ve geri alınamaz. Faturası zaten
              kesilmiş veya önceden taslağı açılmış siparişler hata olarak raporlanır; taslağı
              Faturalar sayfasından kesebilirsiniz.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy !== null} onClick={() => setConfirm(null)}>
              Vazgeç
            </Button>
            <Button
              variant="brand"
              disabled={busy !== null}
              onClick={() => confirm && void run('invoice', confirm)}
            >
              {busy ? `${busy.done}/${busy.total}` : 'Faturaları kes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={report !== null} onOpenChange={(o) => !o && setReport(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{report && ACTION_TEXT[report.kind].title} sonucu</DialogTitle>
            <DialogDescription>
              {report?.result.ok} başarılı, {report?.result.failed.length} sorunlu.
            </DialogDescription>
          </DialogHeader>
          {report && report.links.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
              {report.links.map((l) => (
                <li key={l.url} className="flex items-center justify-between rounded-md bg-muted px-3 py-2">
                  <span className="font-medium">{l.label}</span>
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-navy underline"
                  >
                    Faturayı aç
                  </a>
                </li>
              ))}
            </ul>
          )}
          {report && report.result.failed.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
              {report.result.failed.map((f, i) => (
                <li key={i} className="rounded-md bg-red-50 px-3 py-2 text-red-800">
                  <span className="font-medium">{f.label}:</span> {f.message}
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button onClick={() => setReport(null)}>Tamam</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <LabelPrintDialog orders={labelFor} onClose={() => setLabelFor(null)} />
      <LandedCostDrawer
        orderId={costFor?.id ?? null}
        orderNo={costFor?.no ?? null}
        companyId={costFor?.companyId}
        onClose={() => setCostFor(null)}
      />
    </>
  );
}
