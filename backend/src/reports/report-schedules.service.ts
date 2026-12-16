import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  CreateReportScheduleDto,
  ReportCadence,
  ReportType,
} from './report-schedules.dto.js';
import { READ, ReportsService, STOCK_READ } from './reports.service.js';

const MODULE = 'reports';
const SEND_NOW_COOLDOWN_MS = 5 * 60_000;

function nextRunForCadence(cadence: ReportCadence, from = new Date()): Date {
  const next = new Date(from.getTime());
  if (cadence === 'daily') next.setUTCDate(next.getUTCDate() + 1);
  else if (cadence === 'weekly') next.setUTCDate(next.getUTCDate() + 7);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

function requiredPermissionFor(reportType: ReportType): string {
  return reportType === 'stock' ? STOCK_READ : READ;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

@Injectable()
export class ReportSchedulesService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly reports: ReportsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Verifies that `recipientUserId` is an active member of the current tenant
   * AND holds the required permission for the report (and company if scoped).
   */
  private async assertAuthorizedRecipient(
    recipientUserId: string,
    reportType: ReportType,
    companyId: string | null,
  ): Promise<{ email: string; name: string }> {
    const tenantId = TenantContext.requireTenantId();
    const membership = await this.prisma.tenantMembership.findFirst({
      where: {
        userId: recipientUserId,
        status: 'active',
        user: { isActive: true, deletedAt: null },
      },
      select: {
        user: { select: { email: true, name: true } },
      },
    });
    if (!membership) {
      throw new ForbiddenException({
        code: 'RECIPIENT_NOT_AUTHORIZED',
        message: 'Alıcı bu mağazada aktif bir kullanıcı değil',
      });
    }

    const permission = requiredPermissionFor(reportType);
    const recipientAuth: AuthUser = {
      sub: recipientUserId,
      tid: tenantId,
      perms: [],
      ver: 1,
    };

    if (companyId) {
      try {
        await this.access.assertCompanyPermission(
          recipientAuth,
          companyId,
          permission,
        );
      } catch {
        throw new ForbiddenException({
          code: 'RECIPIENT_NOT_AUTHORIZED',
          message: 'Alıcının bu firma raporu için okuma yetkisi yok',
        });
      }
    } else {
      const perms = await this.access.tenantPermissions(
        tenantId,
        recipientUserId,
      );
      if (!perms.includes('*') && !perms.includes(permission)) {
        throw new ForbiddenException({
          code: 'RECIPIENT_NOT_AUTHORIZED',
          message: 'Alıcının bu rapor için okuma yetkisi yok',
        });
      }
    }

    return membership.user;
  }

  async create(user: AuthUser, dto: CreateReportScheduleDto) {
    const tenantId = TenantContext.requireTenantId();

    if (dto.companyId) {
      await this.access.assertCompanyPermission(
        user,
        dto.companyId,
        requiredPermissionFor(dto.reportType),
      );
      const company = await this.prisma.company.findUnique({
        where: { id: dto.companyId },
        select: { id: true },
      });
      if (!company) {
        throw new NotFoundException({
          code: 'COMPANY_NOT_FOUND',
          message: 'Firma bulunamadı',
        });
      }
    }

    // A tenant-wide report needs store-wide read access (OPS-07).
    if (
      !dto.companyId &&
      (await this.access.companyScope(
        user,
        requiredPermissionFor(dto.reportType),
      )) !== null
    ) {
      throw new ForbiddenException({
        code: 'SCHEDULE_FORBIDDEN',
        message: 'Tüm firmaları kapsayan rapor için yetkiniz yok',
      });
    }

    // RPT-03 security gate: recipient MUST be an active, authorized tenant member.
    const recipient = await this.assertAuthorizedRecipient(
      dto.recipientUserId,
      dto.reportType,
      dto.companyId ?? null,
    );

    const nextRunAt = nextRunForCadence(dto.cadence);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.reportSchedule.create({
        data: {
          tenantId,
          companyId: dto.companyId ?? null,
          reportType: dto.reportType,
          format: dto.format,
          cadence: dto.cadence,
          recipientUserId: dto.recipientUserId,
          isActive: true,
          nextRunAt,
          createdBy: user.sub,
        },
      });

      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: 'ReportSchedule',
          entityId: row.id,
          actorUserId: user.sub,
          after: {
            reportType: dto.reportType,
            format: dto.format,
            cadence: dto.cadence,
            recipientUserId: dto.recipientUserId,
            companyId: dto.companyId ?? null,
          },
        },
        tx,
      );

      return row;
    });

    return {
      data: {
        ...this.serialize(created),
        recipientEmail: recipient.email,
      },
    };
  }

  /**
   * OPS-07: only the creator or a user manager may run or stop a schedule, and
   * only while they can still read what it reports on.
   */
  private async assertMayManage(
    user: AuthUser,
    schedule: {
      createdBy: string;
      companyId: string | null;
      reportType: string;
    },
  ): Promise<void> {
    const permission = requiredPermissionFor(schedule.reportType as ReportType);
    const denied = () =>
      new ForbiddenException({
        code: 'SCHEDULE_FORBIDDEN',
        message: 'Bu zamanlanmış rapor için yetkiniz yok',
      });
    if (schedule.companyId) {
      await this.access.assertCompanyPermission(
        user,
        schedule.companyId,
        permission,
      );
    } else if ((await this.access.companyScope(user, permission)) !== null) {
      throw denied();
    }
    const managesOthers =
      user.perms.includes('*') || user.perms.includes('users:manage');
    if (schedule.createdBy !== user.sub && !managesOthers) throw denied();
  }

  async list(user: AuthUser) {
    const scope = await this.access.companyScope(user, READ);
    const rows = await this.prisma.reportSchedule.findMany({
      where: scope === null ? {} : { companyId: { in: scope } },
      include: {
        recipient: {
          select: { user: { select: { email: true, name: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return {
      data: rows.map((r) => ({
        ...this.serialize(r),
        recipientEmail: r.recipient.user.email,
        recipientName: r.recipient.user.name,
      })),
    };
  }

  async deactivate(user: AuthUser, id: string) {
    const existing = await this.prisma.reportSchedule.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'SCHEDULE_NOT_FOUND',
        message: 'Zamanlanmış rapor bulunamadı',
      });
    }
    await this.assertMayManage(user, existing);

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.reportSchedule.update({
        where: { id },
        data: { isActive: false },
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: 'ReportSchedule',
          entityId: id,
          actorUserId: user.sub,
          before: { isActive: existing.isActive },
          after: { isActive: false },
        },
        tx,
      );
      return row;
    });

    return { data: this.serialize(updated) };
  }

  async sendNow(user: AuthUser, id: string) {
    const schedule = await this.prisma.reportSchedule.findUnique({
      where: { id },
    });
    if (!schedule || !schedule.isActive) {
      throw new NotFoundException({
        code: 'SCHEDULE_NOT_FOUND',
        message: 'Aktif zamanlanmış rapor bulunamadı',
      });
    }
    await this.assertMayManage(user, schedule);

    // Re-verify recipient authorization at send time (membership/role might have changed).
    const recipient = await this.assertAuthorizedRecipient(
      schedule.recipientUserId,
      schedule.reportType as ReportType,
      schedule.companyId,
    );

    const tenantId = TenantContext.requireTenantId();
    const recipientAuth: AuthUser = {
      sub: schedule.recipientUserId,
      tid: tenantId,
      perms: [requiredPermissionFor(schedule.reportType as ReportType)],
      ver: 1,
    };

    const now = new Date();
    const from = new Date(now.getTime() - 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const to = now.toISOString().slice(0, 10);

    let summaryLine: string;
    if (schedule.reportType === 'sales') {
      const sales = await this.reports.sales(recipientAuth, {
        from,
        to,
        group_by: 'day',
        ...(schedule.companyId ? { company_id: schedule.companyId } : {}),
      });
      summaryLine = `Satış Raporu (${from} - ${to}): ${sales.data.length} satır.`;
    } else {
      const stock = await this.reports.stock(recipientAuth, {
        days: 30,
        ...(schedule.companyId ? { company_id: schedule.companyId } : {}),
      });
      summaryLine = `Stok Raporu (${to}): ${stock.data.length} satır.`;
    }

    const subject = `Zamanlanmış Rapor (${schedule.reportType.toUpperCase()} / ${schedule.format.toUpperCase()})`;
    // Claimed before sending, so parallel requests cannot all pass the cooldown.
    const claim = await this.prisma.reportSchedule.updateMany({
      where: {
        id,
        isActive: true,
        OR: [
          { lastSentAt: null },
          { lastSentAt: { lt: new Date(Date.now() - SEND_NOW_COOLDOWN_MS) } },
        ],
      },
      data: { lastSentAt: now },
    });
    if (claim.count !== 1) {
      throw new HttpException(
        {
          code: 'SCHEDULE_SENT_RECENTLY',
          message: 'Bu rapor az önce gönderildi; birkaç dakika sonra deneyin',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // A failed send must not start the cooldown.
    const release = async (error: unknown): Promise<never> => {
      await this.prisma.reportSchedule.update({
        where: { id },
        data: { lastSentAt: schedule.lastSentAt },
      });
      throw error;
    };

    await this.mail
      .send({
        to: recipient.email,
        subject,
        text: `Merhaba ${recipient.name},\n\n${summaryLine}\nFormat: ${schedule.format.toUpperCase()}`,
        html: `<p>Merhaba ${escapeHtml(recipient.name)},</p><p>${escapeHtml(summaryLine)}</p><p>Format: <strong>${escapeHtml(schedule.format.toUpperCase())}</strong></p>`,
      })
      .catch(release);

    const nextRunAt = nextRunForCadence(schedule.cadence as ReportCadence, now);
    const updated = await this.prisma.reportSchedule.update({
      where: { id },
      data: { lastSentAt: now, nextRunAt },
    });

    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: 'ReportSchedule',
      entityId: id,
      actorUserId: user.sub,
      after: {
        sentToUserId: schedule.recipientUserId,
        sentAt: now.toISOString(),
      },
    });

    return {
      data: {
        ...this.serialize(updated),
        recipientEmail: recipient.email,
        summaryLine,
      },
    };
  }

  private serialize(row: {
    id: string;
    companyId: string | null;
    reportType: string;
    format: string;
    cadence: string;
    recipientUserId: string;
    isActive: boolean;
    lastSentAt: Date | null;
    nextRunAt: Date;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      companyId: row.companyId,
      reportType: row.reportType,
      format: row.format,
      cadence: row.cadence,
      recipientUserId: row.recipientUserId,
      isActive: row.isActive,
      lastSentAt: row.lastSentAt?.toISOString() ?? null,
      nextRunAt: row.nextRunAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }
}
