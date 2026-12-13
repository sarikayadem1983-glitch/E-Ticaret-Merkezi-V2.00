/** DSH-03: every notification type and the permission needed to receive it. */
export const NOTIFICATION_TYPES = {
  'sync.failed': {
    label: 'Başarısız pazaryeri senkronu',
    permission: 'channels:manage',
  },
} as const;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export const NOTIFICATION_TYPE_KEYS = Object.keys(
  NOTIFICATION_TYPES,
) as NotificationType[];
