import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { MembershipsRepository } from '../memberships/memberships.repository.js';
import type { ModuleCode } from '../plans/modules.catalog.js';
import { PlansService } from '../plans/plans.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { PlatformAdminService } from './platform-admin.service.js';
import { REQUEST_TTL_MS } from './support-access.service.js';

export const STORES_PER_PAGE = 20;

/**
 * OPS-04: the operator's view of the stores. Listing store ids is the only
 * cross-tenant read; everything about one store is read inside that store's own
 * context through the owning modules. Every action is recorded twice: in the
 * platform log and in the store's own audit log.
 */
@Injectable()
export class PlatformStoresService {
  private readonly logger = new Logger('Platform');

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly admins: PlatformAdminService,
    private readonly tenants: TenantsService,
    private readonly companies: CompaniesService,
    private readonly memberships: MembershipsRepository,
    private readonly plans: PlansService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  async list(adminId: string, search: string, page: number) {
    const { rows, total } = await TenantContext.runAsSystem(() =>
      this.tenants.listPage(this.prisma, search, page, STORES_PER_PAGE),
    );
    const data = await Promise.all(
      rows.map((store) =>
        TenantContext.run(store.id, async () => {
          const [companies, users, owners, portals] = await Promise.all([
            this.companies.countActive(),
            this.memberships.countActive(),
            this.memberships.ownerEmails(),
            this.tenants.openModules(this.prisma, store.id),
          ]);
          return { ...store, companies, users, owners, portals };
        }),
      ),
    );
    await this.admins.record('stores_listed', adminId);
    return { data, meta: { page, perPage: STORES_PER_PAGE, total } };
  }

  /** Suspend or resume. Takes effect on the next request; nothing is deleted. */
  async setActive(
    adminId: string,
    tenantId: string,
    active: boolean,
    reason: string,
    code: string,
  ): Promise<void> {
    await this.admins.confirmCode(adminId, code);
    const action = active ? 'store_resumed' : 'store_suspended';
    const { changed, owners } = await this.inStore(tenantId, async () => {
      // Read first: nothing may stand between the commit and the e-mail.
      const owners = await this.memberships.ownerEmails();
      const changed = await this.prisma.$transaction(async (tx) => {
        if (!(await this.tenants.setActive(tx, tenantId, active))) return false;
        // Consent given before a suspension does not survive it.
        const revoked = active
          ? 0
          : (
              await tx.supportAccessGrant.updateMany({
                // Only what is still open: lapsed history stays as it was.
                where: {
                  OR: [
                    { status: 'approved', expiresAt: { gt: new Date() } },
                    {
                      status: 'pending',
                      createdAt: {
                        gt: new Date(Date.now() - REQUEST_TTL_MS),
                      },
                    },
                  ],
                },
                data: { status: 'revoked', revokedAt: new Date() },
              })
            ).count;
        await this.audit.record(
          {
            action: 'UPDATE',
            module: 'platform',
            entityType: 'Tenant',
            entityId: tenantId,
            actorUserId: null,
            origin: false,
            before: { active: !active },
            after: {
              active,
              reason,
              platformAdminId: adminId,
              ...(revoked ? { revokedSupportGrants: revoked } : {}),
            },
          },
          tx,
        );
        await this.admins.record(action, adminId, { tenantId, reason }, tx);
        return true;
      });
      return { changed, owners };
    });
    // Repeating the current state changes nothing and sends nothing.
    if (!changed) {
      await this.admins.record(`${action}_noop`, adminId, { tenantId });
      return;
    }
    await this.tellOwners(owners, active, reason);
  }

  /** Opens or closes portals of one or many stores; each store is its own transaction. */
  async setModules(
    adminId: string,
    tenantIds: string[],
    modules: ModuleCode[],
    status: 'active' | 'disabled',
    reason: string,
  ) {
    const failed: { tenantId: string; message: string }[] = [];
    for (const tenantId of tenantIds) {
      try {
        await this.inStore(tenantId, () =>
          this.plans.setModules(modules, status, reason, adminId, null, (tx) =>
            this.admins.record(
              'portals_changed',
              adminId,
              { tenantId, modules, status, reason },
              tx,
            ),
          ),
        );
      } catch (error) {
        const http = error as { getStatus?: () => number; message?: string };
        // A refusal is reported per store; anything unexpected stops the run.
        if (typeof http.getStatus !== 'function') throw error;
        await this.admins.record('portals_refused', adminId, {
          tenantId,
          modules,
          status,
        });
        failed.push({ tenantId, message: http.message ?? 'Reddedildi' });
      }
    }
    return { changed: tenantIds.length - failed.length, failed };
  }

  /** Runs `work` in the store's own context; unknown or deleted stores are 404. */
  private inStore<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run(tenantId, async () => {
      if ((await this.tenants.plan(this.prisma, tenantId)) === null) {
        throw new NotFoundException('Mağaza bulunamadı');
      }
      return work();
    });
  }

  /** The action stands even when the e-mail cannot be sent. */
  private async tellOwners(to: string[], active: boolean, reason: string) {
    const text = active
      ? 'Mağazanızın erişimi yeniden açıldı.'
      : `Mağazanızın erişimi geçici olarak askıya alındı. Gerekçe: ${reason}\nVerileriniz silinmedi. Ayrıntı için destekle iletişime geçin.`;
    const escaped = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    for (const address of to) {
      try {
        await this.mail.send({
          to: address,
          subject: active ? 'Mağaza erişimi açıldı' : 'Mağaza askıya alındı',
          text,
          html: `<p>${escaped.replaceAll('\n', '<br>')}</p>`,
        });
      } catch {
        this.logger.warn('Mağaza sahibine e-posta gönderilemedi');
      }
    }
  }
}
