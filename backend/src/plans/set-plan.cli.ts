/**
 * SUB-01 operator command: changes a tenant's plan with an audit row.
 * Usage (from backend/, after build):
 *   QUEUE_WORKERS=false node dist/plans/set-plan.cli.js <tenantId> <plan> "<reason>"
 * Runs in the target tenant's context only; prints no secrets.
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { PlansService } from './plans.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function main(): Promise<number> {
  const [tenantId, plan, reason] = process.argv.slice(2);
  if (!tenantId || !UUID.test(tenantId) || !plan || !reason) {
    console.error('Kullanım: set-plan.cli.js <tenantId> <plan> "<neden>"');
    return 2;
  }
  process.env.QUEUE_WORKERS = 'false';
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const plans = app.get(PlansService);
    const r = await TenantContext.run(tenantId, () => plans.changePlan(plan, reason));
    console.log(
      r.from === r.to ? `Plan zaten ${r.to}` : `Plan değişti: ${r.from} -> ${r.to}`,
    );
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'Hata');
    return 1;
  } finally {
    await app.close();
  }
}

process.exitCode = await main();
