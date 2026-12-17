import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/decorators.js';
import { AiEngineService } from '../ai-engine/ai-engine.service.js';
import { ReportsService, StockReportQuery } from '../reports/reports.service.js';
import type { AskQuestionDto } from './ai-assistant.dto.js';
import { buildStockFacts } from './stock-facts.js';

const FACT_DAYS = 30;
/** Facts are cached briefly per member so repeated questions do not rerun the full stock report. */
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 500;

/**
 * AIE-02 (second slice): read-only Q&A over aggregate stock facts. The facts come
 * from `ReportsService.stock`, which applies the member's permission and company
 * scope; this module never reads another module's tables.
 */
@Injectable()
export class AiAssistantService {
  private readonly cache = new Map<string, { at: number; facts: string[] }>();

  constructor(
    private readonly reports: ReportsService,
    private readonly aiEngine: AiEngineService,
  ) {}

  private async factsFor(user: AuthUser, companyId?: string) {
    // Key carries tenant, member and auth version: a role change invalidates it.
    const key = `${user.tid}:${user.sub}:${user.ver}:${companyId ?? 'all'}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.facts;
    const query = Object.assign(new StockReportQuery(), {
      days: FACT_DAYS,
      company_id: companyId,
    });
    const report = await this.reports.stock(user, query);
    const facts = buildStockFacts({
      rows: report.data,
      totals: report.meta.totals,
      days: FACT_DAYS,
    });
    if (this.cache.size >= CACHE_MAX) this.cache.clear();
    this.cache.set(key, { at: Date.now(), facts });
    return facts;
  }

  async ask(user: AuthUser, dto: AskQuestionDto) {
    const facts = await this.factsFor(user, dto.company_id);
    const result = await this.aiEngine.answerQuestion({
      question: dto.question,
      facts,
    });
    return {
      data: {
        answer: result.answer,
        facts_used: result.factsUsed,
        provider: result.provider,
        model: result.model,
      },
    };
  }
}
