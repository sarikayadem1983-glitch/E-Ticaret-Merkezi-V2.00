import { describe, expect, it, vi } from 'vitest';
import { TenantContext } from '../tenancy/tenant-context.js';
import { RuleEngineService, STARTER_RULES } from './rule-engine.service.js';

const user = { sub: 'u1' } as never;
const TENANT = '11111111-1111-4111-8111-111111111111';

function build(
  opts: {
    writer?: boolean;
    rules?: unknown[];
    systemCount?: number;
    orders?: unknown[];
  } = {},
) {
  const rule = {
    count: vi.fn().mockResolvedValue(opts.systemCount ?? 4),
    createMany: vi.fn().mockResolvedValue({ count: 4 }),
    findMany: vi.fn().mockResolvedValue(opts.rules ?? []),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
  const prisma = {
    ruleEngineRule: rule,
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) =>
      fn({ ruleEngineRule: rule }),
    ),
  };
  const access = {
    hasTenantPermission: vi.fn().mockResolvedValue(opts.writer ?? true),
  };
  const audit = { record: vi.fn() };
  const orders = {
    recentForRules: vi.fn().mockResolvedValue(opts.orders ?? []),
  };
  const svc = new RuleEngineService(
    prisma as never,
    access as never,
    audit as never,
    orders as never,
  );
  return { svc, rule, audit, access, orders };
}

const run = <T>(fn: () => Promise<T>) =>
  TenantContext.run(TENANT, fn);

const dto = {
  name: 'Düşük marj',
  category: 'FINANCE' as const,
  conditions: [{ field: 'profit_margin', operator: '<', value: 5 }],
  actions: [{ type: 'FLAG_EXCEPTION', note: 'x' }],
};

describe('RuleEngineService', () => {
  it('seeds the four starter rules OFF only when the tenant has none', async () => {
    const empty = build({ systemCount: 0 });
    await run(() => empty.svc.list());
    const data = empty.rule.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(STARTER_RULES.length);
    expect(
      data.every(
        (d: { isActive: boolean; isSystem: boolean }) =>
          !d.isActive && d.isSystem,
      ),
    ).toBe(true);
    expect(empty.rule.createMany.mock.calls[0][0].skipDuplicates).toBe(true);

    const seeded = build({ systemCount: 4 });
    await run(() => seeded.svc.list());
    expect(seeded.rule.createMany).not.toHaveBeenCalled();
  });

  it('refuses writes without the tenant-level order writer permission', async () => {
    const { svc, rule } = build({ writer: false });
    await expect(run(() => svc.create(user, dto))).rejects.toMatchObject({
      response: { code: 'FORBIDDEN' },
    });
    await expect(run(() => svc.toggle(user, 'r1'))).rejects.toMatchObject({
      response: { code: 'FORBIDDEN' },
    });
    await expect(run(() => svc.remove(user, 'r1'))).rejects.toMatchObject({
      response: { code: 'FORBIDDEN' },
    });
    expect(rule.create).not.toHaveBeenCalled();
  });

  it('rejects a malformed rule before touching the database', async () => {
    const { svc, rule } = build();
    await expect(
      run(() =>
        svc.create(user, { ...dto, actions: [{ type: 'DROP_DATABASE' }] }),
      ),
    ).rejects.toMatchObject({ response: { code: 'INVALID_RULE' } });
    expect(rule.create).not.toHaveBeenCalled();
  });

  it('creates with an audit record and the tenant from the context', async () => {
    const { svc, rule, audit } = build();
    rule.create.mockResolvedValue({
      id: 'r9',
      companyId: null,
      name: dto.name,
      category: 'FINANCE',
      isActive: true,
      priority: 10,
      conditionsJson: dto.conditions,
      actionsJson: dto.actions,
      isSystem: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const r = await run(() => svc.create(user, dto));
    expect(rule.create.mock.calls[0][0].data).toMatchObject({
      tenantId: TENANT,
      createdBy: 'u1',
      priority: 10,
      isActive: true,
    });
    expect(audit.record).toHaveBeenCalledOnce();
    expect(r.data.id).toBe('r9');
  });

  it('toggles an existing rule and 404s a missing or deleted one', async () => {
    const { svc, rule } = build();
    rule.findFirst.mockResolvedValueOnce(null);
    await expect(run(() => svc.toggle(user, 'nope'))).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });
    rule.findFirst.mockResolvedValueOnce({ id: 'r1', isActive: false });
    rule.update.mockResolvedValue({
      id: 'r1',
      companyId: null,
      name: 'n',
      category: 'ORDER',
      isActive: true,
      priority: 1,
      conditionsJson: [],
      actionsJson: [],
      isSystem: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const r = await run(() => svc.toggle(user, 'r1'));
    expect(rule.update.mock.calls[0][0].data.isActive).toBe(true);
    expect(r.data.isActive).toBe(true);
  });

  it('never deletes a starter rule and soft-deletes the rest', async () => {
    const { svc, rule } = build();
    rule.findFirst.mockResolvedValueOnce({ id: 's', isSystem: true });
    await expect(run(() => svc.remove(user, 's'))).rejects.toMatchObject({
      response: { code: 'SYSTEM_RULE' },
    });
    rule.findFirst.mockResolvedValueOnce({
      id: 'u',
      isSystem: false,
      name: 'x',
      category: 'ORDER',
      isActive: true,
      priority: 1,
      conditionsJson: [],
      actionsJson: [],
      companyId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await run(() => svc.remove(user, 'u'));
    const data = rule.update.mock.calls[0][0].data;
    expect(data.deletedAt).toBeInstanceOf(Date);
    expect(data.isActive).toBe(false);
  });

  it('simulate reads active rules and recent orders and writes nothing', async () => {
    const { svc, rule, audit } = build({
      rules: [
        {
          id: 'r1',
          name: 'Zarar',
          category: 'FINANCE',
          isActive: true,
          priority: 1,
          conditionsJson: [
            { field: 'profit_margin', operator: '<', value: 10 },
          ],
          actionsJson: [{ type: 'HOLD_INVOICE' }],
        },
      ],
      orders: [
        { id: 'o1', label: 'TY-1', facts: { profit_margin: 3 } },
        { id: 'o2', label: 'TY-2', facts: { profit_margin: null } },
      ],
    });
    const r = await run(() => svc.simulate(user));
    expect(r.data.lines).toEqual([
      {
        entityId: 'o1',
        entityLabel: 'TY-1',
        ruleId: 'r1',
        ruleName: 'Zarar',
        action: 'Faturayı durdur',
      },
    ]);
    expect(rule.create).not.toHaveBeenCalled();
    expect(rule.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
