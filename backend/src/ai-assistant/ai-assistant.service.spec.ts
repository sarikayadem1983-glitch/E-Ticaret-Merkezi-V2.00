import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import type { AiEngineService } from '../ai-engine/ai-engine.service.js';
import type { ReportsService } from '../reports/reports.service.js';
import { AiAssistantService } from './ai-assistant.service.js';

const user = (ver = 1, sub = 'u1'): AuthUser =>
  ({ sub, tid: 't1', perms: ['inventory:read'], ver }) as AuthUser;

function setup() {
  const stock = vi.fn().mockResolvedValue({
    data: [],
    meta: { totals: { variants: 0, outOfStock: 0, missingCost: 0 } },
  });
  const answerQuestion = vi.fn().mockResolvedValue({
    answer: 'ok',
    factsUsed: 1,
    provider: 'rule',
    model: 'm',
  });
  const svc = new AiAssistantService(
    { stock } as unknown as ReportsService,
    { answerQuestion } as unknown as AiEngineService,
  );
  return { svc, stock, answerQuestion };
}

describe('AIE-02 AiAssistantService', () => {
  it('reuses facts for the same member and scope within the cache window', async () => {
    const { svc, stock } = setup();
    await svc.ask(user(), { question: 'Stoksuz?' });
    await svc.ask(user(), { question: 'Kritik?' });
    expect(stock).toHaveBeenCalledTimes(1);
  });

  it('never shares facts between members, scopes or auth versions', async () => {
    const { svc, stock } = setup();
    await svc.ask(user(1, 'u1'), { question: 'Stoksuz?' });
    await svc.ask(user(1, 'u2'), { question: 'Stoksuz?' });
    await svc.ask(user(2, 'u1'), { question: 'Stoksuz?' });
    await svc.ask(user(1, 'u1'), {
      question: 'Stoksuz?',
      company_id: '11111111-1111-4111-8111-111111111111',
    });
    expect(stock).toHaveBeenCalledTimes(4);
  });

  it('returns only answer, facts_used, provider and model', async () => {
    const { svc } = setup();
    const r = await svc.ask(user(), { question: 'Stoksuz?' });
    expect(Object.keys(r.data).sort()).toEqual(
      ['answer', 'facts_used', 'model', 'provider'].sort(),
    );
  });
});
