'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { bff, errorMessage } from '@/lib/api';

interface Grant {
  id: string;
  reason: string;
  minutes: number;
  status: 'pending' | 'approved' | 'rejected' | 'revoked' | 'expired';
  expiresAt: string | null;
  createdAt: string;
}

const STATUS: Record<Grant['status'], string> = {
  pending: 'Onay bekliyor',
  approved: 'Açık',
  rejected: 'Reddedildi',
  revoked: 'İptal edildi',
  expired: 'Süresi doldu',
};

const when = (iso: string) => new Date(iso).toLocaleString('tr-TR');

/** OPS-04: the owner decides whether platform support may look into the store. */
export default function SupportAccessPage() {
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const query = useQuery({
    queryKey: ['support-access'],
    queryFn: () => bff<{ data: Grant[] }>('support-access'),
    select: (r) => r.data,
    retry: false,
  });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' | 'revoke' }) =>
      bff(`support-access/${id}/${action}`, {
        method: 'POST',
        ...(action === 'approve' ? { body: { password, ...(code ? { code } : {}) } } : {}),
      }),
    onSuccess: () => {
      setPassword('');
      setCode('');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['support-access'] }),
  });
  const error = query.error ?? act.error;
  const waiting = query.data?.some((g) => g.status === 'pending');

  return (
    <>
      <PageHeader
        title="Destek erişimi"
        description="Platform desteği mağazanıza yalnız siz onaylarsanız, süreli ve salt okunur olarak bakabilir."
      />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      )}
      {waiting && (
        <section className="space-y-2 rounded-xl border bg-card p-5 shadow-xs">
          <p className="text-sm">Onaylamak için parolanızı yeniden girin.</p>
          <Input
            aria-label="Parola"
            type="password"
            autoComplete="current-password"
            placeholder="Parola"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Input
            aria-label="Doğrulama kodu"
            autoComplete="one-time-code"
            placeholder="Doğrulama kodu (iki adımlı doğrulama açıksa)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </section>
      )}
      {query.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : query.data?.length === 0 ? (
        <p className="text-sm text-muted-foreground">Destek erişimi talebi yok.</p>
      ) : (
        <ul className="space-y-2">
          {query.data?.map((g) => (
            <li
              key={g.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">{g.reason}</p>
                <p className="text-muted-foreground">
                  {STATUS[g.status]} · {g.minutes} dakika · {when(g.createdAt)}
                  {g.status === 'approved' && g.expiresAt && ` · bitiş ${when(g.expiresAt)}`}
                </p>
              </div>
              {g.status === 'pending' && (
                <>
                  <Button
                    disabled={act.isPending || !password}
                    onClick={() => act.mutate({ id: g.id, action: 'approve' })}
                  >
                    Onayla
                  </Button>
                  <Button
                    variant="outline"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ id: g.id, action: 'reject' })}
                  >
                    Reddet
                  </Button>
                </>
              )}
              {g.status === 'approved' && (
                <Button
                  variant="destructive"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ id: g.id, action: 'revoke' })}
                >
                  Erişimi iptal et
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
