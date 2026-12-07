import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '../database/prisma.service.js';
import type { TenantProducts } from '../plans/products.catalog.js';
import type { TenantsService } from '../tenants/tenants.service.js';
import { IS_PUBLIC, PRODUCTS_KEY } from './decorators.js';
import { ProductGuard } from './guards.js';

const TID = '11111111-1111-4111-8111-111111111111';

interface Opts {
  meta?: Record<string, unknown>;
  user?: { tid?: string };
  products?: TenantProducts | null | Error;
}

function setup(opts: Opts) {
  const reflector = {
    getAllAndOverride: (key: string) => opts.meta?.[key],
  } as unknown as Reflector;
  const products = vi.fn(() =>
    opts.products instanceof Error
      ? Promise.reject(opts.products)
      : Promise.resolve(opts.products ?? null),
  );
  const guard = new ProductGuard(
    reflector,
    { products } as unknown as TenantsService,
    {} as TenantPrismaClient,
  );
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: opts.user }) }),
  } as unknown as ExecutionContext;
  return { run: () => guard.canActivate(ctx), products };
}

const pvOnly = { pazarvisionEnabled: true, faturakesPlan: null };
const fkOnly = { pazarvisionEnabled: false, faturakesPlan: 'fk-trial' };

describe('ProductGuard (FKC-01)', () => {
  it('skips public endpoints without a lookup', async () => {
    const s = setup({ meta: { [IS_PUBLIC]: true } });
    await expect(s.run()).resolves.toBe(true);
    expect(s.products).not.toHaveBeenCalled();
  });

  it('requires pazarvision on untagged endpoints', async () => {
    await expect(
      setup({ user: { tid: TID }, products: pvOnly }).run(),
    ).resolves.toBe(true);
    await expect(
      setup({ user: { tid: TID }, products: fkOnly }).run(),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows any listed product on tagged endpoints', async () => {
    const s = setup({
      meta: { [PRODUCTS_KEY]: ['pazarvision', 'faturakes'] },
      user: { tid: TID },
      products: fkOnly,
    });
    await expect(s.run()).resolves.toBe(true);
  });

  const denied: [string, Opts][] = [
    ['no user', { products: pvOnly }],
    ['no tenant id', { user: {}, products: pvOnly }],
    ['missing or deleted tenant', { user: { tid: TID }, products: null }],
    [
      'unknown stored FaturaKes plan',
      {
        meta: { [PRODUCTS_KEY]: ['faturakes'] },
        user: { tid: TID },
        products: { pazarvisionEnabled: false, faturakesPlan: 'retired' },
      },
    ],
  ];
  it.each(denied)('denies: %s', async (_name, opts) => {
    await expect(setup(opts).run()).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies when the lookup fails', async () => {
    await expect(
      setup({ user: { tid: TID }, products: new Error('db down') }).run(),
    ).rejects.toThrow('db down');
  });
});
