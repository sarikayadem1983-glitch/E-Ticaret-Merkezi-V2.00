'use client';

import { ChevronLeft, ChevronRight, FileCheck2, FileText, Search, Settings } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/catalog/common';
import { InvoiceStateBadge } from '@/components/e-invoice/common';
import { OrderStatusBadge } from '@/components/orders/common';
import { ExpenseDialog } from '@/components/e-invoice/expense-dialog';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { useCreateDraft, useEInvoices, usePendingOrders } from '@/hooks/e-invoice';
import { useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { ApiError, errorMessage } from '@/lib/api';
import { INVOICE_FILTERS, PROFILE_LABEL } from '@/lib/e-invoice';
import { formatAmount } from '@/lib/money';
import { channelName, formatDateTime } from '@/lib/orders';
import { cn } from '@/lib/utils';

const PER_PAGE = 20;
type Tab = 'pending' | 'invoices';

function Pager({
  total,
  page,
  noun,
  onPage,
}: {
  total: number;
  page: number;
  noun: string;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
      <span className="text-muted-foreground">
        {total} {noun} · Sayfa {page}/{pages}
      </span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          className="size-10"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Önceki sayfa"
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="size-10"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label="Sonraki sayfa"
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function ListState({
  query,
  empty,
  children,
}: {
  query: { isError: boolean; error: unknown; isLoading: boolean };
  empty: { show: boolean; title: string; text: string };
  children: React.ReactNode;
}) {
  if (query.isError) {
    const forbidden = query.error instanceof ApiError && query.error.status === 403;
    return (
      <Alert variant="destructive" className="m-4 w-auto">
        <AlertDescription>
          {forbidden
            ? 'Faturaları yalnızca mağaza sahibi ve Admin yönetebilir.'
            : errorMessage(query.error)}
        </AlertDescription>
      </Alert>
    );
  }
  if (query.isLoading) {
    return (
      <div className="space-y-3 p-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }
  if (empty.show) {
    return (
      <div className="px-4 py-16 text-center">
        <FileText className="mx-auto size-10 text-brand-orange" aria-hidden />
        <p className="mt-3 font-medium text-brand-navy">{empty.title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{empty.text}</p>
      </div>
    );
  }
  return <>{children}</>;
}

/** Orders of the company without a (not cancelled) invoice; one click makes a draft. */
function PendingOrders({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState('');
  const [page, setPage] = useState(1);
  const create = useCreateDraft();

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(input.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [input]);

  const list = usePendingOrders(companyId, { page, perPage: PER_PAGE, search, channel });
  const rows = list.data?.data ?? [];

  const draft = (orderId: string) =>
    create.mutate(
      { orderId },
      {
        onSuccess: (res) => {
          toast.success('Fatura taslağı oluşturuldu');
          router.push(`/e-invoices/${res.data.id}`);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <>
      <div className="grid gap-3 border-b p-4 sm:grid-cols-2">
        <div className="relative">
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
            className="h-10 pl-9"
          />
        </div>
        <NativeSelect
          aria-label="Kanal"
          value={channel}
          onChange={(e) => {
            setChannel(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Tüm kanallar</option>
          <option value="trendyol">Trendyol</option>
          <option value="manual">Elle</option>
        </NativeSelect>
      </div>
      <ListState
        query={list}
        empty={{
          show: rows.length === 0,
          title: search || channel ? 'Sonuç bulunamadı' : 'Faturası kesilmemiş sipariş yok',
          text: 'İptal edilen ve tedarik edilemeyen siparişler listelenmez.',
        }}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Tarih</TableHead>
              <TableHead>Sipariş</TableHead>
              <TableHead className="hidden sm:table-cell">Kanal</TableHead>
              <TableHead className="text-right">Tutar</TableHead>
              <TableHead className="hidden md:table-cell">Durum</TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">İşlem</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((o) => (
              <TableRow key={o.id}>
                <TableCell className="pl-4 whitespace-nowrap tabular-nums">
                  {formatDateTime(o.orderedAt)}
                </TableCell>
                <TableCell className="font-medium">
                  <Link href={`/orders/${o.id}`} className="hover:underline">
                    {o.externalOrderNo ?? `#${o.id.slice(0, 8)}`}
                  </Link>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{channelName(o.channel)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatAmount(o.total, o.currency)}
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <OrderStatusBadge status={o.status} />
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <Button
                    size="sm"
                    variant="brand"
                    disabled={create.isPending}
                    onClick={() => draft(o.id)}
                  >
                    Taslak oluştur
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ListState>
      <Pager total={list.data?.meta.total ?? 0} page={page} noun="sipariş" onPage={setPage} />
    </>
  );
}

/** All invoices of the company: drafts, issued, unknown outcome, cancelled. */
/** EFT-05: the month's sent and cancelled invoices as a spreadsheet. */
function MonthlyExport({ companyId }: { companyId: string }) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  return (
    <div className="flex flex-wrap items-center gap-3 border-b p-4">
      <Input
        type="month"
        aria-label="Muhasebe dökümü ayı"
        value={month}
        onChange={(e) => setMonth(e.target.value)}
        className="h-10 w-44"
      />
      {month && (
        <a
          className="inline-flex h-10 items-center rounded-md border px-3 text-sm hover:bg-muted"
          href={`/api/bff/companies/${companyId}/e-invoices/export?month=${month}`}
        >
          Muhasebe dökümü (Excel)
        </a>
      )}
    </div>
  );
}

function Invoices({ companyId }: { companyId: string }) {
  const [filter, setFilter] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const list = useEInvoices(companyId, { page, perPage: PER_PAGE, filter, from, to });
  const rows = list.data?.data ?? [];

  return (
    <>
      <MonthlyExport companyId={companyId} />
      <div className="grid gap-3 border-b p-4 sm:grid-cols-3">
        <NativeSelect
          aria-label="Fatura durumu"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(1);
          }}
        >
          {Object.entries(INVOICE_FILTERS).map(([v, f]) => (
            <option key={v} value={v}>
              {f.label}
            </option>
          ))}
        </NativeSelect>
        <Input
          type="date"
          aria-label="Başlangıç tarihi"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            setPage(1);
          }}
          className="h-10"
        />
        <Input
          type="date"
          aria-label="Bitiş tarihi"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            setPage(1);
          }}
          className="h-10"
        />
      </div>
      <ListState
        query={list}
        empty={{
          show: rows.length === 0,
          title: filter !== 'all' || from || to ? 'Sonuç bulunamadı' : 'Henüz fatura yok',
          text: '“Faturası kesilmemiş” sekmesinden siparişe taslak oluşturun.',
        }}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Oluşturma</TableHead>
              <TableHead>Tür</TableHead>
              <TableHead className="hidden md:table-cell">Fatura no</TableHead>
              <TableHead className="text-right">Tutar</TableHead>
              <TableHead className="pr-4">Durum</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="pl-4 whitespace-nowrap tabular-nums">
                  <Link href={`/e-invoices/${i.id}`} className="font-medium hover:underline">
                    {formatDateTime(i.createdAt)}
                  </Link>
                </TableCell>
                <TableCell>
                  {PROFILE_LABEL[i.profile] ?? i.profile}
                  {i.issueMode === 'test' && (
                    <span className="ml-1 text-xs text-muted-foreground">(test)</span>
                  )}
                </TableCell>
                <TableCell className="hidden font-mono text-xs md:table-cell">
                  {i.providerInvoiceId ?? '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatAmount(i.totals.gross, i.currency)}
                </TableCell>
                <TableCell className="pr-4">
                  <InvoiceStateBadge invoice={i} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ListState>
      <Pager total={list.data?.meta.total ?? 0} page={page} noun="fatura" onPage={setPage} />
    </>
  );
}

function EInvoicesView() {
  const params = useSearchParams();
  const router = useRouter();
  const { companyId: globalCompanyId, locked: companyLocked } = useCompanyFilter();
  const companies = useCompanies({ page: 1, search: '', status: 'all', perPage: 100 });
  const list = companies.data?.data ?? [];
  const requested = params.get('company') ?? '';
  const companyId = companyLocked
    ? globalCompanyId
    : list.some((c) => c.id === requested)
      ? requested
      : (list[0]?.id ?? '');
  const tab: Tab = params.get('tab') === 'invoices' ? 'invoices' : 'pending';

  const go = (next: { company?: string; tab?: Tab }) => {
    const q = new URLSearchParams({
      company: companyLocked ? companyId : (next.company ?? companyId),
      tab: next.tab ?? tab,
    });
    router.replace(`/e-invoices?${q}`);
  };

  return (
    <>
      <PageHeader
        title="e-Fatura"
        description="Faturası kesilmemiş siparişler, taslaklar ve kesilen faturalar"
        actions={
          <>
            <ExpenseDialog />
            {companyId && (
            <Button asChild variant="outline">
              <Link href={`/companies/${companyId}/e-invoice`}>
                <Settings className="size-4" aria-hidden />
                Entegratör ayarları
              </Link>
            </Button>
            )}
          </>
        }
      />
      {companies.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(companies.error)}</AlertDescription>
        </Alert>
      ) : companies.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : list.length === 0 ? (
        <Alert>
          <AlertDescription>Fatura kesmek için önce bir firma ekleyin.</AlertDescription>
        </Alert>
      ) : (
        <div className="saas-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div role="tablist" aria-label="e-Fatura görünümü" className="flex gap-1">
              {(
                [
                  ['pending', 'Faturası kesilmemiş', FileText],
                  ['invoices', 'Faturalar', FileCheck2],
                ] as const
              ).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  onClick={() => go({ tab: value })}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                    tab === value
                      ? 'bg-brand-navy text-white'
                      : 'text-muted-foreground hover:bg-muted',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {label}
                </button>
              ))}
            </div>
            {list.length > 1 && (
              <NativeSelect
                aria-label="Firma"
                value={companyId}
                disabled={companyLocked}
                title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
                onChange={(e) => go({ company: e.target.value })}
                className="sm:w-64"
              >
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>
          {tab === 'pending' ? (
            <PendingOrders key={companyId} companyId={companyId} />
          ) : (
            <Invoices key={companyId} companyId={companyId} />
          )}
        </div>
      )}
    </>
  );
}

export default function EInvoicesPage() {
  return (
    <Suspense>
      <EInvoicesView />
    </Suspense>
  );
}
