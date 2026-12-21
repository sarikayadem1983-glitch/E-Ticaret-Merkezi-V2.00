import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OrdersService } from './orders.service.js';

type Row = {
  id: string;
  companyId: string;
  status: string;
  packStatus: string;
};

function setup(rows: Row[], denied: string[] = []) {
  const updateMany = vi.fn(() => Promise.resolve({ count: 0 }));
  const prisma = {
    order: { findMany: vi.fn(() => Promise.resolve(rows)), updateMany },
  };
  const access = {
    assertCompanyPermission: vi.fn((_u: unknown, companyId: string) => {
      if (denied.includes(companyId))
        return Promise.reject(
          companyId === 'c-missing'
            ? new NotFoundException()
            : new ForbiddenException(),
        );
      return Promise.resolve();
    }),
  };
  const svc = new OrdersService(
    prisma as never,
    access as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { svc, updateMany, user: { sub: 'u1' } as never };
}

const row = (over: Partial<Row>): Row => ({
  id: 'o1',
  companyId: 'c1',
  status: 'created',
  packStatus: 'PENDING',
  ...over,
});

describe('OrdersService.sendToPack', () => {
  it('queues pending unshipped orders only', async () => {
    const { svc, updateMany, user } = setup([
      row({ id: 'a' }),
      row({ id: 'b', packStatus: 'IN_QUEUE' }),
      row({ id: 'c', packStatus: 'PACKED' }),
      row({ id: 'd', status: 'shipped' }),
    ]);
    const res = await svc.sendToPack(user, ['a', 'b', 'c', 'd']);
    expect(res).toEqual({ queued: 1, skipped: 3 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a'] }, packStatus: 'PENDING' },
      data: { packStatus: 'IN_QUEUE' },
    });
  });

  it('skips orders of companies the member cannot write', async () => {
    const { svc, updateMany, user } = setup(
      [
        row({ id: 'a' }),
        row({ id: 'b', companyId: 'c2' }),
        row({ id: 'e', companyId: 'c-missing' }),
      ],
      ['c2', 'c-missing'],
    );
    const res = await svc.sendToPack(user, ['a', 'b', 'e', 'x']);
    expect(res).toEqual({ queued: 1, skipped: 3 });
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('does not write when nothing is queueable', async () => {
    const { svc, updateMany, user } = setup([row({ packStatus: 'PACKED' })]);
    const res = await svc.sendToPack(user, ['o1', 'o1']);
    expect(res).toEqual({ queued: 0, skipped: 1 });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
