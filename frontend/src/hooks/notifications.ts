'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { bff } from '@/lib/api';
import type {
  NotificationPage,
  NotificationPreference,
} from '@/lib/notifications';

const KEY = ['notifications'] as const;

/** Badge in the menu; refreshed once a minute. */
export function useUnreadCount(enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'unread'],
    queryFn: () => bff<NotificationPage>('notifications?limit=1'),
    select: (r) => r.meta.unreadCount,
    refetchInterval: 60_000,
    enabled,
  });
}

export function useNotifications(unreadOnly: boolean) {
  return useInfiniteQuery({
    queryKey: [...KEY, 'list', unreadOnly],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (unreadOnly) params.set('unread', 'true');
      if (pageParam) params.set('cursor', pageParam);
      return bff<NotificationPage>(`notifications?${params}`);
    },
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
}

export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') =>
      bff(id === 'all' ? 'notifications/read-all' : `notifications/${id}/read`, {
        method: 'POST',
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: [...KEY, 'preferences'],
    queryFn: () =>
      bff<{ data: NotificationPreference[] }>('notifications/preferences'),
    select: (r) => r.data,
  });
}

export function useSetPreference() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { type: string; email: boolean }) =>
      bff('notifications/preferences', { method: 'PUT', body: input }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: [...KEY, 'preferences'] }),
  });
}
