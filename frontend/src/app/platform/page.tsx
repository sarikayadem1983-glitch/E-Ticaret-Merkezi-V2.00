'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PlatformSupport } from '@/components/platform-support';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface Store {
  id: string;
  name: string;
  slug: string;
  plan: string;
  isActive: boolean;
  createdAt: string;
  owners: string[];
  users: number;
  companies: number;
  portals: string[];
}

interface Page {
  data: Store[];
  meta: { page: number; perPage: number; total: number };
}

const PORTALS = [
  ['panel', 'Panel'],
  ['efatura', 'e-Fatura'],
  ['trendyol', 'Trendyol'],
  ['hepsiburada', 'Hepsiburada'],
  ['n11', 'n11'],
  ['amazon', 'Amazon'],
] as const;

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/platform/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers:
      body === undefined ? {} : { 'Content-Type': 'application/json', 'x-tm-csrf': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => null)) as
    | (T & { error?: { message?: string } })
    | null;
  if (!res.ok || !json) {
    throw new ApiError(json?.error?.message ?? 'İstek başarısız', res.status);
  }
  return json;
}

/** OPS-04: the platform operator's screen. Not linked from the store panel. */
export default function PlatformPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [portals, setPortals] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [login, setLogin] = useState({ email: '', password: '', code: '' });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  const stores = useQuery({
    queryKey: ['platform-stores', search, page],
    queryFn: () => api<Page>(`stores?${new URLSearchParams({ search, page: String(page) })}`),
    retry: false,
  });
  const list = stores.data;
  // Without a session the sign-in form is the answer, not an error.
  const signedOut = stores.error instanceof ApiError && stores.error.status === 401;
  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : 'İstek başarısız');

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setMessage('');
    try {
      const done = await work();
      setCode('');
      setMessage(done);
    } catch (e) {
      fail(e);
    } finally {
      // Also after an error: the action may have happened, or the session ended.
      await stores.refetch();
      setBusy(false);
    }
  }

  if (stores.isPending) return <p className="p-4 text-sm">Yükleniyor…</p>;

  if (signedOut) {
    return (
      <main className="mx-auto max-w-sm p-4">
        <Card>
          <CardHeader>
            <CardTitle>Platform yöneticisi girişi</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await api('login', login);
                  setLogin({ email: '', password: '', code: '' });
                  return '';
                });
              }}
            >
              <Input
                aria-label="E-posta"
                type="email"
                placeholder="E-posta"
                autoComplete="username"
                value={login.email}
                onChange={(e) => setLogin({ ...login, email: e.target.value })}
              />
              <Input
                aria-label="Parola"
                type="password"
                placeholder="Parola"
                autoComplete="current-password"
                value={login.password}
                onChange={(e) => setLogin({ ...login, password: e.target.value })}
              />
              <Input
                aria-label="Doğrulama kodu"
                inputMode="numeric"
                maxLength={6}
                placeholder="Doğrulama kodu"
                autoComplete="one-time-code"
                value={login.code}
                onChange={(e) => setLogin({ ...login, code: e.target.value })}
              />
              <Button type="submit" className="h-10 w-full" disabled={busy}>
                Giriş
              </Button>
              {message && <p className="text-sm text-destructive">{message}</p>}
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  const toggle = (values: string[], value: string) =>
    values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
  const pages = list ? Math.max(1, Math.ceil(list.meta.total / list.meta.perPage)) : 1;
  const setPortalState = (status: 'active' | 'disabled') =>
    run(async () => {
      const { data } = await api<{
        data: { changed: number; failed: { message: string }[] };
      }>('stores/portals', { tenantIds: selected, modules: portals, status, reason });
      const refused = data.failed.map((f) => f.message).join('; ');
      return `${data.changed} mağaza güncellendi${refused ? `. Reddedilen: ${refused}` : ''}`;
    });
  const setState = (store: Store) =>
    run(async () => {
      await api(`stores/${store.id}/${store.isActive ? 'suspend' : 'resume'}`, {
        reason,
        code,
      });
      return store.isActive ? 'Mağaza askıya alındı' : 'Mağaza açıldı';
    });

  const askSupport = (store: Store) =>
    run(async () => {
      await api('support', { tenantId: store.id, reason: reason.trim() });
      await qc.invalidateQueries({ queryKey: ['platform-support'] });
      return 'Destek talebi açıldı; mağaza sahibinin onayı bekleniyor';
    });

  return (
    <main className="mx-auto max-w-4xl space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">Mağazalar ({list?.meta.total ?? 0})</h1>
        <Button
          variant="outline"
          className="h-10"
          onClick={() =>
            void api('logout', {})
              .then(() => stores.refetch())
              .catch(fail)
          }
        >
          Çıkış
        </Button>
      </div>

      {(message || stores.error) && (
        <Alert>
          <AlertDescription>{message || stores.error?.message}</AlertDescription>
        </Alert>
      )}

      <Input
        aria-label="Mağaza ara"
        placeholder="Ad veya kısa ad ara"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
          setSelected([]);
        }}
      />

      <Card>
        <CardContent className="space-y-3 pt-4">
          <Input
            aria-label="Gerekçe"
            placeholder="Gerekçe (askı ve portal değişikliği için zorunlu)"
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Input
            aria-label="Yeni doğrulama kodu"
            inputMode="numeric"
            maxLength={6}
            placeholder="Askıya alma / açma için yeni doğrulama kodu"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            {PORTALS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={portals.includes(key)}
                  onChange={() => setPortals(toggle(portals, key))}
                />
                {label}
              </label>
            ))}
            <Button
              className="h-10"
              disabled={busy || !reason.trim() || !selected.length || !portals.length}
              onClick={() => void setPortalState('active')}
            >
              Seçililerde aç
            </Button>
            <Button
              variant="outline"
              className="h-10"
              disabled={busy || !reason.trim() || !selected.length || !portals.length}
              onClick={() => void setPortalState('disabled')}
            >
              Seçililerde kapat
            </Button>
          </div>
        </CardContent>
      </Card>

      <ul className="space-y-2">
        {list?.data.map((s) => (
          <li key={s.id} className="flex flex-wrap items-start gap-3 rounded-md border p-3">
            <input
              type="checkbox"
              aria-label={`${s.name} seç`}
              className="mt-1"
              checked={selected.includes(s.id)}
              onChange={() => setSelected(toggle(selected, s.id))}
            />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">
                {s.name} <span className="text-muted-foreground">({s.slug})</span>
                {!s.isActive && <strong className="ml-2 text-destructive">Askıda</strong>}
              </p>
              <p className="break-words text-muted-foreground">
                {s.owners.join(', ') || 'sahip yok'} · {s.plan} · {s.users} kullanıcı ·{' '}
                {s.companies} firma · {new Date(s.createdAt).toLocaleDateString('tr-TR')}
              </p>
              <p className="text-muted-foreground">Portallar: {s.portals.join(', ') || 'yok'}</p>
            </div>
            <Button
              variant="outline"
              className="h-10"
              disabled={busy || !reason.trim() || code.length !== 6}
              onClick={() => void setState(s)}
            >
              {s.isActive ? 'Askıya al' : 'Geri aç'}
            </Button>
            <Button
              variant="outline"
              className="h-10"
              disabled={busy || !reason.trim() || !s.isActive}
              onClick={() => void askSupport(s)}
            >
              Destek iste
            </Button>
          </li>
        ))}
      </ul>

      <div className="flex items-center gap-2 text-sm">
        <Button
          variant="outline"
          className="h-10"
          disabled={page <= 1}
          onClick={() => {
            setPage(page - 1);
            setSelected([]);
          }}
        >
          Önceki
        </Button>
        <span>
          {page} / {pages}
        </span>
        <Button
          variant="outline"
          className="h-10"
          disabled={page >= pages}
          onClick={() => {
            setPage(page + 1);
            setSelected([]);
          }}
        >
          Sonraki
        </Button>
      </div>

      <PlatformSupport api={api} />
    </main>
  );
}
