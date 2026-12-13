'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useMarkRead,
  useNotificationPreferences,
  useNotifications,
  useSetPreference,
} from '@/hooks/notifications';
import { errorMessage } from '@/lib/api';
import { appLink } from '@/lib/notifications';
import { cn } from '@/lib/utils';

export default function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useNotifications(unreadOnly);
  const markRead = useMarkRead();
  const preferences = useNotificationPreferences();
  const setPreference = useSetPreference();
  const pages = list.data?.pages ?? [];
  const items = pages.flatMap((p) => p.data);
  const unread = pages[0]?.meta.unreadCount ?? 0;
  const error = list.error ?? markRead.error ?? setPreference.error;

  return (
    <>
      <PageHeader
        title="Bildirimler"
        description={unread > 0 ? `${unread} okunmamış bildirim` : 'Okunmamış bildirim yok'}
        actions={
          <Button
            variant="outline"
            disabled={unread === 0 || markRead.isPending}
            onClick={() => markRead.mutate('all')}
          >
            Tümünü okundu yap
          </Button>
        }
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      )}
      <div className="mb-4 flex items-center gap-2">
        <Checkbox
          id="unread-only"
          checked={unreadOnly}
          onCheckedChange={(v) => setUnreadOnly(v === true)}
        />
        <Label htmlFor="unread-only">Yalnızca okunmamışlar</Label>
      </div>

      {list.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Gösterilecek bildirim yok.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {items.map((n) => {
            const link = appLink(n.link);
            return (
              <li key={n.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm', n.readAt ? 'text-muted-foreground' : 'font-semibold')}>
                    {!n.readAt && <span className="sr-only">Okunmamış: </span>}
                    {n.title}
                  </p>
                  <p className="text-sm text-muted-foreground">{n.body}</p>
                  <time className="text-xs text-muted-foreground" dateTime={n.createdAt}>
                    {new Date(n.createdAt).toLocaleString('tr-TR')}
                  </time>
                </div>
                <div className="flex shrink-0 gap-2">
                  {link && (
                    <Link
                      href={link}
                      className="text-sm font-medium text-brand-navy underline"
                      onClick={() => !n.readAt && markRead.mutate(n.id)}
                    >
                      Görüntüle
                    </Link>
                  )}
                  {!n.readAt && (
                    <Button size="sm" variant="ghost" onClick={() => markRead.mutate(n.id)}>
                      Okundu
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          variant="outline"
          className="mt-4"
          disabled={list.isFetchingNextPage}
          onClick={() => list.fetchNextPage()}
        >
          Daha fazla göster
        </Button>
      )}

      {preferences.data && preferences.data.length > 0 && (
        <section className="mt-8" aria-labelledby="mail-preferences">
          <h2 id="mail-preferences" className="mb-3 text-lg font-semibold text-brand-navy">
            E-posta tercihleri
          </h2>
          <ul className="space-y-2">
            {preferences.data.map((p) => (
              <li key={p.type} className="flex items-center gap-2">
                <Checkbox
                  id={`mail-${p.type}`}
                  checked={p.email}
                  disabled={setPreference.isPending}
                  onCheckedChange={(v) =>
                    setPreference.mutate({ type: p.type, email: v === true })
                  }
                />
                <Label htmlFor={`mail-${p.type}`}>{p.label}: e-posta gönder</Label>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
