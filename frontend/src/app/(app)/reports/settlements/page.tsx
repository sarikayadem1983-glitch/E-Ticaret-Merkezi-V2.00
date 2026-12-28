'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Scale,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { bff, errorMessage } from '@/lib/api';
import { formatAmount } from '@/lib/money';
import { channelName } from '@/lib/orders';
import { cn } from '@/lib/utils';

type ReconciliationStatus = 'matched' | 'underpaid' | 'overpaid' | 'unsettled';

interface OrderReconciliationRow {
  orderId: string;
  channel: string;
  externalOrderNo: string | null;
  orderStatus: string;
  orderedAt: string;
  currency: string;
  orderGross: string;
  commissionTotal: string;
  deductionTotal: string;
  expectedNet: string;
  paidNet: string;
  discrepancy: string;
  status: ReconciliationStatus;
  settlementCount: number;
}

interface UnmatchedSettlementRow {
  id: string;
  channel: string;
  externalSettlementId: string;
  externalOrderNo: string | null;
  transactionType: string;
  netAmount: string;
  currency: string;
  settledAt: string;
}

interface ReconciliationSummary {
  orderCount: number;
  matchedCount: number;
  underpaidCount: number;
  overpaidCount: number;
  unsettledCount: number;
  unmatchedSettlementCount: number;
  totalOrderGross: string;
  totalCommission: string;
  totalDeduction: string;
  totalExpectedNet: string;
  totalPaidNet: string;
  totalDiscrepancy: string;
  totalUnmatchedNet: string;
  totalAwaitingGross?: string;
}

interface ReconciliationResponse {
  data: {
    rows: OrderReconciliationRow[];
    unmatchedSettlements: UnmatchedSettlementRow[];
    summary: ReconciliationSummary;
  };
}

const STATUS_META: Record<
  ReconciliationStatus,
  { label: string; className: string }
> = {
  matched: {
    label: 'Mutabık',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  underpaid: {
    label: 'Eksik Ödeme',
    className: 'bg-red-50 text-red-700 border-red-200',
  },
  overpaid: {
    label: 'Fazla Ödeme',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  unsettled: {
    label: 'Hakediş bekleniyor',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

function day(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

function discrepancyTone(amount: string): string {
  const n = Number(amount);
  if (n < 0) return 'text-red-600 font-semibold';
  if (n > 0) return 'text-amber-700 font-semibold';
  return 'text-emerald-700 font-medium';
}

export default function SettlementsReconciliationPage() {
  const today = new Date();
  const [from, setFrom] = useState(
    day(new Date(today.getTime() - 29 * 86_400_000)),
  );
  const [to, setTo] = useState(day(today));
  const {
    companyId: selectedCompanyId,
    setCompanyId: setSelectedCompanyId,
    locked: companyLocked,
  } = useCompanyFilter();
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const [onlyDiscrepancies, setOnlyDiscrepancies] = useState(false);

  const companies = useCompanies({
    page: 1,
    search: '',
    status: 'all',
    perPage: 100,
  });
  const companyList = companies.data?.data ?? [];
  const activeCompanyId = selectedCompanyId || companyList[0]?.id || '';

  const params = new URLSearchParams();
  if (from) params.set('from', `${from}T00:00:00.000Z`);
  if (to) params.set('to', `${to}T23:59:59.999Z`);
  if (channel) params.set('channel', channel);
  if (status) params.set('status', status);
  if (onlyDiscrepancies) params.set('onlyDiscrepancies', 'true');

  const query = useQuery({
    queryKey: [
      'settlements',
      'reconciliation',
      activeCompanyId,
      Object.fromEntries(params),
    ],
    queryFn: () =>
      bff<ReconciliationResponse>(
        `companies/${activeCompanyId}/settlements/reconciliation?${params}`,
      ),
    placeholderData: keepPreviousData,
    enabled: activeCompanyId !== '',
  });

  const report = query.data?.data;
  const summary = report?.summary;
  const rows = report?.rows ?? [];
  const unmatched = report?.unmatchedSettlements ?? [];
  const settledCount = summary
    ? summary.matchedCount + summary.underpaidCount + summary.overpaidCount
    : 0;
  const hasAnySettlement = summary
    ? settledCount > 0 || summary.unmatchedSettlementCount > 0
    : false;
  const settledDiscrepancy = summary
    ? settledCount === 0
      ? '0.00'
      : summary.totalDiscrepancy
    : '0.00';

  return (
    <>
      <PageHeader
        title="Hakediş & Mutabakat Raporu"
        description="Pazaryeri sipariş tutarları (sipariş − komisyon − kesinti) ile gerçekleşen hakediş ödemelerinin kuruş düzeyinde karşılaştırması"
        actions={
          <Button asChild variant="outline" className="h-10">
            <Link href="/reports">
              <ArrowLeft className="size-4" aria-hidden />
              Raporlara dön
            </Link>
          </Button>
        }
      />

      {/* Filter Bar */}
      <div className="mb-6 saas-card p-4 shadow-xs">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label htmlFor="stl-company" className="text-xs">
              Firma
            </Label>
            <NativeSelect
              id="stl-company"
              value={activeCompanyId}
              disabled={companyLocked}
              title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
              onChange={(e) => setSelectedCompanyId(e.target.value)}
            >
              {companyList.length === 0 && (
                <option value="">Firma bulunamadı</option>
              )}
              {companyList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName}
                </option>
              ))}
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <Label htmlFor="stl-channel" className="text-xs">
              Kanal
            </Label>
            <NativeSelect
              id="stl-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            >
              <option value="">Tüm kanallar</option>
              <option value="trendyol">Trendyol</option>
              <option value="hepsiburada">Hepsiburada</option>
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <Label htmlFor="stl-status" className="text-xs">
              Mutabakat Durumu
            </Label>
            <NativeSelect
              id="stl-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">Tümü</option>
              <option value="underpaid">Eksik Ödeme</option>
              <option value="overpaid">Fazla Ödeme</option>
              <option value="unsettled">Hakediş bekleniyor</option>
              <option value="matched">Mutabık</option>
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <Label htmlFor="stl-from" className="text-xs">
              Başlangıç
            </Label>
            <Input
              id="stl-from"
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="h-10"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="stl-to" className="text-xs">
              Bitiş
            </Label>
            <Input
              id="stl-to"
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              className="h-10"
            />
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2 border-t pt-3">
          <Checkbox
            id="stl-only-diff"
            checked={onlyDiscrepancies}
            onCheckedChange={(v) => setOnlyDiscrepancies(v === true)}
          />
          <Label
            htmlFor="stl-only-diff"
            className="cursor-pointer text-sm font-normal"
          >
            Yalnızca fark veya eksik hakediş olan siparişleri göster
          </Label>
        </div>
      </div>

      {query.isError && (
        <Alert variant="destructive" className="mb-6">
          <AlertTriangle className="size-4" />
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      {summary && !hasAnySettlement && (
        <Alert className="mb-6">
          <Clock className="size-4" />
          <AlertDescription>
            Bu dönem için hakediş verisi gelmedi.
          </AlertDescription>
        </Alert>
      )}

      {/* Summary KPI Cards */}
      {query.isLoading ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : summary ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">Sipariş Brüt</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {formatAmount(summary.totalOrderGross, 'TRY')}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {summary.orderCount} sipariş
            </div>
            {summary.totalAwaitingGross !== undefined && (
              <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                Hakediş bekleyen: {formatAmount(summary.totalAwaitingGross, 'TRY')}
              </div>
            )}
          </div>

          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">Beklenen Net</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {formatAmount(summary.totalExpectedNet, 'TRY')}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Komisyon: {formatAmount(summary.totalCommission, 'TRY')}
            </div>
          </div>

          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">Ödenen Net</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {formatAmount(summary.totalPaidNet, 'TRY')}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Kesinti: {formatAmount(summary.totalDeduction, 'TRY')}
            </div>
          </div>

          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">Toplam Fark</div>
            <div
              className={cn(
                'mt-1 text-xl tabular-nums',
                discrepancyTone(settledDiscrepancy),
              )}
            >
              {formatAmount(settledDiscrepancy, 'TRY')}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Yalnız gelen hakedişler
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 className="size-3" /> {summary.matchedCount}
              </span>
              <span className="inline-flex items-center gap-1 text-red-600">
                <AlertTriangle className="size-3" /> {summary.underpaidCount}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" /> {summary.unsettledCount}
              </span>
            </div>
          </div>

          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">
              Eşleşmeyen Hakediş
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {formatAmount(summary.totalUnmatchedNet, 'TRY')}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {summary.unmatchedSettlementCount} kalem
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Reconciliation Table */}
      <div className="saas-card">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2 font-medium">
            <Scale className="size-4 text-muted-foreground" aria-hidden />
            <span>Sipariş Mutabakat Listesi</span>
          </div>
          <span className="text-xs text-muted-foreground">
            {rows.length} kayıt
          </span>
        </div>

        {query.isLoading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            Seçilen kriterlere uyan sipariş mutabakat kaydı bulunamadı.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sipariş No</TableHead>
                  <TableHead>Kanal</TableHead>
                  <TableHead>Tarih</TableHead>
                  <TableHead className="text-right">Brüt</TableHead>
                  <TableHead className="text-right">Komisyon</TableHead>
                  <TableHead className="text-right">Kesinti</TableHead>
                  <TableHead className="text-right">Beklenen Net</TableHead>
                  <TableHead className="text-right">Ödenen Net</TableHead>
                  <TableHead className="text-right">Fark</TableHead>
                  <TableHead>Durum</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const meta = STATUS_META[row.status];
                  const isUnsettled = row.status === 'unsettled';
                  return (
                    <TableRow key={row.orderId}>
                      <TableCell className="font-mono text-xs">
                        {row.externalOrderNo ?? row.orderId.slice(0, 8)}
                      </TableCell>
                      <TableCell>{channelName(row.channel)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(row.orderedAt)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(row.orderGross, row.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {isUnsettled
                          ? '—'
                          : formatAmount(row.commissionTotal, row.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatAmount(row.deductionTotal, row.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(row.expectedNet, row.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(row.paidNet, row.currency)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'text-right tabular-nums',
                          isUnsettled
                            ? 'text-muted-foreground'
                            : discrepancyTone(row.discrepancy),
                        )}
                      >
                        {isUnsettled
                          ? '—'
                          : formatAmount(row.discrepancy, row.currency)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={meta.className}>
                          {meta.label}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Unmatched Settlements Section */}
      {unmatched.length > 0 && (
        <div className="mt-6 saas-card">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2 font-medium text-amber-800">
              <AlertTriangle className="size-4" aria-hidden />
              <span>Siparişle Eşleşmeyen Hakediş Kalemleri</span>
            </div>
            <span className="text-xs text-muted-foreground">
              {unmatched.length} kalem
            </span>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Hakediş ID</TableHead>
                  <TableHead>Harici Sipariş No</TableHead>
                  <TableHead>Kanal</TableHead>
                  <TableHead>İşlem Tipi</TableHead>
                  <TableHead>Tarih</TableHead>
                  <TableHead className="text-right">Net Tutar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {unmatched.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      {item.externalSettlementId}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {item.externalOrderNo ?? '—'}
                    </TableCell>
                    <TableCell>{channelName(item.channel)}</TableCell>
                    <TableCell className="text-xs">
                      {item.transactionType}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDate(item.settledAt)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'text-right tabular-nums',
                        discrepancyTone(item.netAmount),
                      )}
                    >
                      {formatAmount(item.netAmount, item.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </>
  );
}
