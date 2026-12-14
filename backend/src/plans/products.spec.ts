import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FATURAKES_PLANS,
  faturakesPlanFor,
  hasProduct,
  isFaturakesPlanCode,
  isProductCode,
} from './products.catalog.js';

const root = join(import.meta.dirname, '..');
function sources(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) {
        if (n !== 'generated') walk(p);
      } else if (n.endsWith('.ts') && !n.endsWith('.spec.ts')) {
        files.push(p);
      }
    }
  };
  walk(root);
  return files;
}
const rel = (f: string) => relative(root, f).split(sep).join('/');

describe('product catalog (FKC-01)', () => {
  it('has unique FaturaKes plan codes', () => {
    expect(new Set(FATURAKES_PLANS.map((p) => p.code)).size).toBe(
      FATURAKES_PLANS.length,
    );
  });

  it('grants nothing for unknown or missing FaturaKes plans (fail-closed)', () => {
    expect(faturakesPlanFor('fk-pro')?.code).toBe('fk-pro');
    expect(faturakesPlanFor('gold')).toBeNull();
    expect(faturakesPlanFor(null)).toBeNull();
    expect(isFaturakesPlanCode('fk-trial')).toBe(true);
    expect(isFaturakesPlanCode('pro')).toBe(false);
    expect(isProductCode('faturakes')).toBe(true);
    expect(isProductCode('other')).toBe(false);
  });

  it('checks each product independently', () => {
    const fkOnly = { pazarvisionEnabled: false, faturakesPlan: 'fk-trial' };
    const pvOnly = { pazarvisionEnabled: true, faturakesPlan: null };
    const stale = { pazarvisionEnabled: false, faturakesPlan: 'retired-plan' };
    expect(hasProduct(fkOnly, 'faturakes')).toBe(true);
    expect(hasProduct(fkOnly, 'pazarvision')).toBe(false);
    expect(hasProduct(pvOnly, 'pazarvision')).toBe(true);
    expect(hasProduct(pvOnly, 'faturakes')).toBe(false);
    expect(hasProduct(stale, 'faturakes')).toBe(false);
  });
});

describe('product writes and scope (FKC-01)', () => {
  it('only PlansService changes product entitlements', () => {
    const callers = sources()
      .filter((f) =>
        /\.(setFaturakesPlan|setPazarvisionEnabled)\(/.test(
          readFileSync(f, 'utf8'),
        ),
      )
      .map(rel)
      .sort();
    expect(callers).toEqual([
      'plans/plans.service.ts',
      'tenants/tenants.service.ts',
    ]);
  });

  // Any change here widens what a FaturaKes-only tenant can reach: review it.
  it('opens exactly these controllers to FaturaKes Cloud', () => {
    const shared = sources()
      .filter((f) => f.endsWith('.controller.ts'))
      .filter((f) =>
        /@Products\([^)]*'faturakes'/.test(readFileSync(f, 'utf8')),
      )
      .map(rel)
      .sort();
    expect(shared).toEqual([
      'audit/audit.controller.ts',
      'auth/auth.controller.ts',
      'auth/two-factor.controller.ts',
      'channels/channels.controller.ts',
      'companies/companies.controller.ts',
      'e-invoice/e-invoice.controller.ts',
      'health/health.controller.ts',
      'invitations/invitations.controller.ts',
      'orders/orders.controller.ts',
      'payments/billing.controller.ts',
      'plans/plans.controller.ts',
      'recovery/recovery.controller.ts',
      'sync/connection-test.controller.ts',
      'sync/sync.controller.ts',
      'users/users.controller.ts',
    ]);
  });

  it('drops the product check only for buying portals and support consent', () => {
    const files = sources().filter(
      (f) =>
        f.endsWith('.controller.ts') &&
        readFileSync(f, 'utf8').includes('@AnyProduct()'),
    );
    // OPS-04: a store must be able to reject or revoke support access even
    // after its portals expired.
    expect(files.map(rel)).toEqual([
      'payments/billing.controller.ts',
      'platform/support.controller.ts',
    ]);
    expect(
      files.map(
        (f) => readFileSync(f, 'utf8').match(/@AnyProduct\(\)/g)?.length,
      ),
    ).toEqual([3, 1]);
  });

  it('shares only order reads, never order writes', () => {
    const src = readFileSync(join(root, 'orders/orders.controller.ts'), 'utf8');
    expect(src).not.toMatch(/@Products\([^)]*\)\s*@Controller/);
    const tagged = [
      ...src.matchAll(/@(Get|Post|Patch|Put|Delete)\([^)]*\)\s*@Products\(/g),
    ];
    expect(tagged.map((m) => m[1])).toEqual(['Get', 'Get']);
  });

  it('registers ProductGuard after authentication and permissions', () => {
    const mod = readFileSync(join(root, 'auth/auth.module.ts'), 'utf8');
    const order = ['JwtAuthGuard', 'PermissionsGuard', 'ProductGuard'].map(
      (g) => mod.indexOf(`useClass: ${g}`),
    );
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
