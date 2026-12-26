import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { money } from '../catalog/pricing.js';
import { ProductsService } from '../catalog/products.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import {
  Prisma,
  type AutomationRule,
  type AutomationSuggestion,
} from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { parseRaisePercent } from '../ops-engines/rules-engine.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  CreateRuleDto,
  ListRulesQuery,
  ListSuggestionsQuery,
} from './automations.dto.js';
import { proposePrice, type StockOperator, stockMatches } from './rule-math.js';

export const READ = 'products:read';
export const WRITE = 'products:write';

const MODULE = 'automations';
const RULE = 'AutomationRule';
const SUGGESTION = 'AutomationSuggestion';
/** Variants read per evaluation step. */
const PAGE = 500;
const RULE_ENGINE_CHANNEL = 'trendyol';

const cut = (text: string, max: number) =>
  Array.from(text).slice(0, max).join('');

const isUniqueError = (error: unknown): boolean =>
  (error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002') ||
  (typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002');

const notFound = (what: string) =>
  new NotFoundException({ code: 'NOT_FOUND', message: `${what} bulunamadı` });
const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });
const notPending = () =>
  conflict('SUGGESTION_NOT_PENDING', 'Öneri artık onay beklemiyor');

const toRule = (r: AutomationRule) => ({ ...r, percent: money(r.percent) });
const toSuggestion = (s: AutomationSuggestion) => ({
  ...s,
  listAmount: money(s.listAmount),
  currentAmount: s.currentAmount === null ? null : money(s.currentAmount),
  proposedAmount: money(s.proposedAmount),
});

/**
 * AIE-03: deterministic price rules. Evaluating only writes suggestions; a
 * price changes only when a member with products:write approves one. Prices and
 * stock are read and written through the catalog and inventory services.
 */
@Injectable()
export class AutomationsService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
  ) {}

  private async assertPermission(
    user: AuthUser,
    companyId: string,
    what: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, WRITE);
    } catch (error) {
      if (error instanceof NotFoundException) throw notFound(what);
      throw error;
    }
  }

  /** A tenant role passes the permission check for any id, so the company must exist here. */
  private async assertActiveCompany(companyId: string) {
    if ((await this.companies.activeByIds([companyId])).length > 0) return;
    if ((await this.companies.namesByIds([companyId])).has(companyId)) {
      throw conflict('COMPANY_INACTIVE', 'Firma pasif');
    }
    throw notFound('Firma');
  }

  /** Company filter of the member's readable records. */
  private async readable(user: AuthUser, companyId?: string) {
    const scope = await this.access.companyScope(user, READ);
    if (scope === null) return companyId ? { companyId } : {};
    return {
      companyId: {
        in: companyId ? scope.filter((id) => id === companyId) : scope,
      },
    };
  }

  /** The rule, if the member may change it (other tenant or no role → 404). */
  private async writableRule(user: AuthUser, id: string) {
    const rule = await this.prisma.automationRule.findFirst({ where: { id } });
    if (!rule) throw notFound('Kural');
    await this.assertPermission(user, rule.companyId, 'Kural');
    return rule;
  }

  async listRules(user: AuthUser, q: ListRulesQuery) {
    const rows = await this.prisma.automationRule.findMany({
      where: await this.readable(user, q.company_id),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return { data: rows.map(toRule) };
  }

  async createRule(user: AuthUser, dto: CreateRuleDto) {
    await this.assertPermission(user, dto.companyId, 'Firma');
    await this.assertActiveCompany(dto.companyId);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.automationRule.create({
        data: {
          tenantId: TenantContext.requireTenantId(),
          companyId: dto.companyId,
          name: dto.name,
          channel: dto.channel,
          stockOperator: dto.stockOperator,
          stockThreshold: dto.stockThreshold,
          percent: dto.percent,
          createdBy: user.sub,
        },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: RULE,
          entityId: created.id,
          after: toRule(created),
        },
        tx,
      );
      return created;
    });
    return { data: toRule(row) };
  }

  /** A rule-engine row follows its source rule: switching or running it here would bypass that rule. */
  private assertNotManaged(rule: AutomationRule) {
    if (rule.sourceRuleId !== null) {
      throw conflict(
        'AUTOMATION_MANAGED',
        'Bu otomasyon Otomasyon Kuralları ekranından yönetilir',
      );
    }
  }

  /** Marks the rule's pending suggestions stale: a switched-off rule leaves nothing to approve. */
  private async stalePending(
    tx: PrismaTx,
    ruleId: string,
    actorUserId: string,
  ) {
    const pending = await tx.automationSuggestion.findMany({
      where: { ruleId, status: 'pending' },
      select: { id: true },
    });
    if (pending.length === 0) return;
    await tx.automationSuggestion.updateMany({
      where: { id: { in: pending.map((p) => p.id) }, status: 'pending' },
      data: { status: 'stale', decidedBy: actorUserId, decidedAt: new Date() },
    });
    for (const p of pending) {
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: SUGGESTION,
          entityId: p.id,
          before: { status: 'pending' },
          after: { status: 'stale' },
          actorUserId,
        },
        tx,
      );
    }
  }

  async setActive(user: AuthUser, id: string, isActive: boolean) {
    this.assertNotManaged(await this.writableRule(user, id));
    // Same serializable transaction as approvals: they cannot interleave.
    const row = await this.products.priceTransaction(async (tx) => {
      const changed = await tx.automationRule.updateMany({
        where: { id, isActive: !isActive },
        data: { isActive },
      });
      if (changed.count > 0) {
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: RULE,
            entityId: id,
            before: { isActive: !isActive },
            after: { isActive },
          },
          tx,
        );
      }
      if (!isActive) await this.stalePending(tx, id, user.sub);
      return tx.automationRule.findFirstOrThrow({ where: { id } });
    });
    return { data: toRule(row) };
  }

  /** Stock reader chosen by the rule's stockBasis: 'atp' (publishable) or 'sellable' (available). */
  private stockTotals(
    stockBasis: string,
    companyId: string,
    variantIds: string[],
    db?: PrismaTx,
  ) {
    return stockBasis === 'atp'
      ? this.inventory.publishableTotals(companyId, variantIds, db)
      : this.inventory.availableTotals(companyId, variantIds, db);
  }

  /**
   * Rule engine (RAISE_PRICE_PERCENT): creates or updates the linked Trendyol
   * automation_rule (stockOperator='lte', stockBasis='atp') safely under
   * concurrent calls, then evaluates it to open pending suggestions. Never
   * writes a price directly.
   */
  async suggestFromRule(
    user: AuthUser,
    input: {
      sourceRuleId: string;
      companyId: string;
      name: string;
      threshold: number;
      percent: string | number;
    },
  ) {
    await this.assertPermission(user, input.companyId, 'Firma');
    await this.assertActiveCompany(input.companyId);
    const parsedPercent = parseRaisePercent(input.percent);
    if (
      parsedPercent === null ||
      !Number.isInteger(input.threshold) ||
      input.threshold < 0
    ) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Geçersiz fiyat kuralı parametreleri',
      });
    }
    const untracked = () =>
      conflict('STOCK_NOT_TRACKED', 'Firmanın deposu yok; stok izlenmiyor');
    if (
      (await this.inventory.publishableTotals(input.companyId, [])) === null
    ) {
      throw untracked();
    }

    const tenantId = TenantContext.requireTenantId();
    const channel = RULE_ENGINE_CHANNEL;
    const name = cut(input.name.trim(), 100) || 'Kural motoru';
    const percent = money(parsedPercent);

    const updateExisting = async (
      existing: AutomationRule,
    ): Promise<AutomationRule> => {
      const unchanged =
        existing.name === name &&
        existing.stockOperator === 'lte' &&
        existing.stockThreshold === input.threshold &&
        existing.stockBasis === 'atp' &&
        money(existing.percent) === percent &&
        existing.isActive;
      if (unchanged) return existing;
      return this.prisma.$transaction(async (tx) => {
        const before = await tx.automationRule.findFirstOrThrow({
          where: { id: existing.id },
        });
        const updated = await tx.automationRule.update({
          where: { id: existing.id },
          data: {
            name,
            stockOperator: 'lte',
            stockThreshold: input.threshold,
            stockBasis: 'atp',
            percent,
            isActive: true,
          },
        });
        await this.audit.record(
          {
            action: 'UPDATE',
            module: MODULE,
            entityType: RULE,
            entityId: updated.id,
            before: toRule(before),
            after: toRule(updated),
            actorUserId: user.sub,
          },
          tx,
        );
        return updated;
      });
    };

    const existing = await this.prisma.automationRule.findFirst({
      where: {
        companyId: input.companyId,
        sourceRuleId: input.sourceRuleId,
        channel,
      },
    });
    let linked: AutomationRule;
    if (existing) {
      linked = await updateExisting(existing);
    } else {
      try {
        linked = await this.prisma.$transaction(async (tx) => {
          const created = await tx.automationRule.create({
            data: {
              tenantId,
              companyId: input.companyId,
              sourceRuleId: input.sourceRuleId,
              name,
              channel,
              stockOperator: 'lte',
              stockThreshold: input.threshold,
              stockBasis: 'atp',
              percent,
              isActive: true,
              createdBy: user.sub,
            },
          });
          await this.audit.record(
            {
              action: 'CREATE',
              module: MODULE,
              entityType: RULE,
              entityId: created.id,
              after: toRule(created),
              actorUserId: user.sub,
            },
            tx,
          );
          return created;
        });
      } catch (error) {
        if (!isUniqueError(error)) throw error;
        const raced = await this.prisma.automationRule.findFirst({
          where: {
            companyId: input.companyId,
            sourceRuleId: input.sourceRuleId,
            channel,
          },
        });
        if (!raced) throw error;
        linked = await updateExisting(raced);
      }
    }

    return this.evaluateRule(linked);
  }

  /** Rule engine: source rules whose linked automation is on or still has something to approve. */
  async liveSourceRuleIds(): Promise<string[]> {
    const rows = await this.prisma.automationRule.findMany({
      where: {
        sourceRuleId: { not: null },
        OR: [
          { isActive: true },
          { suggestions: { some: { status: 'pending' } } },
        ],
      },
      select: { sourceRuleId: true },
    });
    return [
      ...new Set(rows.flatMap((r) => (r.sourceRuleId ? [r.sourceRuleId] : []))),
    ];
  }

  /**
   * Rule engine: when a source rule is deactivated or deleted, deactivates its
   * linked automation rules and marks their pending suggestions stale in the
   * same serializable price transaction as approvals.
   */
  async deactivateBySourceRule(
    sourceRuleId: string,
    actorUserId: string,
  ): Promise<void> {
    await this.products.priceTransaction(async (tx) => {
      const rules = await tx.automationRule.findMany({
        where: { sourceRuleId },
        select: { id: true, isActive: true },
      });
      if (rules.length === 0) return;
      for (const rule of rules) {
        if (rule.isActive) {
          const changed = await tx.automationRule.updateMany({
            where: { id: rule.id, isActive: true },
            data: { isActive: false },
          });
          if (changed.count > 0) {
            await this.audit.record(
              {
                action: 'UPDATE',
                module: MODULE,
                entityType: RULE,
                entityId: rule.id,
                before: { isActive: true },
                after: { isActive: false },
                actorUserId,
              },
              tx,
            );
          }
        }
        await this.stalePending(tx, rule.id, actorUserId);
      }
    });
  }

  /**
   * Replaces the rule's pending suggestions with what the rule proposes now.
   * Changes no price or stock.
   */
  async evaluate(user: AuthUser, id: string) {
    const rule = await this.writableRule(user, id);
    this.assertNotManaged(rule);
    return { data: await this.evaluateRule(rule) };
  }

  private async evaluateRule(rule: AutomationRule) {
    const inactive = () => conflict('RULE_INACTIVE', 'Kural kapalı');
    if (!rule.isActive) throw inactive();
    await this.assertActiveCompany(rule.companyId);
    const untracked = () =>
      conflict('STOCK_NOT_TRACKED', 'Firmanın deposu yok; stok izlenmiyor');
    if (
      (await this.stockTotals(rule.stockBasis, rule.companyId, [])) === null
    ) {
      throw untracked();
    }

    const tenantId = TenantContext.requireTenantId();
    const skipped = {
      noListPrice: 0,
      noStock: 0,
      notMatched: 0,
      unchanged: 0,
      guard: 0,
      currency: 0,
      duplicate: 0,
      notRaise: 0,
    };
    const found: {
      tenantId: string;
      companyId: string;
      ruleId: string;
      variantId: string;
      channel: string;
      listAmount: string;
      currentAmount: string | null;
      proposedAmount: string;
      currency: string;
      stockAvailable: number;
    }[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.products.priceBasis(
        rule.companyId,
        rule.channel,
        PAGE,
        after,
      );
      if (page.length === 0) break;
      after = page[page.length - 1].variantId;
      const stock = await this.stockTotals(
        rule.stockBasis,
        rule.companyId,
        page.map((v) => v.variantId),
      );
      if (stock === null) throw untracked();
      for (const { variantId, list, current } of page) {
        // Unknown stock is never treated as 0.
        const available = stock.get(variantId);
        if (!list) skipped.noListPrice += 1;
        else if (available === undefined) skipped.noStock += 1;
        else if (
          !stockMatches(
            rule.stockOperator as StockOperator,
            rule.stockThreshold,
            available,
          )
        ) {
          skipped.notMatched += 1;
        } else {
          const proposal = proposePrice(list, current, money(rule.percent));
          if ('skip' in proposal) skipped[proposal.skip] += 1;
          // "Raise the price" must never offer a cut when the channel price is already higher.
          else if (
            rule.sourceRuleId !== null &&
            current &&
            Number(proposal.amount) <= Number(current.amount)
          ) {
            skipped.notRaise += 1;
          } else {
            found.push({
              tenantId,
              companyId: rule.companyId,
              ruleId: rule.id,
              variantId,
              channel: rule.channel,
              listAmount: list.amount,
              currentAmount: current?.amount ?? null,
              proposedAmount: proposal.amount,
              currency: list.currency,
              stockAvailable: available,
            });
          }
        }
      }
    }

    let created = 0;
    await this.prisma.$transaction(async (tx) => {
      // The row lock puts concurrent evaluations of one rule in a queue.
      const locked = await tx.automationRule.update({
        where: { id: rule.id },
        data: { lastEvaluatedAt: new Date() },
        select: { isActive: true },
      });
      if (!locked.isActive) throw inactive();
      await tx.automationSuggestion.updateMany({
        where: { ruleId: rule.id, status: 'pending' },
        data: { status: 'stale', decidedAt: new Date() },
      });
      if (found.length > 0) {
        // Do not open a second pending suggestion for the same variant+channel while another rule has one.
        const otherPending = await tx.automationSuggestion.findMany({
          where: {
            companyId: rule.companyId,
            channel: rule.channel,
            status: 'pending',
            ruleId: { not: rule.id },
            // A switched-off rule's leftover cannot be approved, so it blocks nobody.
            rule: { isActive: true },
            variantId: { in: found.map((f) => f.variantId) },
          },
          select: { variantId: true },
        });
        const taken = new Set(otherPending.map((p) => p.variantId));
        const toCreate = found.filter((f) => !taken.has(f.variantId));
        skipped.duplicate += found.length - toCreate.length;
        if (toCreate.length > 0) {
          await tx.automationSuggestion.createMany({ data: toCreate });
          created = toCreate.length;
        }
      }
    });
    return { created, skipped };
  }

  async listSuggestions(user: AuthUser, q: ListSuggestionsQuery) {
    const rows = await this.prisma.automationSuggestion.findMany({
      where: {
        ...(await this.readable(user, q.company_id)),
        status: q.status ?? 'pending',
      },
      include: { rule: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    const labels = await this.products.variantLabels([
      ...new Set(rows.map((r) => r.variantId)),
    ]);
    return {
      data: rows.map(({ rule, ...s }) => ({
        ...toSuggestion(s),
        ruleName: rule.name,
        sku: labels.get(s.variantId)?.sku ?? null,
        productName: labels.get(s.variantId)?.name ?? null,
      })),
    };
  }

  private async assertWritableSuggestion(user: AuthUser, id: string) {
    const row = await this.prisma.automationSuggestion.findFirst({
      where: { id },
      select: { companyId: true },
    });
    if (!row) throw notFound('Öneri');
    await this.assertPermission(user, row.companyId, 'Öneri');
  }

  /** Moves a pending suggestion to `status`; false when it is not pending. */
  private async claim(
    tx: PrismaTx,
    id: string,
    status: 'applied' | 'rejected',
    userId: string,
  ): Promise<boolean> {
    const { count } = await tx.automationSuggestion.updateMany({
      where: { id, status: 'pending' },
      data: { status, decidedBy: userId, decidedAt: new Date() },
    });
    return count === 1;
  }

  private recordDecision(tx: PrismaTx, id: string, after: object) {
    return this.audit.record(
      {
        action: 'UPDATE',
        module: MODULE,
        entityType: SUGGESTION,
        entityId: id,
        before: { status: 'pending' },
        after,
      },
      tx,
    );
  }

  /** Everything the suggestion was computed from must still hold; then the price is written. */
  private async applyIfCurrent(
    tx: PrismaTx,
    s: AutomationSuggestion,
    userId: string,
  ): Promise<boolean> {
    const rule = await tx.automationRule.findFirst({
      where: { id: s.ruleId },
    });
    if (!rule?.isActive) return false;
    const [company] = await this.companies.activeByIds([s.companyId], tx);
    if (!company) return false;
    const stock = await this.stockTotals(
      rule.stockBasis,
      s.companyId,
      [s.variantId],
      tx,
    );
    const available = stock?.get(s.variantId);
    if (
      available === undefined ||
      !stockMatches(
        rule.stockOperator as StockOperator,
        rule.stockThreshold,
        available,
      )
    ) {
      return false;
    }
    const amounts = toSuggestion(s);
    const outcome = await this.products.applyRulePrice(tx, {
      companyId: s.companyId,
      variantId: s.variantId,
      channel: s.channel,
      listAmount: amounts.listAmount,
      currentAmount: amounts.currentAmount,
      currency: s.currency,
      amount: amounts.proposedAmount,
      actorUserId: userId,
    });
    return outcome === 'applied';
  }

  /** Idempotent; safe under concurrent approval (serializable, claimed once). */
  async approve(user: AuthUser, id: string) {
    await this.assertWritableSuggestion(user, id);
    const result = await this.products.priceTransaction(async (tx) => {
      const claimed = await this.claim(tx, id, 'applied', user.sub);
      const s = await tx.automationSuggestion.findFirstOrThrow({
        where: { id },
      });
      if (!claimed) {
        if (s.status === 'applied') return s;
        throw notPending();
      }
      if (!(await this.applyIfCurrent(tx, s, user.sub))) {
        // Commit the mark; the error is raised after the transaction.
        await tx.automationSuggestion.update({
          where: { id },
          data: { status: 'stale' },
        });
        await this.recordDecision(tx, id, { status: 'stale' });
        return null;
      }
      const { channel, variantId, currentAmount, proposedAmount } =
        toSuggestion(s);
      await this.recordDecision(tx, id, {
        status: 'applied',
        variantId,
        channel,
        previousAmount: currentAmount,
        amount: proposedAmount,
      });
      return s;
    });
    if (!result) {
      throw conflict(
        'SUGGESTION_STALE',
        'Fiyat, stok veya kural değişti; kuralı yeniden değerlendirin',
      );
    }
    return { data: toSuggestion(result) };
  }

  async reject(user: AuthUser, id: string) {
    await this.assertWritableSuggestion(user, id);
    const result = await this.products.priceTransaction(async (tx) => {
      const claimed = await this.claim(tx, id, 'rejected', user.sub);
      const s = await tx.automationSuggestion.findFirstOrThrow({
        where: { id },
      });
      if (claimed) await this.recordDecision(tx, id, { status: 'rejected' });
      else if (s.status !== 'rejected') throw notPending();
      return s;
    });
    return { data: toSuggestion(result) };
  }
}
