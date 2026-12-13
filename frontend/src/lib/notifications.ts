export interface AppNotification {
  id: string;
  type: string;
  companyId: string | null;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  data: AppNotification[];
  meta: { unreadCount: number; nextCursor: string | null };
}

export interface NotificationPreference {
  type: string;
  label: string;
  email: boolean;
}

/** A link is followed only when it is a path inside this app. */
export function appLink(link: string | null): string | null {
  return link && /^\/(?![/\\])/.test(link) ? link : null;
}

export function unreadLabel(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}
