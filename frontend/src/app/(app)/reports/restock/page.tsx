'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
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

interface Row {
  variantId: string;
  sku: string;
  name: string;
  available: number;
  incoming: number;
  dailyRate: string;
  daysLeft: number;
  suggestedQty: number;
}

interface Restock {
  data: Row[];
  meta: {
    leadDays: number;
    coverDays: number;
    backtest: { holdoutDays: number; wape: string | null };
  };
}

export default function RestockPage() {
  const [leadDays, setLeadDays] = useState(7);
  const [coverDays, setCoverDays] = useState(30);
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const companies = useCompanies({ page: 1, search: '', status: 'all', perPage: 100 });
  const report = useQuery({
    queryKey: ['restock', leadDays, coverDays, companyId],
    queryFn: () => {
      const q = new URLSearchParams({
        lead_days: String(leadDays),
        cover_days: String(coverDays),
        ...(companyId && { company_id: companyId }),
      });
      return bff<Restock>(`reports/restock?${q}`);
    },
    placeholderData: keepPreviousData,
  });
  const rows = report.data?.data ?? [];
  const wape = report.data?.meta.backtest.wape;

  return (
    <div className="space-y-6">
      <Link
        href="/reports"
        className="inline-flex min-h-10 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Raporlar
      </Link>
      <PageHeader
        title="Stok yenileme önerisi"
        description="Son 28 günün satış hızına göre, tedarik süresi ve hedeflenen stok günü için alınması gereken adet. Açık satın alma siparişleri düşülür; mevsimsellik hesaba katılmaz."
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="lead">Tedarik süresi (gün)</Label>
          <NativeSelect id="lead" value={leadDays} onChange={(e) => setLeadDays(Number(e.target.value))}>
            {[3, 7, 14, 30, 60].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cover">Kaç günlük stok</Label>
          <NativeSelect id="cover" value={coverDays} onChange={(e) => setCoverDays(Number(e.target.value))}>
            {[15, 30, 45, 60, 90].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="company">Firma</Label>
          <NativeSelect
            id="company"
            value={companyId}
            disabled={companyLocked}
            title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
            onChange={(e) => setCompanyId(e.target.value)}
          >
            <option value="">Tümü</option>
            {(companies.data?.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {report.isLoading && <Skeleton className="h-48 w-full" />}
      {report.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(report.error)}</AlertDescription>
        </Alert>
      )}
      {report.data && (
        <p className="text-sm text-muted-foreground">
          {wape === null || wape === undefined
            ? 'Geri test için yeterli satış yok.'
            : `Geri test: aynı yöntem son ${report.data.meta.backtest.holdoutDays} günde günlük satışı ortalama %${Math.round(Number(wape) * 100)} hatayla tahmin etti.`}
        </p>
      )}
      {report.data && rows.length === 0 && (
        <p className="saas-card p-4 text-sm text-muted-foreground shadow-xs">
          Şu an sipariş verilmesi gereken ürün yok.
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto saas-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Ürün</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead className="text-right">Günlük satış</TableHead>
                <TableHead className="text-right">Satılabilir</TableHead>
                <TableHead className="text-right">Yolda</TableHead>
                <TableHead className="text-right">Kalan gün</TableHead>
                <TableHead className="pr-4 text-right">Önerilen adet</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.variantId}>
                  <TableCell className="pl-4 font-medium">{r.name}</TableCell>
                  <TableCell className="font-mono text-xs">{r.sku}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.dailyRate}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.available}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.incoming}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.daysLeft}</TableCell>
                  <TableCell className="pr-4 text-right font-semibold tabular-nums">
                    {r.suggestedQty}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
