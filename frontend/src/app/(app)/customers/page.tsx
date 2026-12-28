'use client';

import { ChevronLeft, ChevronRight, Contact, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { NativeSelect } from '@/components/catalog/common';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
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
import { useCustomers } from '@/hooks/customers';
import { useCompanies } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE, useCompanyFilter } from '@/hooks/use-company-filter';
import { errorMessage } from '@/lib/api';
import { customerTitle, isValidCustomerSearch } from '@/lib/customers';
import { channelName, formatDateTime } from '@/lib/orders';

// The backend caps customer pages at 50: every row is decrypted to build its mask.
const PER_PAGE = 20;

export default function CustomersPage() {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const { companyId, setCompanyId, locked: companyLocked } = useCompanyFilter();
  const [page, setPage] = useState(1);
  const [prevCompanyId, setPrevCompanyId] = useState(companyId);
  if (prevCompanyId !== companyId) {
    setPrevCompanyId(companyId);
    setPage(1);
  }

  useEffect(() => {
    const t = setTimeout(() => {
      const v = input.trim();
      setSearch(isValidCustomerSearch(v) ? v : '');
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [input]);

  const trimmed = input.trim();
  const invalidSearch = trimmed !== '' && !isValidCustomerSearch(trimmed);
  const list = useCustomers({ page, perPage: PER_PAGE, search, companyId });
  const companies = useCompanies({
    page: 1,
    search: '',
    status: 'all',
    perPage: 100,
  });
  const companyName = new Map((companies.data?.data ?? []).map((c) => [c.id, c.legalName]));
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const rows = list.data?.data ?? [];
  const filtered = search !== '' || (!companyLocked && companyId !== '');

  return (
    <>
      <PageHeader
        title="Müşteriler"
        description="Pazaryeri siparişlerinden gelen müşteriler; kişisel veriler maskeli gösterilir"
      />

      <div className="saas-card">
        <div className="grid gap-3 border-b p-4 sm:grid-cols-2">
          <div>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Pazaryeri müşteri no"
                aria-label="Müşteri ara"
                aria-invalid={invalidSearch}
                className="h-10 pl-9"
              />
            </div>
            {invalidSearch && (
              <p className="mt-1 text-xs text-destructive">
                Yalnızca pazaryeri müşteri numarasıyla aranabilir (harf, rakam, tire).
              </p>
            )}
          </div>
          <NativeSelect
            aria-label="Firma"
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
        </div>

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
            <Contact className="mx-auto size-10 text-brand-orange" aria-hidden />
            <p className="mt-3 font-medium text-brand-navy">
              {filtered ? 'Sonuç bulunamadı' : 'Henüz müşteri yok'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filtered
                ? 'Arama veya filtreleri değiştirmeyi deneyin.'
                : 'Pazaryeri siparişleri içe aktarıldıkça müşteriler burada görünür.'}
            </p>
          </div>
        ) : (
          <>
            <Table className="hidden md:table">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Müşteri</TableHead>
                  <TableHead>E-posta</TableHead>
                  <TableHead>Telefon</TableHead>
                  <TableHead>Şehir</TableHead>
                  <TableHead>Kanal</TableHead>
                  <TableHead>Firma</TableHead>
                  <TableHead>İlk görülme</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="pl-4 font-medium">
                      <Link href={`/customers/${c.id}`} className="hover:underline">
                        {customerTitle(c)}
                      </Link>
                      {c.anonymized && (
                        <Badge variant="secondary" className="ml-2">
                          KVKK
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{c.email ?? '—'}</TableCell>
                    <TableCell className="tabular-nums">{c.phone ?? '—'}</TableCell>
                    <TableCell>{[c.district, c.city].filter(Boolean).join(' / ') || '—'}</TableCell>
                    <TableCell>{channelName(c.channel)}</TableCell>
                    <TableCell>{companyName.get(c.companyId) ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatDateTime(c.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <ul className="divide-y md:hidden">
              {rows.map((c) => (
                <li key={c.id}>
                  <Link href={`/customers/${c.id}`} className="block p-4 hover:bg-muted/60">
                    <span className="font-medium">{customerTitle(c)}</span>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {channelName(c.channel)} · {c.city ?? '—'}
                    </p>
                    <p className="mt-0.5 truncate text-sm text-muted-foreground">
                      {companyName.get(c.companyId) ?? '—'}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}

        {total > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              {total} müşteri · Sayfa {page}/{pages}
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
    </>
  );
}
