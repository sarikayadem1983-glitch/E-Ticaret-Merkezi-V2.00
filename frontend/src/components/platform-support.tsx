'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export interface SupportGrant {
  id: string;
  reason: string;
  status: string;
  expiresAt: string | null;
  tenant: { name: string; slug: string };
}

type Api = <T>(path: string, body?: unknown) => Promise<T>;

const VIEWS = [
  ['overview', 'Özet'],
  ['companies', 'Firmalar'],
  ['users', 'Kullanıcılar'],
  ['products', 'Ürün ve stok'],
  ['orders', 'Siparişler'],
  ['sync-jobs', 'Senkron işleri'],
  ['channels', 'Kanal hesapları'],
  ['audit', 'Denetim kaydı'],
] as const;

const STATUS: Record<string, string> = {
  pending: 'Mağaza onayı bekliyor',
  approved: 'Açık',
  rejected: 'Reddedildi',
  revoked: 'İptal edildi',
  expired: 'Süresi doldu',
};

const cell = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.map(cell).join(' | ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([key]) => key !== 'id')
      .map(([key, v]) => `${key}: ${cell(v)}`)
      .join(', ');
  }
  return String(value);
};

/** OPS-04: the operator's support requests and the read-only views they open. */
export function PlatformSupport({ api }: { api: Api }) {
  const [open, setOpen] = useState<{ grant: string; view: string; page: number } | null>(null);
  const grants = useQuery({
    queryKey: ['platform-support'],
    queryFn: () => api<{ data: SupportGrant[] }>('support'),
    retry: false,
  });
  const view = useQuery({
    queryKey: ['platform-support-view', open],
    queryFn: () =>
      api<{ data: Record<string, unknown> | Record<string, unknown>[] }>(
        `support/${open!.grant}/${open!.view}?page=${open!.page}`,
      ),
    enabled: open !== null,
    retry: false,
    // Every read is written to the store's audit log: never read by itself.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const data = view.data?.data;
  const rows = data ? (Array.isArray(data) ? data : [data]) : [];
  const columns = rows.length ? Object.keys(rows[0]).filter((k) => k !== 'id') : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          Destek erişimi
          <Button variant="outline" className="h-10" onClick={() => void grants.refetch()}>
            Yenile
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {grants.data?.data.length === 0 && (
          <p className="text-muted-foreground">Talep yok.</p>
        )}
        <ul className="space-y-2">
          {grants.data?.data.map((g) => (
            <li key={g.id} className="rounded-md border p-3">
              <p className="break-words">
                <strong>{g.tenant.name}</strong> · {STATUS[g.status] ?? g.status} · {g.reason}
              </p>
              {g.status === 'approved' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {VIEWS.map(([key, label]) => (
                    <Button
                      key={key}
                      variant="outline"
                      size="sm"
                      onClick={() => setOpen({ grant: g.id, view: key, page: 1 })}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
        {view.error && <p className="text-destructive">{view.error.message}</p>}
        {open && !view.error && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr>
                    {columns.map((c) => (
                      <th key={c} className="border-b p-2 font-medium">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i}>
                      {columns.map((c) => (
                        <td key={c} className="border-b p-2 align-top">
                          {cell(row[c])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={open.page <= 1}
                onClick={() => setOpen({ ...open, page: open.page - 1 })}
              >
                Önceki
              </Button>
              <span>Sayfa {open.page}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={rows.length < 50}
                onClick={() => setOpen({ ...open, page: open.page + 1 })}
              >
                Sonraki
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
