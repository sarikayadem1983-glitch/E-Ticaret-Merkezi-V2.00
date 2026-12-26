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
    logs?: { ruleId: string; entityId: string; actionTaken: string }[];
    flagResult?: boolean;
    holdResult?: boolean;
    invoiceOut?: boolean;
    /** Publishable stock per variant; null = the company has no warehouse. */
    stock?: Record<string, number> | null;
    catalogWriter?: boolean;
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
  const log = {
    // First read: every log of the orders. Later reads: the per-action check under the row lock.
    findMany: vi
      .fn()
      .mockResolvedValue([])
      .mockResolvedValueOnce(opts.logs ?? []),
    create: vi.fn().mockResolvedValue({ id: 'l1' }),
  };
  const tx = { ruleEngineRule: rule, ruleEngineLog: log };
  const prisma = {
    ruleEngineRule: rule,
    ruleEngineLog: log,
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const access = {
    hasTenantPermission: vi.fn(async (_sub: string, permission: string) =>
      permission === 'products:write'
        ? (opts.catalogWriter ?? true)
        : (opts.writer ?? true),
    ),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const orders = {
    recentForRules: vi.fn().mockResolvedValue(opts.orders ?? []),
    flagByRule: vi.fn().mockResolvedValue(opts.flagResult ?? true),
    suggestCarrierByRule: vi.fn().mockResolvedValue(true),
    holdInvoiceByRule: vi.fn().mockResolvedValue(opts.holdResult ?? true),
  };
  const invoices = {
    hasOutgoingSalesInvoice: vi
      .fn()
      .mockResolvedValue(opts.invoiceOut ?? false),
  };
  const automations = {
    suggestFromRule: vi.fn().mockResolvedValue({ created: 1, skipped: {} }),
    deactivateBySourceRule: vi.fn().mockResolvedValue(undefined),
    liveSourceRuleIds: vi.fn().mockResolvedValue([]),
  };
  const products = {
    productVariantsForRules: vi.fn().mockResolvedValue([
      { id: 'p-low', variantIds: ['v1', 'v2'] },
      { id: 'p-high', variantIds: ['v3'] },
      { id: 'p-unknown', variantIds: ['v4'] },
    ]),
    syncTitleSuffix: vi.fn().mockResolvedValue({ added: 1, removed: 0 }),
    clearTitleSuffixForRule: vi.fn().mockResolvedValue(0),
    titleSuffixRuleIds: vi.fn().mockResolvedValue([]),
  };
  const inventory = {
    publishableTotals: vi.fn(async () =>
      opts.stock === null ? null : new Map(Object.entries(opts.stock ?? {})),
    ),
  };
  const companies = { activeIds: vi.fn().mockResolvedValue(['c1']) };
  const svc = new RuleEngineService(
    prisma as never,
    access as never,
    audit as never,
    orders as never,
    invoices as never,
    automations as never,
    products as never,
    inventory as never,
    companies as never,
  );
  return { svc, rule, log, audit, access, orders, tx, automations, products };
}

const run = <T>(fn: () => Promise<T>) => TenantContext.run(TENANT, fn);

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

  it('simulate enforces companyId filter on company-scoped rules', async () => {
    const { svc } = build({
      rules: [
        {
          id: 'r-c1',
          companyId: 'c1',
          name: 'C1 Kuralı',
          category: 'FINANCE',
          isActive: true,
          priority: 1,
          conditionsJson: [
            { field: 'profit_margin', operator: '<', value: 10 },
          ],
          actionsJson: [{ type: 'FLAG_EXCEPTION', note: 'C1 marj' }],
        },
        {
          id: 'r-all',
          companyId: null,
          name: 'Genel Kural',
          category: 'FINANCE',
          isActive: true,
          priority: 2,
          conditionsJson: [
            { field: 'profit_margin', operator: '<', value: 10 },
          ],
          actionsJson: [{ type: 'FLAG_EXCEPTION', note: 'Genel marj' }],
        },
      ],
      orders: [
        {
          id: 'o1',
          companyId: 'c1',
          exceptionType: null,
          unshipped: true,
          label: 'O-1',
          facts: { profit_margin: 3 },
        },
        {
          id: 'o2',
          companyId: 'c2',
          exceptionType: null,
          unshipped: true,
          label: 'O-2',
          facts: { profit_margin: 3 },
        },
      ],
    });
    const r = await run(() => svc.simulate(user));
    expect(r.data.lines.map((l) => `${l.entityId}:${l.ruleId}`)).toEqual([
      'o1:r-c1',
      'o1:r-all',
      'o2:r-all',
    ]);
  });

  describe('apply', () => {
    it('refuses callers without tenant-level orders:write', async () => {
      const { svc, orders, log } = build({ writer: false });
      await expect(run(() => svc.apply(user))).rejects.toMatchObject({
        response: { code: 'FORBIDDEN' },
      });
      expect(orders.recentForRules).not.toHaveBeenCalled();
      expect(orders.flagByRule).not.toHaveBeenCalled();
      expect(log.create).not.toHaveBeenCalled();
    });

    it('applies company-scoped rules only to orders of that company', async () => {
      const { svc, orders, log, audit } = build({
        rules: [
          {
            id: 'r-c1',
            companyId: 'c1',
            name: 'Yalnız C1',
            category: 'FINANCE',
            isActive: true,
            priority: 1,
            conditionsJson: [
              { field: 'profit_margin', operator: '<', value: 10 },
            ],
            actionsJson: [{ type: 'FLAG_EXCEPTION', note: 'C1 uyarısı' }],
          },
        ],
        orders: [
          {
            id: 'o1',
            companyId: 'c1',
            exceptionType: null,
            unshipped: true,
            label: 'O-1',
            facts: { profit_margin: 2 },
          },
          {
            id: 'o2',
            companyId: 'c2',
            exceptionType: null,
            unshipped: true,
            label: 'O-2',
            facts: { profit_margin: 2 },
          },
        ],
      });

      const res = await run(() => svc.apply(user));
      expect(orders.recentForRules).toHaveBeenCalledWith(
        user,
        100,
        'orders:write',
        { unshippedOnly: true },
      );
      expect(res.data).toEqual({
        rules: 1,
        orders: 2,
        flagged: 1,
        alreadyFlagged: 0,
        skippedByLog: 0,
        held: 0,
        carriersSuggested: 0,
        priceSuggestions: 0,
        titleSuffixAdded: 0,
        titleSuffixRemoved: 0,
        unsupportedActions: 0,
      });
      expect(orders.flagByRule).toHaveBeenCalledTimes(1);
      expect(orders.flagByRule).toHaveBeenCalledWith(
        'o1',
        'C1 uyarısı',
        expect.anything(),
      );
      expect(log.create).toHaveBeenCalledTimes(1);
      expect(audit.record).toHaveBeenCalledTimes(1);
    });

    it('writes the highest-priority (lowest priority number) rule note once per order', async () => {
      const { svc, orders, log } = build({
        rules: [
          {
            id: 'r-low',
            companyId: null,
            name: 'İkinci Öncelik',
            category: 'FINANCE',
            isActive: true,
            priority: 10,
            conditionsJson: [
              { field: 'profit_margin', operator: '<', value: 10 },
            ],
            actionsJson: [{ type: 'FLAG_EXCEPTION', note: 'Düşük öncelik' }],
          },
          {
            id: 'r-high',
            companyId: null,
            name: 'Birinci Öncelik',
            category: 'FINANCE',
            isActive: true,
            priority: 1,
            conditionsJson: [
              { field: 'profit_margin', operator: '<', value: 10 },
            ],
            actionsJson: [{ type: 'FLAG_EXCEPTION', note: 'Yüksek öncelik' }],
          },
        ],
        orders: [
          {
            id: 'o1',
            companyId: 'c1',
            exceptionType: null,
            unshipped: true,
            label: 'O-1',
            facts: { profit_margin: 1 },
          },
        ],
      });

      const res = await run(() => svc.apply(user));
      expect(res.data).toEqual({
        rules: 2,
        orders: 1,
        flagged: 1,
        alreadyFlagged: 0,
        skippedByLog: 0,
        held: 0,
        carriersSuggested: 0,
        priceSuggestions: 0,
        titleSuffixAdded: 0,
        titleSuffixRemoved: 0,
        unsupportedActions: 0,
      });
      expect(orders.flagByRule).toHaveBeenCalledTimes(1);
      expect(orders.flagByRule).toHaveBeenCalledWith(
        'o1',
        'Yüksek öncelik',
        expect.anything(),
      );
      // Both matching rules are logged, so neither flags again after a clear.
      expect(log.create.mock.calls.map((c) => c[0].data.ruleId)).toEqual([
        'r-high',
        'r-low',
      ]);
      expect(log.create.mock.calls[0][0].data).toMatchObject({
        tenantId: TENANT,
        ruleId: 'r-high',
        entityType: 'ORDER',
        entityId: 'o1',
        isDryRun: false,
      });
    });

    it('holds the invoice and only counts the actions it cannot run', async () => {
      const { svc, orders, log, audit } = build({
        rules: [
          {
            id: 'r-unsup',
            companyId: null,
            name: 'Desteklenmeyenler',
            category: 'FINANCE',
            isActive: true,
            priority: 1,
            conditionsJson: [{ field: 'order_total', operator: '>', value: 0 }],
            actionsJson: [
              { type: 'HOLD_INVOICE' },
              { type: 'SET_CARRIER', carrier: 'Yurtiçi Kargo' },
              { type: 'RAISE_PRICE_PERCENT', value: 10 },
              { type: 'ADD_TITLE_SUFFIX', value: 'Son' },
            ],
          },
        ],
        orders: [
          {
            id: 'o1',
            companyId: 'c1',
            exceptionType: null,
            unshipped: true,
            label: 'O-1',
            facts: { order_total: 100 },
          },
        ],
      });

      const res = await run(() => svc.apply(user));
      expect(res.data).toEqual({
        rules: 1,
        orders: 1,
        flagged: 0,
        alreadyFlagged: 0,
        skippedByLog: 0,
        held: 1,
        carriersSuggested: 0,
        priceSuggestions: 0,
        titleSuffixAdded: 0,
        titleSuffixRemoved: 0,
        unsupportedActions: 2,
      });
      expect(orders.flagByRule).not.toHaveBeenCalled();
      expect(orders.holdInvoiceByRule).toHaveBeenCalledWith(
        'o1',
        'Desteklenmeyenler',
        expect.any(Date),
        expect.anything(),
      );
      expect(log.create).toHaveBeenCalledTimes(1);
      expect(log.create.mock.calls[0][0].data).toMatchObject({
        tenantId: TENANT,
        ruleId: 'r-unsup',
        entityId: 'o1',
        actionTaken: 'HOLD_INVOICE: Desteklenmeyenler',
        isDryRun: false,
      });
      expect(audit.record).toHaveBeenCalledTimes(1);
    });

    it('falls back to rule name when note is absent and truncates long notes to column limits', async () => {
      const longNote = 'N'.repeat(600);
      const { svc, orders, log } = build({
        rules: [
          {
            id: 'r-nonote',
            companyId: 'c1',
            name: 'Yedek Kural Adı',
            category: 'FINANCE',
            isActive: true,
            priority: 1,
            conditionsJson: [{ field: 'order_total', operator: '>', value: 0 }],
            actionsJson: [{ type: 'FLAG_EXCEPTION' }],
          },
          {
            id: 'r-long',
            companyId: 'c2',
            name: 'Uzun Not',
            category: 'FINANCE',
            isActive: true,
            priority: 1,
            conditionsJson: [{ field: 'order_total', operator: '>', value: 0 }],
            actionsJson: [{ type: 'FLAG_EXCEPTION', note: longNote }],
          },
        ],
        orders: [
          {
            id: 'o1',
            companyId: 'c1',
            exceptionType: null,
            unshipped: true,
            label: 'O-1',
            facts: { order_total: 50 },
          },
          {
            id: 'o2',
            companyId: 'c2',
            exceptionType: null,
            unshipped: true,
            label: 'O-2',
            facts: { order_total: 50 },
          },
        ],
      });

      const res = await run(() => svc.apply(user));
      expect(res.data.flagged).toBe(2);
      expect(orders.flagByRule).toHaveBeenNthCalledWith(
        1,
        'o1',
        'Yedek Kural Adı',
        expect.anything(),
      );
      expect(orders.flagByRule).toHaveBeenNthCalledWith(
        2,
        'o2',
        'N'.repeat(500),
        expect.anything(),
      );
      expect(
        (log.create.mock.calls[1][0].data.actionTaken as string).length,
      ).toBe(200);
    });

    const oneRule = (note: string) => ({
      rules: [
        {
          id: 'r1',
          companyId: null,
          name: 'Kural',
          category: 'FINANCE',
          isActive: true,
          priority: 1,
          conditionsJson: [{ field: 'order_total', operator: '>', value: 0 }],
          actionsJson: [{ type: 'FLAG_EXCEPTION', note }],
        },
      ],
      orders: [
        {
          id: 'o1',
          companyId: 'c1',
          exceptionType: null,
          unshipped: true,
          label: 'O-1',
          facts: { order_total: 10 },
        },
      ],
    });

    const holdRule = () => {
      const base = oneRule('Uyarı');
      return {
        rules: [
          {
            ...base.rules[0],
            actionsJson: [
              { type: 'HOLD_INVOICE' },
              { type: 'FLAG_EXCEPTION', note: 'Uyarı' },
            ],
          },
        ],
        orders: [{ ...base.orders[0], exceptionType: 'LOSS_ORDER' }],
      };
    };

    it('holds the invoice even when the order has another exception or an old flag log', async () => {
      const { svc, orders } = build({
        ...holdRule(),
        logs: [
          { ruleId: 'r1', entityId: 'o1', actionTaken: 'FLAG_EXCEPTION: x' },
        ],
      });
      const res = await run(() => svc.apply(user));
      expect(res.data).toMatchObject({ held: 1, flagged: 0 });
      expect(orders.flagByRule).not.toHaveBeenCalled();
    });

    it('does not hold again after a user released the hold', async () => {
      const { svc, orders } = build({
        ...holdRule(),
        logs: [
          { ruleId: 'r1', entityId: 'o1', actionTaken: 'HOLD_INVOICE: Kural' },
        ],
      });
      const res = await run(() => svc.apply(user));
      expect(res.data.held).toBe(0);
      expect(orders.holdInvoiceByRule).not.toHaveBeenCalled();
    });

    it('rolls the hold back when the sales invoice is already out', async () => {
      const { svc, log, audit } = build({ ...holdRule(), invoiceOut: true });
      const res = await run(() => svc.apply(user));
      expect(res.data.held).toBe(0);
      expect(log.create).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('rolls the hold back when a parallel apply logged it first', async () => {
      const { svc, log } = build(holdRule());
      log.findMany.mockReset();
      log.findMany.mockResolvedValueOnce([]).mockResolvedValue([{ id: 'l' }]);
      const res = await run(() => svc.apply(user));
      expect(res.data.held).toBe(0);
      expect(log.create).not.toHaveBeenCalled();
    });

    it('writes no log when the order was already held or changed meanwhile', async () => {
      const { svc, log, audit } = build({ ...holdRule(), holdResult: false });
      const res = await run(() => svc.apply(user));
      expect(res.data.held).toBe(0);
      expect(log.create).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('never cuts an emoji in half', async () => {
      const { svc, orders, log } = build(oneRule('😀'.repeat(600)));
      await run(() => svc.apply(user));
      expect(orders.flagByRule).toHaveBeenCalledWith(
        'o1',
        '😀'.repeat(500),
        expect.anything(),
      );
      const taken = log.create.mock.calls[0][0].data.actionTaken as string;
      expect(Array.from(taken)).toHaveLength(200);
      expect(taken.endsWith('😀')).toBe(true);
    });

    it('rolls back when a parallel apply logged the rule after the first read', async () => {
      const { svc, log, audit } = build(oneRule('Uyarı'));
      log.findMany.mockResolvedValue([{ id: 'log-1' }]);
      const res = await run(() => svc.apply(user));
      expect(res.data).toMatchObject({ flagged: 0, skippedByLog: 1 });
      expect(log.create).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('skips previously logged pairs, existing exceptions, shipped orders, and concurrent races', async () => {
      const { svc, orders, log, audit } = build({
        rules: [
          {
            id: 'r1',
            companyId: null,
            name: 'Kural',
            category: 'FINANCE',
            isActive: true,
            priority: 1,
            conditionsJson: [{ field: 'order_total', operator: '>', value: 0 }],
            actionsJson: [{ type: 'FLAG_EXCEPTION', note: 'Uyarı' }],
          },
        ],
        orders: [
          {
            id: 'o-logged',
            companyId: 'c1',
            exceptionType: null,
            unshipped: true,
            label: 'O-LOG',
            facts: { order_total: 10 },
          },
          {
            id: 'o-existing',
            companyId: 'c1',
            exceptionType: 'LOSS_ORDER',
            unshipped: true,
            label: 'O-EX',
            facts: { order_total: 10 },
          },
          {
            id: 'o-shipped',
            companyId: 'c1',
            exceptionType: null,
            unshipped: false,
            label: 'O-SH',
            facts: { order_total: 10 },
          },
          {
            id: 'o-race',
            companyId: 'c1',
            exceptionType: null,
            unshipped: true,
            label: 'O-RC',
            facts: { order_total: 10 },
          },
        ],
        logs: [
          {
            ruleId: 'r1',
            entityId: 'o-logged',
            actionTaken: 'FLAG_EXCEPTION: Uyarı',
          },
        ],
        flagResult: false,
      });

      const res = await run(() => svc.apply(user));
      expect(res.data).toEqual({
        rules: 1,
        orders: 3,
        flagged: 0,
        alreadyFlagged: 2,
        skippedByLog: 1,
        held: 0,
        carriersSuggested: 0,
        priceSuggestions: 0,
        titleSuffixAdded: 0,
        titleSuffixRemoved: 0,
        unsupportedActions: 0,
      });
      expect(orders.flagByRule).toHaveBeenCalledTimes(1);
      expect(orders.flagByRule).toHaveBeenCalledWith(
        'o-race',
        'Uyarı',
        expect.anything(),
      );
      expect(log.create).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    describe('carrier suggestion', () => {
      const carrierRule = (carrier = 'Yurtiçi Kargo') => ({
        id: 'r-car',
        companyId: null,
        name: 'Ağır desi',
        category: 'SHIPPING',
        isActive: true,
        priority: 1,
        conditionsJson: [{ field: 'desi', operator: '>', value: 10 }],
        actionsJson: [{ type: 'SET_CARRIER', carrier }],
      });
      const heavy = (over: object = {}, facts: object = {}) => ({
        id: 'o1',
        companyId: 'c1',
        status: 'created',
        exceptionType: null,
        suggestedCarrier: null,
        cargoProvider: 'Aras Kargo Marketplace',
        unshipped: true,
        label: 'O-1',
        facts: { channel: 'trendyol', desi: 12, ...facts },
        ...over,
      });

      it('stores one local suggestion with its log', async () => {
        const { svc, orders, log } = build({
          rules: [carrierRule()],
          orders: [heavy()],
        });
        const res = await run(() => svc.apply(user));
        expect(res.data).toMatchObject({
          carriersSuggested: 1,
          unsupportedActions: 0,
        });
        expect(orders.suggestCarrierByRule).toHaveBeenCalledWith(
          'o1',
          'YKMP',
          'Ağır desi',
          expect.anything(),
        );
        expect(log.create.mock.calls[0][0].data.actionTaken).toBe(
          'SET_CARRIER: YKMP',
        );
      });

      it.each([
        ['unknown desi', heavy({}, { desi: null })],
        ['another channel', heavy({}, { channel: 'n11' })],
        ['an invoiced order', heavy({ status: 'invoiced' })],
        ['the same carrier', heavy({ cargoProvider: 'Yurtiçi Kargo' })],
        ['an open suggestion', heavy({ suggestedCarrier: 'HOROZMP' })],
      ])('suggests nothing for %s', async (_name, order) => {
        const { svc, orders } = build({
          rules: [carrierRule()],
          orders: [order],
        });
        expect((await run(() => svc.apply(user))).data.carriersSuggested).toBe(
          0,
        );
        expect(orders.suggestCarrierByRule).not.toHaveBeenCalled();
      });

      it('lets no lower rule override the carrier the first rule wants', async () => {
        const { svc, orders } = build({
          rules: [
            carrierRule(),
            { ...carrierRule('Horoz'), id: 'r-low', priority: 5 },
          ],
          orders: [heavy({ cargoProvider: 'Yurtiçi Kargo' })],
        });
        await run(() => svc.apply(user));
        expect(orders.suggestCarrierByRule).not.toHaveBeenCalled();
      });

      it('does not bring back a suggestion the user removed', async () => {
        const { svc, orders } = build({
          rules: [carrierRule()],
          orders: [heavy()],
          logs: [
            {
              ruleId: 'r-car',
              entityId: 'o1',
              actionTaken: 'SET_CARRIER: YKMP',
            },
          ],
        });
        await run(() => svc.apply(user));
        expect(orders.suggestCarrierByRule).not.toHaveBeenCalled();
      });

      it('counts a carrier Trendyol does not know as unsupported', async () => {
        const { svc } = build({
          rules: [carrierRule('Bilinmeyen')],
          orders: [heavy()],
        });
        expect((await run(() => svc.apply(user))).data).toMatchObject({
          carriersSuggested: 0,
          unsupportedActions: 1,
        });
      });
    });

    describe('catalog actions', () => {
      const catalogRule = (over: object = {}) => ({
        id: 'r-cat',
        companyId: null,
        name: 'Kritik stok',
        category: 'CATALOG',
        isActive: true,
        priority: 1,
        conditionsJson: [{ field: 'atp_stock', operator: '<', value: 5 }],
        actionsJson: [
          { type: 'RAISE_PRICE_PERCENT', value: 10 },
          { type: 'ADD_TITLE_SUFFIX', value: ' Son Ürünler ' },
        ],
        ...over,
      });
      const stock = { v1: 1, v2: 3, v3: 5 };

      it('suggests a price and marks only products known to be low', async () => {
        const { svc, automations, products } = build({
          rules: [catalogRule()],
          stock,
        });
        const res = await run(() => svc.apply(user));
        expect(res.data).toMatchObject({
          priceSuggestions: 1,
          titleSuffixAdded: 1,
          unsupportedActions: 0,
        });
        // `< 5` is `<= 4`; the variant without a stock row is not read as zero.
        expect(automations.suggestFromRule).toHaveBeenCalledWith(
          user,
          expect.objectContaining({
            sourceRuleId: 'r-cat',
            companyId: 'c1',
            threshold: 4,
            percent: '10',
          }),
        );
        expect(products.syncTitleSuffix).toHaveBeenCalledWith(
          expect.objectContaining({
            suffix: 'Son Ürünler',
            productIds: ['p-low'],
            evaluatedProductIds: ['p-low', 'p-high'],
          }),
        );
        expect(automations.deactivateBySourceRule).not.toHaveBeenCalled();
      });

      it('writes nothing, orders included, without products:write', async () => {
        const { svc, orders, automations, products } = build({
          rules: [catalogRule()],
          stock,
          catalogWriter: false,
        });
        await expect(run(() => svc.apply(user))).rejects.toMatchObject({
          response: { code: 'FORBIDDEN' },
        });
        expect(orders.recentForRules).not.toHaveBeenCalled();
        expect(automations.suggestFromRule).not.toHaveBeenCalled();
        expect(products.syncTitleSuffix).not.toHaveBeenCalled();
      });

      it('skips a company without a warehouse and rules it cannot read', async () => {
        const none = build({ rules: [catalogRule()], stock: null });
        await run(() => none.svc.apply(user));
        expect(none.automations.suggestFromRule).not.toHaveBeenCalled();
        expect(none.products.syncTitleSuffix).not.toHaveBeenCalled();

        const odd = build({
          rules: [
            catalogRule({
              conditionsJson: [{ field: 'atp_stock', operator: '>', value: 5 }],
            }),
          ],
          stock,
        });
        const res = await run(() => odd.svc.apply(user));
        expect(res.data.unsupportedActions).toBe(2);
        expect(odd.automations.suggestFromRule).not.toHaveBeenCalled();
      });

      it('never marks a product whose stock is only partly known', async () => {
        const { svc, products } = build({
          rules: [catalogRule()],
          stock: { v1: 1, v3: 9 },
        });
        await run(() => svc.apply(user));
        expect(products.syncTitleSuffix).toHaveBeenCalledWith(
          expect.objectContaining({
            productIds: [],
            evaluatedProductIds: ['p-high'],
          }),
        );
      });

      it.each(['succeeds', 'fails'])(
        'cleans up rules switched off meanwhile when apply %s',
        async (outcome) => {
          const { svc, rule, automations, products } = build({
            rules: [catalogRule()],
            stock,
          });
          rule.findMany
            .mockReset()
            .mockResolvedValueOnce([catalogRule()])
            .mockResolvedValue([]);
          // Nothing is left over at the start; this run writes, then the rule is gone.
          automations.liveSourceRuleIds
            .mockResolvedValueOnce([])
            .mockResolvedValue(['r-cat']);
          if (outcome === 'fails')
            products.syncTitleSuffix.mockRejectedValue(new Error('boom'));
          const done = run(() => svc.apply(user));
          if (outcome === 'fails') await expect(done).rejects.toThrow('boom');
          else await done;
          expect(automations.deactivateBySourceRule).toHaveBeenCalledWith(
            'r-cat',
            'u1',
          );
          expect(products.clearTitleSuffixForRule).toHaveBeenCalledWith(
            'r-cat',
            'u1',
          );
        },
      );
    });
  });
});
