import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/decorators.js';
import { AiEngineService } from '../ai-engine/ai-engine.service.js';
import { ReportsService, StockReportQuery } from '../reports/reports.service.js';
import type { AskQuestionDto } from './ai-assistant.dto.js';
import { buildStockFacts } from './stock-facts.js';

const FACT_DAYS = 30;

/**
 * AIE-02 (second slice): read-only Q&A over aggregate stock facts. The facts come
 * from `ReportsService.stock`, which applies the member's permission and company
 * scope; this module never reads another module's tables.
 */
@Injectable()
export class AiAssistantService {
  constructor(
    private readonly reports: ReportsService,
    private readonly aiEngine: AiEngineService,
  ) {}

  async ask(user: AuthUser, dto: AskQuestionDto) {
    const query = Object.assign(new StockReportQuery(), {
      days: FACT_DAYS,
      company_id: dto.company_id,
    });
    const report = await this.reports.stock(user, query);
    const facts = buildStockFacts({
      rows: report.data,
      totals: report.meta.totals,
      days: FACT_DAYS,
    });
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
