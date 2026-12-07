/**
 * FKC-01 operator command: turns a tenant's product subscription on or off,
 * with an audit row. Usage (from backend/, after build):
 *   QUEUE_WORKERS=false node dist/plans/set-product.cli.js <tenantId> faturakes <fk-trial|fk-starter|fk-pro|none> "<reason>"
 *   QUEUE_WORKERS=false node dist/plans/set-product.cli.js <tenantId> pazarvision <on|off> "<reason>"
 * Runs in the target tenant's context only; prints no secrets.
 */
import { HttpException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { PlansService } from './plans.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function main(): Promise<number> {
  const [tenantId, product, value, reason] = process.argv.slice(2);
  if (!tenantId || !UUID.test(tenantId) || !product || !value || !reason) {
    console.error(
      'Kullanım: set-product.cli.js <tenantId> <ürün> <değer> "<neden>"',
    );
    return 2;
  }
  process.env.QUEUE_WORKERS = 'false';
  let app:
    | Awaited<ReturnType<typeof NestFactory.createApplicationContext>>
    | undefined;
  try {
    app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error', 'warn'],
    });
    const plans = app.get(PlansService);
    const r = await TenantContext.run(tenantId, () =>
      plans.changeProduct(product, value, reason),
    );
    console.log(
      r.from === r.to
        ? `${product} zaten ${r.to}`
        : `${product} değişti: ${r.from} -> ${r.to}`,
    );
    return 0;
  } catch (e) {
    // Only our own (HTTP) errors are shown; anything else may carry query text.
    console.error(
      e instanceof HttpException ? e.message : 'Hata: ürün değiştirilemedi',
    );
    return 1;
  } finally {
    await app?.close();
  }
}

process.exitCode = await main();
