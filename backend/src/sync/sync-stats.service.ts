import { Injectable } from '@nestjs/common';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';

/** OPS-02: platform-wide sync outcome counts. Numbers only, no tenant data. */
@Injectable()
export class SyncStatsService {
  constructor(@InjectPrisma() private readonly prisma: TenantPrismaClient) {}

  async outcomesSince(since: Date): Promise<{ total: number; failed: number }> {
    return TenantContext.runAsSystem(async () => {
      const finished = { finishedAt: { gte: since } };
      const [total, failed] = await Promise.all([
        this.prisma.syncJob.count({ where: finished }),
        this.prisma.syncJob.count({ where: { ...finished, status: 'failed' } }),
      ]);
      return { total, failed };
    });
  }
}
