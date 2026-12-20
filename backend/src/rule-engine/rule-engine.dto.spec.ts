import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateRuleEngineRuleDto } from './rule-engine.dto.js';

const check = (body: unknown) =>
  validate(plainToInstance(CreateRuleEngineRuleDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const ok = {
  name: 'Düşük marj',
  category: 'FINANCE',
  conditions: [{ field: 'profit_margin', operator: '<', value: 5 }],
  actions: [{ type: 'HOLD_INVOICE' }],
};

describe('CreateRuleEngineRuleDto under the global whitelist pipe', () => {
  it('accepts a normal rule (conditions/actions are not stripped or rejected)', async () => {
    expect(await check(ok)).toEqual([]);
  });
  it('rejects non-array and empty conditions/actions', async () => {
    expect((await check({ ...ok, conditions: 'x' })).length).toBeGreaterThan(0);
    expect((await check({ ...ok, actions: [] })).length).toBeGreaterThan(0);
  });
});
