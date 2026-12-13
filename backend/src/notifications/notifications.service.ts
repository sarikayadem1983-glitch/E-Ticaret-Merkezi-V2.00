import {
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { QueueService } from '../queue/queue.service.js';
import { defineJob } from '../queue/queue.types.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  NOTIFICATION_TYPE_KEYS,
  NOTIFICATION_TYPES,
  type NotificationType,
} from './notification-types.js';
import type {
  ListNotificationsQuery,
  UpdatePreferenceDto,
} from './notifications.dto.js';

export interface PublishInput {
  type: NotificationType;
  /** null: tenant-wide, only tenant roles receive it. */
  companyId: string | null;
  title: string;
  body: string;
  /** App path, e.g. `/companies/{id}/integrations`. */
  link?: string;
  /** The same key never notifies a member twice. */
  dedupeKey: string;
}

export const NOTIFICATION_EMAIL_JOB = defineJob<{ notificationId: string }>({
  name: 'notifications.email',
  parse: (raw) => {
    const id = (raw as { notificationId?: unknown } | null)?.notificationId;
    if (typeof id !== 'string') throw new Error('notificationId');
    return { notificationId: id };
  },
});

const DEFAULT_LIMIT = 20;

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * DSH-03 notification centre. Other modules call `publish`; who receives and
 * who may still read a notification is decided by the type's permission, read
 * from the database both times.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger('Notifications');

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly mail: MailService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.register(NOTIFICATION_EMAIL_JOB, ({ notificationId }) =>
      this.deliverEmail(notificationId),
    );
  }

  /** Tenant context. One row per authorized active member; e-mail by preference. */
  async publish(input: PublishInput): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    const { permission } = NOTIFICATION_TYPES[input.type];
    const userIds = await this.access.userIdsWithPermission(
      permission,
      input.companyId,
    );
    const members = await this.prisma.tenantMembership.findMany({
      where: {
        userId: { in: userIds },
        status: 'active',
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true },
    });
    const created = await this.prisma.notification.createManyAndReturn({
      data: members.map(({ userId }) => ({
        tenantId,
        userId,
        companyId: input.companyId,
        type: input.type,
        title: input.title.slice(0, 200),
        body: input.body.slice(0, 1000),
        link: input.link ?? null,
        dedupeKey: input.dedupeKey,
      })),
      skipDuplicates: true,
      select: { id: true, userId: true },
    });
    const wanted = await this.prisma.notificationPreference.findMany({
      where: {
        type: input.type,
        email: true,
        userId: { in: created.map((n) => n.userId) },
      },
      select: { userId: true },
    });
    const emailTo = new Set(wanted.map((p) => p.userId));
    for (const row of created) {
      if (!emailTo.has(row.userId)) continue;
      try {
        await this.queue.enqueue(
          NOTIFICATION_EMAIL_JOB,
          { notificationId: row.id },
          { idempotencyKey: row.id },
        );
      } catch {
        // The in-app notification is already stored; only the e-mail is lost.
        this.logger.warn(`Notification ${row.id}: e-mail not queued`);
      }
    }
  }

  async list(user: AuthUser, query: ListNotificationsQuery) {
    const visible = await this.visibleTo(user);
    const limit = query.limit ?? DEFAULT_LIMIT;
    const rows = await this.prisma.notification.findMany({
      where: {
        ...visible,
        ...(query.unread === 'true' ? { readAt: null } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    const unreadCount = await this.prisma.notification.count({
      where: { ...visible, readAt: null },
    });
    return {
      data: page.map((n) => ({
        id: n.id,
        type: n.type,
        companyId: n.companyId,
        title: n.title,
        body: n.body,
        link: n.link,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
      meta: {
        unreadCount,
        nextCursor: rows.length > limit ? page[page.length - 1].id : null,
      },
    };
  }

  async markRead(user: AuthUser, id: string) {
    const visible = await this.visibleTo(user);
    const row = await this.prisma.notification.findFirst({
      where: { ...visible, id },
      select: { readAt: true },
    });
    if (!row) throw notFound();
    if (!row.readAt) {
      await this.prisma.notification.updateMany({
        where: { ...visible, id },
        data: { readAt: new Date() },
      });
    }
    return { data: { id } };
  }

  async markAllRead(user: AuthUser) {
    const { count } = await this.prisma.notification.updateMany({
      where: { ...(await this.visibleTo(user)), readAt: null },
      data: { readAt: new Date() },
    });
    return { data: { updated: count } };
  }

  async preferences(user: AuthUser) {
    const types = await this.receivableTypes(user);
    const rows = await this.prisma.notificationPreference.findMany({
      where: { userId: user.sub },
      select: { type: true, email: true },
    });
    return {
      data: types.map((type) => ({
        type,
        label: NOTIFICATION_TYPES[type].label,
        email: rows.find((r) => r.type === type)?.email ?? false,
      })),
    };
  }

  async setPreference(user: AuthUser, dto: UpdatePreferenceDto) {
    if (!(await this.receivableTypes(user)).includes(dto.type)) {
      throw notFound();
    }
    const tenantId = TenantContext.requireTenantId();
    await this.prisma.notificationPreference.upsert({
      where: {
        tenantId_userId_type: { tenantId, userId: user.sub, type: dto.type },
      },
      create: { tenantId, userId: user.sub, type: dto.type, email: dto.email },
      update: { email: dto.email },
    });
    return { data: { type: dto.type, email: dto.email } };
  }

  /** Queue handler: permission, membership and preference are checked again. */
  private async deliverEmail(id: string): Promise<void> {
    const row = await this.prisma.notification.findFirst({
      where: { id },
      select: {
        userId: true,
        companyId: true,
        type: true,
        title: true,
        body: true,
        member: {
          select: {
            status: true,
            user: {
              select: { email: true, isActive: true, deletedAt: true },
            },
          },
        },
      },
    });
    if (!row || !Object.hasOwn(NOTIFICATION_TYPES, row.type)) return;
    const { user, status } = row.member;
    if (status !== 'active' || !user.isActive || user.deletedAt) return;
    const type = row.type as NotificationType;
    const allowed = await this.access.userIdsWithPermission(
      NOTIFICATION_TYPES[type].permission,
      row.companyId,
    );
    if (!allowed.includes(row.userId)) return;
    const pref = await this.prisma.notificationPreference.findFirst({
      where: { userId: row.userId, type, email: true },
      select: { userId: true },
    });
    if (!pref) return;
    await this.mail.send({
      to: user.email,
      subject: row.title.replace(/[\r\n]+/g, ' '),
      text: row.body,
      html: `<p>${escapeHtml(row.body)}</p>`,
    });
  }

  /** Rows of the member that their current roles still allow. */
  private async visibleTo(
    user: AuthUser,
  ): Promise<Prisma.NotificationWhereInput> {
    const OR = await Promise.all(
      NOTIFICATION_TYPE_KEYS.map(async (type) => {
        const { permission } = NOTIFICATION_TYPES[type];
        const scope = await this.access.companyScope(user, permission);
        if (scope === null) return { type };
        const tenantWide = await this.access.hasTenantPermission(
          user.sub,
          permission,
        );
        return {
          type,
          OR: [
            { companyId: { in: scope } },
            ...(tenantWide ? [{ companyId: null }] : []),
          ],
        };
      }),
    );
    return { userId: user.sub, OR };
  }

  private async receivableTypes(user: AuthUser): Promise<NotificationType[]> {
    const allowed = await Promise.all(
      NOTIFICATION_TYPE_KEYS.map(async (type) => {
        const { permission } = NOTIFICATION_TYPES[type];
        const scope = await this.access.companyScope(user, permission);
        return (
          scope === null ||
          scope.length > 0 ||
          (await this.access.hasTenantPermission(user.sub, permission))
        );
      }),
    );
    return NOTIFICATION_TYPE_KEYS.filter((_, i) => allowed[i]);
  }
}

function notFound() {
  return new NotFoundException({ code: 'NOT_FOUND', message: 'Bulunamadı' });
}
