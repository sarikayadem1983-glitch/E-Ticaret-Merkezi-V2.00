'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, FileUp } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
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
import { useCompanies, useSession } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import {
  AD_SPEND_COLUMN_LABEL,
  AD_SPEND_MAX_BYTES,
  type AdSpendList,
  type AdSpendReport,
  adSpendTemplate,
} from '@/lib/ad-spend';
import { bff, errorMessage } from '@/lib/api';
import { formatAmount } from '@/lib/money';
import { channelName } from '@/lib/orders';
import { XlsxImportError, xlsxToCsv } from '@/lib/xlsx-to-csv';

const PER_PAGE = 20;

export default function AdSpendPage() {
  const qc = useQueryClient();
  const session = useSession();
  const companiesQuery = useCompanies({ page: 1, search: '', status: 'active', perPage: 100 });
  const companies = companiesQuery.data?.data ?? [];
  const {
    companyId: selectedCompanyId,
    setCompanyId: setSelectedCompanyId,
    locked: companyLocked,
  } = useCompanyFilter();
  const companyId = selectedCompanyId || companies[0]?.id || '';
  const perms = session.data?.user.permissions ?? [];
  const canWrite = perms.includes('*') || perms.includes('products:write');

  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [report, setReport] = useState<AdSpendReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setPage(1);
    setReport(null);
    setError(null);
  }

  const list = useQuery({
    queryKey: ['ad-spend', companyId, from, to, page] as const,
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE) });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      return bff<AdSpendList>(`companies/${companyId}/ad-spend?${qs}`);
    },
    enabled: companyId !== '',
  });

  // The report belongs to the company and file it was run for.
  const reset = () => {
    setReport(null);
    setError(null);
  };

  const run = useMutation({
    mutationFn: (input: { companyId: string; csv: string; dryRun: boolean }) =>
      bff<{ data: AdSpendReport }>(`companies/${input.companyId}/ad-spend/import`, {
        method: 'POST',
        body: { csv: input.csv, dryRun: input.dryRun },
      }),
    onSuccess: ({ data }) => {
      setReport(data);
      if (!data.dryRun && data.errors.length === 0) {
        toast.success(`${data.created} yeni, ${data.updated} güncellenen harcama satırı`);
        void qc.invalidateQueries({ queryKey: ['ad-spend'] });
      }
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const pick = async (f: File | undefined) => {
    reset();
    setFile(null);
    if (!f) return;
    const tooBig = `Dosya çok büyük (en çok ${AD_SPEND_MAX_BYTES / 1000} KB CSV). Dosyayı bölün.`;
    try {
      const xlsx = /\.xlsx$/i.test(f.name);
      // Checked before reading, so a huge file is never loaded.
      if (!xlsx && f.size > AD_SPEND_MAX_BYTES) return setError(tooBig);
      const text = xlsx ? await xlsxToCsv(f) : await f.text();
      if (new TextEncoder().encode(text).length > AD_SPEND_MAX_BYTES) return setError(tooBig);
      setFile({ name: f.name, text });
    } catch (e) {
      setError(e instanceof XlsxImportError ? e.message : 'Dosya okunamadı.');
    }
  };

  const submit = (dryRun: boolean) => {
    setError(null);
    if (!companyId) return setError('Firma seçin.');
    if (!file) return setError('CSV veya Excel (.xlsx) dosyası seçin.');
    run.mutate({ companyId, csv: file.text, dryRun });
  };

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([adSpendTemplate()], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'reklam-harcamasi-sablonu.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const ready =
    report?.dryRun === true && report.errors.length === 0 && report.created + report.updated > 0;
  const meta = list.data?.meta;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.per_page)) : 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reklam harcaması"
        description="CSV veya Excel (.xlsx) dosyasındaki reklam harcamalarını ürün ve kampanyalara bağlayın. Pazaryerine istek gönderilmez."
        actions={
          canWrite ? (
            <Button variant="outline" onClick={download}>
              <Download className="size-4" aria-hidden />
              Şablonu indir
            </Button>
          ) : null
        }
      />

      <section className="space-y-2 saas-card p-4 shadow-xs">
        <Label htmlFor="ad-company">Firma</Label>
        <NativeSelect
          id="ad-company"
          disabled={companyLocked || run.isPending}
          title={companyLocked ? LOCKED_COMPANY_TITLE : undefined}
          value={companyId}
          onChange={(e) => {
            setSelectedCompanyId(e.target.value);
            setPage(1);
            reset();
          }}
        >
          {companies.length === 0 && <option value="">Firma bulunamadı</option>}
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </NativeSelect>
      </section>

      {canWrite && companyId && (
        <section className="space-y-4 saas-card p-4 text-sm shadow-xs">
          <ul className="list-inside list-disc space-y-1 text-muted-foreground">
            {Object.entries(AD_SPEND_COLUMN_LABEL).map(([key, label]) => (
              <li key={key}>
                <code className="text-foreground">{key}</code>: {label}
              </li>
            ))}
            <li>Her satırda kampanya, SKU veya barkoddan en az biri dolu olmalı.</li>
            <li>
              Aynı gün, kanal, kampanya ve ürün yeniden yüklenirse harcama çoğalmaz; farklı tutar
              öncekinin yerine geçer.
            </li>
          </ul>
          <div className="space-y-2">
            <Label htmlFor="ad-file">Dosya (.csv veya .xlsx)</Label>
            <Input
              id="ad-file"
              disabled={run.isPending}
              type="file"
              accept=".csv,.xlsx,text/csv"
              onChange={(e) => void pick(e.target.files?.[0])}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!file || run.isPending} onClick={() => submit(true)}>
              Kontrol et
            </Button>
            <Button disabled={!file || !ready || run.isPending} onClick={() => submit(false)}>
              <FileUp className="size-4" aria-hidden />
              İçe aktar
            </Button>
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {report && (
            <div className="space-y-2" role="status">
              <p className="font-medium">
                {report.errors.length > 0
                  ? `${report.errors.length} hatalı satır var; hiçbir şey yazılmadı.`
                  : `${report.rows} satır: ${report.created} yeni, ${report.updated} güncellenecek/güncellendi, ${report.unchanged} değişmeyecek/değişmedi.${report.dryRun ? ' (Kontrol; henüz yazılmadı.)' : ''}`}
              </p>
              {report.errors.length > 0 && (
                <ul className="max-h-60 space-y-1 overflow-auto text-destructive">
                  {report.errors.map((e, i) => (
                    <li key={i}>
                      Satır {e.row}
                      {e.column ? ` (${e.column})` : ''}: {e.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}

      <section className="space-y-3 saas-card p-4 shadow-xs">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ad-from">Başlangıç tarihi</Label>
            <Input
              id="ad-from"
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ad-to">Bitiş tarihi</Label>
            <Input
              id="ad-to"
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        {list.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(list.error)}</AlertDescription>
          </Alert>
        ) : list.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : !list.data || list.data.data.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Kayıtlı reklam harcaması yok.
          </p>
        ) : (
          <>
            <p className="text-sm font-medium">
              Toplam:{' '}
              {list.data.meta.totals
                .map((t) => formatAmount(t.amount, t.currency))
                .join(' · ')}
            </p>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tarih</TableHead>
                    <TableHead>Kanal</TableHead>
                    <TableHead>Kampanya</TableHead>
                    <TableHead>Ürün</TableHead>
                    <TableHead className="text-right">Harcama</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.data.data.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.date.split('-').reverse().join('.')}</TableCell>
                      <TableCell>{channelName(row.channel)}</TableCell>
                      <TableCell>{row.campaign?.name ?? '—'}</TableCell>
                      <TableCell>
                        {row.variant ? `${row.variant.sku} (${row.variant.productName})` : '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        {formatAmount(row.amount, row.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
        {meta && meta.total > meta.per_page && (
          <div className="flex items-center justify-between text-sm">
            <span>
              {meta.total} satır · Sayfa {page}/{pages}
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
      </section>
    </div>
  );
}
