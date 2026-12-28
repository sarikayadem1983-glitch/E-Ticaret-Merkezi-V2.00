'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { MissingCostNotice } from '@/components/profit/missing-cost-notice';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { formatAmount, formatPercent } from '@/lib/money';
import { channelName } from '@/lib/orders';
import { cn } from '@/lib/utils';

type GroupBy = 'product' | 'channel' | 'day';

interface ProfitRow {
  key: string;
  label: string;
  currency: string;
  orders: number;
  units: number;
  returnedUnits: number;
  grossRevenue: string;
  returnedRevenue: string;
  netRevenue: string;
  productCost: string;
  commissionCost: string;
  shippingCost: string;
  returnCost: string;
  otherCost: string;
  totalCost: string;
  netProfit: string;
  marginPct: string;
  missingCostItems: number;
  unlinkedItems?: number;
}

interface ProfitTotal {
  currency: string;
  orders: number;
  units: number;
  returnedUnits: number;
  netRevenue: string;
  totalCost: string;
  netProfit: string;
  marginPct: string;
  missingCostItems: number;
  unlinkedItems?: number;
}

interface ProfitReport {
  data: ProfitRow[];
  meta: {
    from: string;
    to: string;
    groupBy: GroupBy;
    excludedStatuses: string[];
    commissionEstimated: boolean;
    costBasis: string;
    totals: ProfitTotal[];
  };
}

const GROUPS: { value: GroupBy; label: string }[] = [
  { value: 'product', label: 'Ürün' },
  { value: 'channel', label: 'Kanal' },
  { value: 'day', label: 'Gün' },
];

function day(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function formatDay(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function profitTone(amount: string, incomplete = false): string {
  const n = Number(amount);
  if (n < 0) return 'text-destructive';
  if (incomplete) return 'text-amber-700 dark:text-amber-400';
  if (n > 0) return 'text-emerald-700 dark:text-emerald-400';
  return 'text-foreground';
}

export default function ProfitReportPage() {
  const today = new Date();
  const [from, setFrom] = useState(
    day(new Date(today.getTime() - 29 * 86_400_000)),
  );
  const [to, setTo] = useState(day(today));
  const [groupBy, setGroupBy] = useState<GroupBy>('product');
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const companies = useCompanies({
    page: 1,
    search: '',
    status: 'all',
    perPage: 100,
  });

  const params = new URLSearchParams({ from, to, group_by: groupBy });
  if (companyId) params.set('company_id', companyId);

  const report = useQuery({
    queryKey: ['profit', 'report', Object.fromEntries(params)],
    queryFn: () => bff<ProfitReport>(`profit/report?${params}`),
    placeholderData: keepPreviousData,
    enabled: from !== '' && to !== '',
  });

  const rows = report.data?.data ?? [];
  const totals = report.data?.meta.totals ?? [];
  const totalMissingCosts = totals.reduce(
    (sum, t) => sum + t.missingCostItems,
    0,
  );
  const totalUnlinked = totals.reduce(
    (sum, t) => sum + (t.unlinkedItems ?? 0),
    0,
  );
  const label = (r: ProfitRow) =>
    groupBy === 'day'
      ? formatDay(r.key)
      : groupBy === 'channel'
        ? channelName(r.key)
        : r.label;

  return (
    <>
      <PageHeader
        title="Kârlılık raporu"
        description="Ürün, kanal ve dönem bazlı tahmini net kâr, gider dağılımı ve marj analizi"
        actions={
          <Button asChild variant="outline" className="h-10">
            <Link href="/reports">
              <ArrowLeft className="size-4" aria-hidden />
              Satış raporları
            </Link>
          </Button>
        }
      />

      <Alert className="mb-4">
        <Info className="size-4" />
        <AlertDescription>
          İptal ve tedarik edilemeyen siparişler hariçtir; onaylı iadeler net
          adetten düşülür ve iade kargo bedeli gider yazılır. Komisyonlar
          hakediş gelene kadar gider profili/kategori oranından tahmin edilir;
          alış maliyetleri güncel ürün alış maliyetine göredir.
        </AlertDescription>
      </Alert>

      <MissingCostNotice
        missingCostItems={totalMissingCosts}
        unlinkedItems={totalUnlinked}
        companyId={companyId}
        className="mb-4"
      />

      {totals.length > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {totals.map((t) => {
            const incomplete =
              t.missingCostItems > 0 || (t.unlinkedItems ?? 0) > 0;
            return (
              <div
                key={t.currency}
                className="saas-card p-4 shadow-xs sm:col-span-2 lg:col-span-4"
              >
                <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium uppercase">{t.currency} Özeti</span>
                  <span>
                    {t.orders} sipariş · {t.units} net adet
                    {t.returnedUnits > 0 ? ` (${t.returnedUnits} iade)` : ''}
                  </span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Net Ciro</p>
                    <p className="text-xl font-semibold tabular-nums">
                      {formatAmount(t.netRevenue, t.currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Toplam Gider</p>
                    <p className="text-xl font-semibold tabular-nums">
                      {formatAmount(t.totalCost, t.currency)}
                    </p>
                  </div>
                  <div>
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span>Net Kâr</span>
                      {incomplete && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                          eksik veriyle
                        </span>
                      )}
                    </p>
                    <p
                      className={cn(
                        'text-xl font-semibold tabular-nums',
                        profitTone(t.netProfit, incomplete),
                      )}
                    >
                      {formatAmount(t.netProfit, t.currency)}
                    </p>
                  </div>
                  <div>
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span>Kâr Marjı</span>
                      {incomplete && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                          eksik veriyle
                        </span>
                      )}
                    </p>
                    <p
                      className={cn(
                        'text-xl font-semibold tabular-nums',
                        profitTone(t.netProfit, incomplete),
                      )}
                    >
                      {formatPercent(t.marginPct)}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="saas-card">
        <div className="grid gap-3 border-b p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="profit-from" className="text-xs">
              Başlangıç
            </Label>
            <Input
              id="profit-from"
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="h-10"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="profit-to" className="text-xs">
              Bitiş
            </Label>
            <Input
              id="profit-to"
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              className="h-10"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="profit-company" className="text-xs">
              Firma
            </Label>
            <NativeSelect
              id="profit-company"
              value={companyId}
              disabled={companyLocked}
              title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
              onChange={(e) => setCompanyId(e.target.value)}
              className="h-10 w-full"
            >
              <option value="">Tüm firmalar</option>
              {(companies.data?.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Kırılım</Label>
            <div className="flex gap-1 rounded-lg border p-1">
              {GROUPS.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => setGroupBy(g.value)}
                  className={cn(
                    'flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
                    groupBy === g.value
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted',
                  )}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {report.isError && (
          <div className="p-4">
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(report.error)}</AlertDescription>
            </Alert>
          </div>
        )}

        {report.isLoading && (
          <div className="space-y-2 p-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        )}

        {!report.isLoading && !report.isError && rows.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
            <TrendingUp className="size-8 opacity-40" aria-hidden />
            <p className="text-sm font-medium">
              Seçili dönemde kârlılık verisi bulunamadı
            </p>
            <p className="text-xs">
              Tarih aralığını veya firma filtresini değiştirerek tekrar deneyin.
            </p>
          </div>
        )}

        {!report.isLoading && !report.isError && rows.length > 0 && (
          <>
            <div className="hidden overflow-x-auto md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      {groupBy === 'product'
                        ? 'Ürün / SKU'
                        : groupBy === 'channel'
                          ? 'Kanal'
                          : 'Gün'}
                    </TableHead>
                    <TableHead className="text-right">Sipariş</TableHead>
                    <TableHead className="text-right">Net Adet</TableHead>
                    <TableHead className="text-right">Net Ciro</TableHead>
                    <TableHead className="text-right">Alış Maliyeti</TableHead>
                    <TableHead className="text-right">Komisyon</TableHead>
                    <TableHead className="text-right">Kargo + İade</TableHead>
                    <TableHead className="text-right">Diğer Gider</TableHead>
                    <TableHead className="text-right">Net Kâr</TableHead>
                    <TableHead className="text-right">Marj</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={`${r.key}-${r.currency}`}>
                      <TableCell className="font-medium">
                        <div>{label(r)}</div>
                        {groupBy === 'product' && (
                          <div className="text-xs text-muted-foreground">
                            {r.key}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.orders}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.units}
                        {r.returnedUnits > 0 && (
                          <span className="ml-1 text-xs text-muted-foreground">
                            (-{r.returnedUnits})
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(r.netRevenue, r.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(r.productCost, r.currency)}
                        {r.missingCostItems > 0 && (
                          <span
                            className="ml-1 text-xs text-destructive"
                            title="Alış maliyeti eksik kalem sayısı"
                          >
                            ({r.missingCostItems} eksik)
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(r.commissionCost, r.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(
                          (
                            Number(r.shippingCost) + Number(r.returnCost)
                          ).toFixed(2),
                          r.currency,
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(r.otherCost, r.currency)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'text-right font-semibold tabular-nums',
                          profitTone(
                            r.netProfit,
                            r.missingCostItems > 0 || (r.unlinkedItems ?? 0) > 0,
                          ),
                        )}
                      >
                        {formatAmount(r.netProfit, r.currency)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'text-right font-medium tabular-nums',
                          profitTone(
                            r.netProfit,
                            r.missingCostItems > 0 || (r.unlinkedItems ?? 0) > 0,
                          ),
                        )}
                      >
                        {formatPercent(r.marginPct)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="divide-y md:hidden">
              {rows.map((r) => (
                <div key={`${r.key}-${r.currency}`} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{label(r)}</p>
                      {groupBy === 'product' && (
                        <p className="text-xs text-muted-foreground">{r.key}</p>
                      )}
                    </div>
                    <div className="text-right">
                      <p
                        className={cn(
                          'font-semibold tabular-nums',
                          profitTone(
                            r.netProfit,
                            r.missingCostItems > 0 || (r.unlinkedItems ?? 0) > 0,
                          ),
                        )}
                      >
                        {formatAmount(r.netProfit, r.currency)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Marj {formatPercent(r.marginPct)}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                    <div>
                      Net Ciro: {formatAmount(r.netRevenue, r.currency)}
                    </div>
                    <div>
                      Alış: {formatAmount(r.productCost, r.currency)}
                    </div>
                    <div>
                      Komisyon: {formatAmount(r.commissionCost, r.currency)}
                    </div>
                    <div>
                      Adet: {r.units}
                      {r.returnedUnits > 0 ? ` (-${r.returnedUnits} iade)` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
