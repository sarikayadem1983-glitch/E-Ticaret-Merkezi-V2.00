import { Injectable, NotFoundException } from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AdSpendService } from '../ad-spend/ad-spend.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CampaignsService } from '../campaigns/campaigns.service.js';
import { ProductsService } from '../catalog/products.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { ProfitReportQuery } from '../profit/profit.dto.js';
import { istanbulDay } from '../profit/engine/order-profit.js';
import { ProfitService } from '../profit/profit.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import {
  adviseCampaign,
  type AdviceProfitRow,
  type AdviceSpend,
} from './campaign-advice.engine.js';
import type { CampaignAdviceQuery } from './campaign-advice.dto.js';

/** Per tenant: advice reads orders and costs, so it is limited (as AI features are). */
const ADVICE_PER_TENANT = { limit: 20, windowMs: 60_000 };
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * CMP-03. Combines campaigns (CMP-01), imported ad spend (CMP-02) and profit (PRF-02)
 * through their public services into rule-based advice. Read-only: no campaign, price or
 * budget is ever written, and nothing is applied. The rule engine needs no external call.
 */
@Injectable()
export class CampaignAdviceService {
  constructor(
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
    private readonly campaigns: CampaignsService,
    private readonly adSpend: AdSpendService,
    private readonly profit: ProfitService,
    private readonly products: ProductsService,
    private readonly limiter: RateLimiterService,
  ) {}

  async advise(user: AuthUser, companyId: string, query: CampaignAdviceQuery) {
    // Profit shows costs, so both permissions are needed (same as the profit report).
    await this.access.assertCompanyPermission(user, companyId, 'orders:read');
    await this.access.assertCompanyPermission(user, companyId, 'products:write');
    if (!(await this.companies.namesByIds([companyId])).has(companyId)) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Firma bulunamadı' });
    }
    await this.limiter.hit(`campaign-advice:${user.tid}`, ADVICE_PER_TENANT);

    const sources = await this.campaigns.adviceSources(
      companyId,
      query.campaign_id,
      query.limit,
    );
    if (query.campaign_id && sources.length === 0) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanya bulunamadı veya henüz başlamadı',
      });
    }

    const today = istanbulDay(new Date());
    const variantIds = [
      ...new Set(sources.flatMap((c) => c.items.map((i) => i.variantId))),
    ];
    const labels = await this.products.variantLabels(variantIds);

    // Window of each campaign: its first Istanbul day until its last one or today.
    const windows = sources.map((c) => {
      const to = [istanbulDay(new Date(c.endsAt.getTime() - 1)), today].sort()[0];
      let from = istanbulDay(c.startsAt);
      let truncated = false;
      if (Date.parse(to) - Date.parse(from) >= MAX_DAYS * DAY_MS) {
        from = addDays(to, -(MAX_DAYS - 1));
        truncated = true;
      }
      return { from, to: to < from ? from : to, truncated };
    });

    const spendLines =
      sources.length === 0
        ? []
        : await this.adSpend.linesForAdvice(
            companyId,
            {
              from: windows.map((w) => w.from).sort()[0],
              to: windows.map((w) => w.to).sort().reverse()[0],
            },
            sources.map((c) => c.id),
            variantIds,
          );

    const data = [];
    for (let i = 0; i < sources.length; i++) {
      const c = sources[i];
      const w = windows[i];
      const itemVariants = new Set(c.items.map((it) => it.variantId));
      const spend: AdviceSpend[] = spendLines
        .filter(
          (l) =>
            l.date >= w.from &&
            l.date <= w.to &&
            (l.campaignId === c.id ||
              (l.campaignId === null &&
                l.channel === c.channel &&
                l.variantId !== null &&
                itemVariants.has(l.variantId))),
        )
        .map((l) => ({ currency: l.currency, amount: l.amount }));

      const report = await this.profit.getProfitReport(
        user,
        Object.assign(new ProfitReportQuery(), {
          from: w.from,
          to: w.to,
          group_by: 'product' as const,
          company_id: companyId,
          channel: c.channel,
        }),
      );
      const profitRows: AdviceProfitRow[] = report.data.map((r) => ({
        sku: r.key,
        currency: r.currency,
        units: r.units,
        netRevenue: r.netRevenue,
        totalCost: r.totalCost,
        netProfit: r.netProfit,
        missingCostItems: r.missingCostItems,
      }));

      const advice = adviseCampaign({
        campaignId: c.id,
        name: c.name,
        channel: c.channel,
        from: w.from,
        to: w.to,
        items: c.items.flatMap((it) => {
          const label = labels.get(it.variantId);
          return label
            ? [
                {
                  sku: label.sku,
                  name: label.name,
                  originalAmount: it.originalAmount.toFixed(2),
                  campaignAmount: it.campaignAmount.toFixed(2),
                  currency: it.currency,
                },
              ]
            : [];
        }),
        profitRows,
        spend,
      });
      data.push({ ...advice, windowTruncated: w.truncated });
    }

    return {
      data,
      meta: {
        provider: 'rule',
        readOnly: true,
        notes: [
          'Öneriler bilgi amaçlıdır; hiçbir kampanya, fiyat veya bütçe otomatik değiştirilmez.',
          'Kâr, kâr motorunun (PRF-02) güncel maliyet ve tahmini komisyonuyla hesaplanır; maliyet profilinde reklam payı (adShare) tanımlıysa reklam gideri iki kez sayılabilir.',
        ],
      },
    };
  }
}
