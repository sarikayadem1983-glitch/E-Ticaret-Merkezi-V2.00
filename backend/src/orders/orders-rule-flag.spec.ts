import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { OrdersService, READ, WRITE } from './orders.service.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const user = { sub: 'u1' } as never;
const NOW = new Date('2026-12-22T12:00:00Z');

function build() {
  const order = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  };
  const tx = { order };
  const prisma = {
    order,
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const access = {
    companyScope: vi.fn().mockResolvedValue(null),
    assertCompanyPermission: vi.fn().mockResolvedValue(undefined),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const products = { variantDesis: vi.fn().mockResolvedValue(new Map()) };
  const svc = new OrdersService(
    prisma as never,
    access as never,
    audit as never,
    {} as never,
    products as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { svc, order, tx, access, audit, products };
}

const run = <T>(fn: () => Promise<T>) => TenantContext.run(TENANT, fn);

describe('OrdersService rule flag & economics behavior', () => {
  describe('setEconomics', () => {
    it('keeps RULE_FLAG and its note when no more urgent exception is detected', async () => {
      const { svc, order } = build();
      order.findFirst.mockResolvedValue({
        status: 'created',
        slaDeadline: new Date(NOW.getTime() + 5 * 3_600_000),
        exceptionType: 'RULE_FLAG',
      });
      order.update.mockResolvedValue({});

      const res = await run(() =>
        svc.setEconomics('o1', {
          netProfit: '25.00',
          profitMargin: '12.50',
          now: NOW,
        }),
      );

      expect(res).toEqual({ exceptionType: 'RULE_FLAG' });
      expect(order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { netProfit: '25.00', profitMargin: '12.50' },
      });
    });

    it('does not touch the exception columns when there was none and none is found', async () => {
      const { svc, order } = build();
      order.findFirst.mockResolvedValue({
        status: 'created',
        slaDeadline: new Date(NOW.getTime() + 5 * 3_600_000),
        exceptionType: null,
      });
      order.update.mockResolvedValue({});

      const res = await run(() =>
        svc.setEconomics('o1', {
          netProfit: '25.00',
          profitMargin: '12.50',
          now: NOW,
        }),
      );

      expect(res).toEqual({ exceptionType: null });
      expect(order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { netProfit: '25.00', profitMargin: '12.50' },
      });
    });

    it('overwrites RULE_FLAG when LOSS_ORDER is detected', async () => {
      const { svc, order } = build();
      order.findFirst.mockResolvedValue({
        status: 'created',
        slaDeadline: null,
        exceptionType: 'RULE_FLAG',
      });
      order.update.mockResolvedValue({});

      const res = await run(() =>
        svc.setEconomics('o1', {
          netProfit: '-10.00',
          profitMargin: '-5.00',
          now: NOW,
        }),
      );

      expect(res).toEqual({ exceptionType: 'LOSS_ORDER' });
      expect(order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: {
          netProfit: '-10.00',
          profitMargin: '-5.00',
          exceptionType: 'LOSS_ORDER',
          exceptionNote: 'Net kâr sıfırın altında',
        },
      });
    });

    it('overwrites RULE_FLAG when SLA_CRITICAL is detected', async () => {
      const { svc, order } = build();
      order.findFirst.mockResolvedValue({
        status: 'created',
        slaDeadline: new Date(NOW.getTime() + 20 * 60_000),
        exceptionType: 'RULE_FLAG',
      });
      order.update.mockResolvedValue({});

      const res = await run(() =>
        svc.setEconomics('o1', {
          netProfit: '25.00',
          profitMargin: '12.50',
          now: NOW,
        }),
      );

      expect(res).toEqual({ exceptionType: 'SLA_CRITICAL' });
      expect(order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: {
          netProfit: '25.00',
          profitMargin: '12.50',
          exceptionType: 'SLA_CRITICAL',
          exceptionNote: 'Kargo süresine 1 saatten az kaldı',
        },
      });
    });

    it('continues to preserve STOCK_CONFLICT even when a loss is detected', async () => {
      const { svc, order } = build();
      order.findFirst.mockResolvedValue({
        status: 'created',
        slaDeadline: null,
        exceptionType: 'STOCK_CONFLICT',
      });
      order.update.mockResolvedValue({});

      const res = await run(() =>
        svc.setEconomics('o1', {
          netProfit: '-10.00',
          profitMargin: '-5.00',
          now: NOW,
        }),
      );

      expect(res).toEqual({ exceptionType: 'STOCK_CONFLICT' });
      expect(order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { netProfit: '-10.00', profitMargin: '-5.00' },
      });
    });
  });

  describe('recentForRules', () => {
    it('returns companyId, exceptionType and unshipped flag and defaults to orders:read scope', async () => {
      const { svc, order, access } = build();
      access.companyScope.mockResolvedValue(['c1']);
      order.findMany.mockResolvedValue([
        {
          id: 'o1',
          companyId: 'c1',
          status: 'created',
          exceptionType: null,
          invoiceHoldAt: null,
          suggestedCarrier: null,
          cargoProvider: null,
          channel: 'manual',
          externalOrderNo: 'ORD-1',
          total: new Prisma.Decimal('100.00'),
          netProfit: new Prisma.Decimal('15.00'),
          profitMargin: new Prisma.Decimal('15.00'),
          customerId: null,
          orderedAt: NOW,
        },
        {
          id: 'o2',
          companyId: 'c1',
          status: 'shipped',
          exceptionType: 'LOSS_ORDER',
          invoiceHoldAt: null,
          suggestedCarrier: null,
          cargoProvider: null,
          channel: 'trendyol',
          externalOrderNo: 'ORD-2',
          total: new Prisma.Decimal('50.00'),
          netProfit: new Prisma.Decimal('-5.00'),
          profitMargin: new Prisma.Decimal('-10.00'),
          customerId: null,
          orderedAt: NOW,
        },
      ]);

      const rows = await run(() => svc.recentForRules(user, 20));
      expect(access.companyScope).toHaveBeenCalledWith(user, READ);
      expect(rows).toEqual([
        {
          id: 'o1',
          companyId: 'c1',
          status: 'created',
          suggestedCarrier: null,
          cargoProvider: null,
          exceptionType: null,
          invoiceHoldAt: null,
          invoiced: false,
          unshipped: true,
          label: 'ORD-1',
          facts: {
            channel: 'manual',
            order_total: 100,
            net_profit: 15,
            profit_margin: 15,
            same_customer_orders_2h: null,
            desi: null,
          },
        },
        {
          id: 'o2',
          companyId: 'c1',
          status: 'shipped',
          suggestedCarrier: null,
          cargoProvider: null,
          exceptionType: 'LOSS_ORDER',
          invoiceHoldAt: null,
          invoiced: false,
          unshipped: false,
          label: 'ORD-2',
          facts: {
            channel: 'trendyol',
            order_total: 50,
            net_profit: -5,
            profit_margin: -10,
            same_customer_orders_2h: null,
            desi: null,
          },
        },
      ]);
    });

    it('sums desi over the lines, and leaves it unknown when one is missing', async () => {
      const { svc, order, products } = build();
      products.variantDesis.mockResolvedValue(
        new Map([
          ['v1', '1.25'],
          ['v2', '10.00'],
          ['v3', null],
        ]),
      );
      const row = (id: string, items: object[]) => ({
        id,
        companyId: 'c1',
        status: 'created',
        exceptionType: null,
        invoiceHoldAt: null,
        suggestedCarrier: null,
        cargoProvider: null,
        channel: 'trendyol',
        externalOrderNo: id,
        total: new Prisma.Decimal('1.00'),
        netProfit: null,
        profitMargin: null,
        customerId: null,
        orderedAt: NOW,
        items,
      });
      order.findMany.mockResolvedValue([
        row('all', [
          { variantId: 'v1', quantity: 3 },
          { variantId: 'v2', quantity: 2 },
        ]),
        row('missing', [
          { variantId: 'v1', quantity: 1 },
          { variantId: 'v3', quantity: 1 },
        ]),
        row('unlinked', [{ variantId: null, quantity: 1 }]),
      ]);
      const rows = await run(() => svc.recentForRules(user, 20));
      expect(rows.map((r) => r.facts.desi)).toEqual([23.75, null, null]);
      expect(products.variantDesis).toHaveBeenCalledOnce();
    });

    it('uses the requested permission and unshipped filter when passed', async () => {
      const { svc, order, access } = build();
      access.companyScope.mockResolvedValue(['c1', 'c2']);
      order.findMany.mockResolvedValue([]);

      await run(() =>
        svc.recentForRules(user, 100, WRITE, { unshippedOnly: true }),
      );
      expect(access.companyScope).toHaveBeenCalledWith(user, WRITE);
      expect(order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            companyId: { in: ['c1', 'c2'] },
            status: {
              in: [
                'awaiting',
                'created',
                'picking',
                'invoiced',
                'unpacked',
                'repack',
              ],
            },
          },
          take: 100,
        }),
      );
    });
  });

  describe('flagByRule', () => {
    it('conditionally updates only unshipped unflagged orders and truncates note to 500 chars', async () => {
      const { svc, tx, order } = build();
      order.updateMany.mockResolvedValueOnce({ count: 1 });
      const longNote = 'x'.repeat(620);

      const ok = await run(() => svc.flagByRule('o1', longNote, tx as never));
      expect(ok).toBe(true);
      expect(order.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'o1',
          exceptionType: null,
          status: {
            in: [
              'awaiting',
              'created',
              'picking',
              'invoiced',
              'unpacked',
              'repack',
            ],
          },
        },
        data: {
          exceptionType: 'RULE_FLAG',
          exceptionNote: 'x'.repeat(500),
        },
      });

      order.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        run(() => svc.flagByRule('o1', 'note', tx as never)),
      ).resolves.toBe(false);
    });
  });

  describe('clearRuleFlag', () => {
    it('clears RULE_FLAG and writes audit when member has orders:write on the company', async () => {
      const { svc, order, access, audit, tx } = build();
      order.findFirst.mockResolvedValue({
        id: 'o1',
        companyId: 'c1',
        exceptionType: 'RULE_FLAG',
        exceptionNote: 'Marj < %10',
      });
      order.updateMany.mockResolvedValue({ count: 1 });

      const res = await run(() => svc.clearRuleFlag(user, 'o1'));
      expect(access.assertCompanyPermission).toHaveBeenCalledWith(
        user,
        'c1',
        WRITE,
      );
      expect(order.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', exceptionType: 'RULE_FLAG' },
        data: { exceptionType: null, exceptionNote: null },
      });
      expect(audit.record).toHaveBeenCalledWith(
        {
          action: 'UPDATE',
          module: 'orders',
          entityType: 'Order',
          entityId: 'o1',
          before: { exceptionType: 'RULE_FLAG', exceptionNote: 'Marj < %10' },
          after: { exceptionType: null, exceptionNote: null },
        },
        tx,
      );
      expect(res).toEqual({ data: { id: 'o1', cleared: true } });
    });

    it('returns 404 for non-RULE_FLAG exceptions or missing orders and 403 without write permission', async () => {
      const { svc, order, access, audit } = build();
      order.findFirst.mockResolvedValueOnce({
        id: 'o1',
        companyId: 'c1',
        exceptionType: 'LOSS_ORDER',
        exceptionNote: 'Zarar',
      });
      await expect(run(() => svc.clearRuleFlag(user, 'o1'))).rejects.toThrow(
        NotFoundException,
      );
      expect(order.updateMany).not.toHaveBeenCalled();

      order.findFirst.mockResolvedValueOnce({
        id: 'o2',
        companyId: 'c1',
        exceptionType: 'RULE_FLAG',
        exceptionNote: 'Not',
      });
      access.assertCompanyPermission.mockRejectedValueOnce(
        new ForbiddenException('Yetki yok'),
      );
      await expect(run(() => svc.clearRuleFlag(user, 'o2'))).rejects.toThrow(
        ForbiddenException,
      );
      expect(audit.record).not.toHaveBeenCalled();
    });
  });
});
