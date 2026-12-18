'use client';

import {
  ChevronLeft,
  ChevronRight,
  FileDown,
  FileText,
  MoreHorizontal,
  Package,
  Plus,
  Printer,
  Receipt,
  Search,
  ShoppingCart,
  Truck,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { OrderStatusBadge } from '@/components/orders/common';
import { LabelPrintDialog } from '@/components/orders/label-print-dialog';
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
import { type OrderListParams, useOrders } from '@/hooks/orders';
import { useCompanies, useSession } from '@/hooks/queries';
import { errorMessage } from '@/lib/api';
import { formatAmount } from '@/lib/money';
import { canPrintLabel } from '@/lib/shipping-label';
import {
  type BulkResult,
  canCargoLabel,
  canIssueInvoice,
  invoicePdfUrl,
  issueInvoice,
  orderLabel,
  runSequential,
  saveCargoLabel,
} from '@/lib/order-actions';
import { channelName, formatDateTime, ORDER_STATUS_LABEL } from '@/lib/orders';
import type { Order } from '@/lib/types';
import { cn } from '@/lib/utils';

const PER_PAGE = 20;

type ActionKind = 'invoice' | 'cargo' | 'download';

const ACTION_TEXT: Record<ActionKind, { title: string; done: string }> = {
  invoice: { title: 'Fatura kes', done: 'fatura kesildi' },
  cargo: { title: 'Kargo etiketi', done: 'etiket indirildi' },
  download: { title: 'Fatura indir', done: 'fatura bağlantısı alındı' },
};

const CHANNEL_STYLE: Record<string, string> = {
  trendyol: 'bg-orange-50 text-orange-700 ring-orange-200',
  hepsiburada: 'bg-amber-50 text-amber-800 ring-amber-200',
  manual: 'bg-slate-50 text-slate-700 ring-slate-200',
};

function ChannelBadge({ channel }: { channel: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1',
        CHANNEL_STYLE[channel] ?? CHANNEL_STYLE.manual,
      )}
    >
      {channelName(channel)}
    </span>
  );
}

export default function OrdersPage() {
  return (
    <Suspense>
      <OrdersView />
    </Suspense>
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
  const bulkParam = useSearchParams().get('bulk');
  const bulk = bulkParam === 'label' || bulkParam === 'invoice' ? BULK_HELP[bulkParam] : null;
  const [input, setInput] = useState('');
  const [filters, setFilters] = useState<Omit<OrderListParams, 'page'>>({
    search: '',
    status: 'all',
    companyId: '',
    channel: '',
    perPage: PER_PAGE,
  });
  const [page, setPage] = useState(1);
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

  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => ({ ...f, search: input.trim() }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [input]);

  const set = <K extends keyof typeof filters>(k: K, v: (typeof filters)[K]) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };

  const list = useOrders({ ...filters, page });
  const session = useSession();
  // Passive companies are not offered: their orders are not listed either.
  const companies = useCompanies({ page: 1, search: '', status: 'active', perPage: 100 });
  const companyName = new Map((companies.data?.data ?? []).map((c) => [c.id, c.legalName]));
  // The backend decides per company; this only hides a button a viewer cannot use.
  const perms = session.data?.user.permissions ?? [];
  const canWrite = perms.includes('*') || perms.includes('orders:write');
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const rows = useMemo(() => list.data?.data ?? [], [list.data]);
  const filtered =
    filters.search !== '' ||
    filters.status !== 'all' ||
    filters.companyId !== '' ||
    filters.channel !== '';

  // A selection never outlives the page or filter it was made on.
  const scope = `${page}|${JSON.stringify(filters)}`;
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
    if (result.ok > 0) void list.refetch();
  };

  // Invoices go to GİB and cannot be undone: always ask first.
  const ask = (kind: ActionKind, orders: Order[]) =>
    kind === 'invoice' ? setConfirm(orders) : void run(kind, orders);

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
          <DropdownMenuItem onSelect={() => ask('invoice', [o])}>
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

  return (
    <>
      <PageHeader
        title="Siparişler"
        description="Pazaryeri ve elle girilen siparişler"
        actions={
          canWrite && (
            <Button asChild variant="brand">
              <Link href="/orders/new">
                <Plus className="size-4" aria-hidden />
                Elle sipariş
              </Link>
            </Button>
          )
        }
      />

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <div className="grid gap-3 border-b bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Pazaryeri sipariş no"
              aria-label="Sipariş ara"
              className="h-10 bg-background pl-9"
            />
          </div>
          <NativeSelect
            aria-label="Durum"
            value={filters.status}
            onChange={(e) => set('status', e.target.value as OrderListParams['status'])}
          >
            <option value="all">Tüm durumlar</option>
            {Object.entries(ORDER_STATUS_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Firma"
            value={filters.companyId}
            onChange={(e) => set('companyId', e.target.value)}
          >
            <option value="">Tüm firmalar</option>
            {(companies.data?.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Kanal"
            value={filters.channel}
            onChange={(e) => set('channel', e.target.value)}
          >
            <option value="">Tüm kanallar</option>
            <option value="trendyol">Trendyol</option>
            <option value="manual">Elle</option>
          </NativeSelect>
        </div>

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
            <Table className="hidden md:table">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="w-10 pl-4">
                    <Checkbox
                      aria-label="Sayfadaki tüm siparişleri seç"
                      checked={allOnPage ? true : someOnPage ? 'indeterminate' : false}
                      onCheckedChange={(v) => toggleAll(v === true)}
                    />
                  </TableHead>
                  <TableHead>Tarih</TableHead>
                  <TableHead>Sipariş</TableHead>
                  <TableHead>Kanal</TableHead>
                  <TableHead>Firma</TableHead>
                  <TableHead className="text-right">Tutar</TableHead>
                  <TableHead>Durum</TableHead>
                  <TableHead className="w-12 pr-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o) => (
                  <TableRow key={o.id} data-state={selected.has(o.id) ? 'selected' : undefined}>
                    <TableCell className="pl-4">
                      <Checkbox
                        aria-label={`${orderLabel(o)} seç`}
                        checked={selected.has(o.id)}
                        onCheckedChange={(v) => toggle(o.id, v === true)}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatDateTime(o.orderedAt)}
                    </TableCell>
                    <TableCell className="font-medium">
                      <Link
                        href={`/orders/${o.id}`}
                        className="inline-flex items-center gap-2 text-brand-navy hover:underline"
                      >
                        <Package className="size-4 text-muted-foreground" aria-hidden />
                        {orderLabel(o)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <ChannelBadge channel={o.channel} />
                    </TableCell>
                    <TableCell className="max-w-56 truncate">
                      {companyName.get(o.companyId) ?? '—'}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatAmount(o.total, o.currency)}
                    </TableCell>
                    <TableCell>
                      <OrderStatusBadge status={o.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right">{menu(o)}</TableCell>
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
                  <Link href={`/orders/${o.id}`} className="block min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-medium break-all text-brand-navy">
                        {orderLabel(o)}
                      </span>
                      <OrderStatusBadge status={o.status} />
                    </div>
                    <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                      <ChannelBadge channel={o.channel} /> {formatDateTime(o.orderedAt)}
                    </p>
                    <p className="mt-0.5 flex justify-between gap-3 text-sm">
                      <span className="truncate text-muted-foreground">
                        {companyName.get(o.companyId) ?? '—'}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatAmount(o.total, o.currency)}
                      </span>
                    </p>
                  </Link>
                  {menu(o)}
                </li>
              ))}
            </ul>
          </>
        )}

        {total > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              {total} sipariş · Sayfa {page}/{pages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="size-10"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                aria-label="Önceki sayfa"
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="size-10"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
                aria-label="Sonraki sayfa"
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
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
    </>
  );
}
