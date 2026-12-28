'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  LineChart,
  Layers,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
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

type Granularity = 'day' | 'month';

interface ChannelComparisonRow {
  channel: string;
  currency: string;
  orders: number;
  returnedOrders: number;
  returnRatePct: string;
  revenue: string;
  averageOrderValue: string;
  revenueSharePct: string;
}

interface TrendPoint {
  period: string;
  currency: string;
  orders: number;
  revenue: string;
  growthPct: string | null;
}

interface CohortRow {
  cohortMonth: string;
  cohortSize: number;
  repeatCustomers: number;
  repeatRatePct: string;
  retention: Array<{
    monthOffset: number;
    activeCustomers: number;
    retentionPct: string;
  }>;
}

interface AnalyticsResponse {
  data: {
    channels: ChannelComparisonRow[];
    trend: TrendPoint[];
    cohorts: CohortRow[];
    summary: {
      totalOrders: number;
      returnedOrders: number;
      overallReturnRatePct: string;
      activeChannels: number;
      identifiedCustomers: number;
      repeatCustomers: number;
      repeatCustomerRatePct: string;
      totalsByCurrency: Array<{
        currency: string;
        orders: number;
        revenue: string;
        averageOrderValue: string;
      }>;
    };
  };
}

function day(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function growthTone(val: string | null): string {
  if (val === null) return 'text-muted-foreground';
  const n = Number(val);
  if (n > 0) return 'text-emerald-700 font-medium';
  if (n < 0) return 'text-red-600 font-medium';
  return 'text-muted-foreground';
}

export default function AdvancedAnalyticsPage() {
  const today = new Date();
  const [from, setFrom] = useState(
    day(new Date(today.getTime() - 89 * 86_400_000)),
  );
  const [to, setTo] = useState(day(today));
  const [granularity, setGranularity] = useState<Granularity>('month');
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();

  const companies = useCompanies({
    page: 1,
    search: '',
    status: 'all',
    perPage: 100,
  });

  const params = new URLSearchParams({ from, to, granularity });
  if (companyId) params.set('company_id', companyId);

  const query = useQuery({
    queryKey: ['reports', 'analytics', Object.fromEntries(params)],
    queryFn: () => bff<AnalyticsResponse>(`reports/analytics?${params}`),
    placeholderData: keepPreviousData,
    enabled: from !== '' && to !== '',
  });

  const data = query.data?.data;
  const summary = data?.summary;
  const primaryTotal = summary?.totalsByCurrency[0];

  return (
    <>
      <PageHeader
        title="Gelişmiş Analitik"
        description="Kanal karşılaştırması, dönem büyüme trendi ve müşteri kohort tutundurma analizi"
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
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="an-from" className="text-xs">
              Başlangıç
            </Label>
            <Input
              id="an-from"
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="h-10"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="an-to" className="text-xs">
              Bitiş
            </Label>
            <Input
              id="an-to"
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              className="h-10"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="an-granularity" className="text-xs">
              Trend Periyodu
            </Label>
            <NativeSelect
              id="an-granularity"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as Granularity)}
            >
              <option value="month">Aylık</option>
              <option value="day">Günlük</option>
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="an-company" className="text-xs">
              Firma
            </Label>
            <NativeSelect
              id="an-company"
              value={companyId}
              disabled={companyLocked}
              title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              <option value="">Tüm firmalar</option>
              {(companies.data?.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
      </div>

      {query.isError && (
        <Alert variant="destructive" className="mb-6">
          <AlertTriangle className="size-4" />
          <AlertDescription>{errorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      {/* Summary KPI Cards */}
      {query.isLoading ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : summary ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">Toplam Sipariş</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {summary.totalOrders}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {summary.activeChannels} aktif kanal
            </div>
          </div>
          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">
              Toplam Ciro / Ort. Sepet
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {primaryTotal
                ? formatAmount(primaryTotal.revenue, primaryTotal.currency)
                : formatAmount('0.00', 'TRY')}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Ort. Sepet:{' '}
              {primaryTotal
                ? formatAmount(
                    primaryTotal.averageOrderValue,
                    primaryTotal.currency,
                  )
                : formatAmount('0.00', 'TRY')}
            </div>
          </div>
          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">İade Oranı</div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {formatPercent(summary.overallReturnRatePct)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {summary.returnedOrders} iade sipariş
            </div>
          </div>
          <div className="saas-card p-4 shadow-xs">
            <div className="text-xs text-muted-foreground">
              Tekrar Müşteri Oranı
            </div>
            <div className="mt-1 text-xl font-semibold tabular-nums">
              {formatPercent(summary.repeatCustomerRatePct)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {summary.repeatCustomers} / {summary.identifiedCustomers} müşteri
            </div>
          </div>
        </div>
      ) : null}

      {/* Channel Comparison */}
      <div className="mb-6 saas-card">
        <div className="flex items-center gap-2 border-b px-4 py-3 font-medium">
          <Layers className="size-4 text-muted-foreground" aria-hidden />
          <span>Kanal Karşılaştırması</span>
        </div>
        {data && data.channels.length > 0 ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kanal</TableHead>
                  <TableHead className="text-right">Sipariş</TableHead>
                  <TableHead className="text-right">Ciro</TableHead>
                  <TableHead className="text-right">Ciro Payı</TableHead>
                  <TableHead className="text-right">Ort. Sepet</TableHead>
                  <TableHead className="text-right">İade Oranı</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.channels.map((c) => (
                  <TableRow key={`${c.channel}-${c.currency}`}>
                    <TableCell className="font-medium">
                      {channelName(c.channel)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.orders}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(c.revenue, c.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPercent(c.revenueSharePct)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(c.averageOrderValue, c.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPercent(c.returnRatePct)} ({c.returnedOrders})
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="p-6 text-center text-sm text-muted-foreground">
            Seçilen dönemde kanal verisi bulunamadı.
          </div>
        )}
      </div>

      {/* Period Trend */}
      <div className="mb-6 saas-card">
        <div className="flex items-center gap-2 border-b px-4 py-3 font-medium">
          <LineChart className="size-4 text-muted-foreground" aria-hidden />
          <span>Dönem Trendi</span>
        </div>
        {data && data.trend.length > 0 ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dönem</TableHead>
                  <TableHead className="text-right">Sipariş</TableHead>
                  <TableHead className="text-right">Ciro</TableHead>
                  <TableHead className="text-right">Önceki Döneme Göre</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.trend.map((t) => (
                  <TableRow key={`${t.currency}-${t.period}`}>
                    <TableCell className="font-mono text-xs">
                      {t.period}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {t.orders}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(t.revenue, t.currency)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'text-right tabular-nums',
                        growthTone(t.growthPct),
                      )}
                    >
                      {t.growthPct === null
                        ? '—'
                        : `${Number(t.growthPct) > 0 ? '+' : ''}${formatPercent(t.growthPct)}`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="p-6 text-center text-sm text-muted-foreground">
            Seçilen dönemde trend verisi bulunamadı.
          </div>
        )}
      </div>

      {/* Customer Cohorts */}
      <div className="saas-card">
        <div className="flex items-center gap-2 border-b px-4 py-3 font-medium">
          <Users className="size-4 text-muted-foreground" aria-hidden />
          <span>Müşteri Kohort Analizi</span>
        </div>
        {data && data.cohorts.length > 0 ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>İlk Sipariş Ayı</TableHead>
                  <TableHead className="text-right">Yeni Müşteri</TableHead>
                  <TableHead className="text-right">Tekrar Sipariş</TableHead>
                  <TableHead className="text-right">Tekrar Oranı</TableHead>
                  <TableHead>Aylık Tutundurma</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.cohorts.map((c) => (
                  <TableRow key={c.cohortMonth}>
                    <TableCell className="font-mono text-xs">
                      {c.cohortMonth}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.cohortSize}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.repeatCustomers}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPercent(c.repeatRatePct)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {c.retention
                        .map((r) => `Ay +${r.monthOffset}: ${formatPercent(r.retentionPct)}`)
                        .join(' · ')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="p-6 text-center text-sm text-muted-foreground">
            Müşteri kaydı bağlı sipariş bulunduğunda kohort tablosu otomatik oluşur.
          </div>
        )}
      </div>
    </>
  );
}
