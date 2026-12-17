import { createHash } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CampaignsService } from '../campaigns/campaigns.service.js';
import { ProductsService } from '../catalog/products.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  MAX_BYTES,
  type ParsedAdSpend,
  parseAdSpend,
  type RowError,
} from './ad-spend-csv.js';
import type { ImportAdSpendDto, ListAdSpendQuery } from './ad-spend.dto.js';

const MODULE = 'ad-spend';

/** What identifies a spend line; the database has the same unique index. */
interface SpendKey {
  channel: string;
  date: string;
  campaignId: string | null;
  variantId: string | null;
}

interface SpendLine extends SpendKey {
  amount: string;
  currency: string;
}

const lineKey = (l: SpendKey) =>
  `${l.channel}|${l.date}|${l.campaignId ?? ''}|${l.variantId ?? ''}`;
const day = (date: Date) => date.toISOString().slice(0, 10);
const toDate = (text: string) => new Date(`${text}T00:00:00.000Z`);
const fold = (text: string) => text.trim().toLocaleLowerCase('tr-TR');

@Injectable()
export class AdSpendService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
    private readonly campaigns: CampaignsService,
    private readonly products: ProductsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Validates every row and writes only when the whole file is clean. Importing a line
   * again changes nothing; a different amount for the same line replaces the earlier one.
   */
  async import(user: AuthUser, companyId: string, dto: ImportAdSpendDto) {
    await this.assertCompany(user, companyId, 'products:write');
    // MaxLength counts characters; the limit is bytes. NUL cannot be stored.
    if (Buffer.byteLength(dto.csv) > MAX_BYTES || dto.csv.includes('\0')) {
      throw new UnprocessableEntityException({
        code: 'INVALID_FILE',
        message: 'Dosya çok büyük veya UTF-8 CSV metni değil',
      });
    }

    const parsed = parseAdSpend(dto.csv);
    const resolved = await this.resolve(companyId, parsed.rows);
    const errors = [...parsed.errors, ...resolved.errors].sort(
      (a, b) => a.row - b.row,
    );
    const report = {
      dryRun: dto.dryRun,
      rows: parsed.total,
      errors,
      created: 0,
      updated: 0,
      unchanged: 0,
    };
    if (errors.length > 0) return { data: report };

    const { lines } = resolved;
    const tenantId = TenantContext.requireTenantId();
    return this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.adSpend.findMany({
          where: {
            companyId,
            spendDate: {
              in: [...new Set(lines.map((l) => l.date))].map(toDate),
            },
            channel: { in: [...new Set(lines.map((l) => l.channel))] },
          },
        });
        const byKey = new Map(
          existing.map((e) => [lineKey({ ...e, date: day(e.spendDate) }), e]),
        );
        const added: SpendLine[] = [];
        const changed: { id: string; line: SpendLine }[] = [];
        for (const line of lines) {
          const old = byKey.get(lineKey(line));
          if (!old) added.push(line);
          else if (
            !old.amount.equals(line.amount) ||
            old.currency !== line.currency
          ) {
            changed.push({ id: old.id, line });
          }
        }
        const result = {
          ...report,
          created: added.length,
          updated: changed.length,
          unchanged: lines.length - added.length - changed.length,
        };
        if (dto.dryRun) return { data: result };

        if (added.length > 0) {
          // skipDuplicates: a concurrent import of the same line cannot add it twice.
          const { count } = await tx.adSpend.createMany({
            data: added.map(({ date, ...line }) => ({
              ...line,
              spendDate: toDate(date),
              tenantId,
              companyId,
              importedBy: user.sub,
            })),
            skipDuplicates: true,
          });
          result.created = count;
          result.unchanged += added.length - count;
        }
        for (const { id, line } of changed) {
          await tx.adSpend.update({
            where: { id },
            data: {
              amount: line.amount,
              currency: line.currency,
              importedBy: user.sub,
            },
          });
        }
        if (result.created + result.updated > 0) {
          await this.audit.record(
            {
              action: result.created > 0 ? 'CREATE' : 'UPDATE',
              module: MODULE,
              entityType: 'AdSpendImport',
              actorUserId: user.sub,
              after: {
                companyId,
                rows: result.rows,
                created: result.created,
                updated: result.updated,
                unchanged: result.unchanged,
                fileSha256: createHash('sha256').update(dto.csv).digest('hex'),
              },
            },
            tx,
          );
        }
        return { data: result };
      },
      { timeout: 30_000 },
    );
  }

  async list(user: AuthUser, companyId: string, query: ListAdSpendQuery) {
    await this.assertCompany(user, companyId, 'products:read');

    const where: Prisma.AdSpendWhereInput = {
      companyId,
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.campaign_id ? { campaignId: query.campaign_id } : {}),
      ...(query.from || query.to
        ? {
            spendDate: {
              ...(query.from ? { gte: toDate(query.from) } : {}),
              ...(query.to ? { lte: toDate(query.to) } : {}),
            },
          }
        : {}),
    };
    const [rows, total, sums] = await Promise.all([
      this.prisma.adSpend.findMany({
        where,
        orderBy: [{ spendDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.per_page,
        take: query.per_page,
      }),
      this.prisma.adSpend.count({ where }),
      this.prisma.adSpend.groupBy({
        by: ['currency'],
        where,
        _sum: { amount: true },
        orderBy: { currency: 'asc' },
      }),
    ]);
    const [campaignNames, variants] = await Promise.all([
      this.campaigns.namesByIds(
        rows.flatMap((r) => (r.campaignId ? [r.campaignId] : [])),
      ),
      this.products.variantLabels(
        rows.flatMap((r) => (r.variantId ? [r.variantId] : [])),
      ),
    ]);

    return {
      data: rows.map((r) => ({
        id: r.id,
        date: day(r.spendDate),
        channel: r.channel,
        amount: r.amount.toFixed(2),
        currency: r.currency,
        campaign: r.campaignId
          ? { id: r.campaignId, name: campaignNames.get(r.campaignId) ?? '' }
          : null,
        variant: r.variantId
          ? {
              id: r.variantId,
              sku: variants.get(r.variantId)?.sku ?? '',
              productName: variants.get(r.variantId)?.name ?? '',
            }
          : null,
      })),
      meta: {
        page: query.page,
        per_page: query.per_page,
        total,
        totals: sums.map((s) => ({
          currency: s.currency,
          amount: s._sum?.amount?.toFixed(2) ?? '0.00',
        })),
      },
    };
  }

  /**
   * For other modules (CMP-03): spend lines of a company in a date range that belong to the
   * given campaigns, or have no campaign and belong to one of the given variants. Read-only;
   * the caller has already checked the company permission.
   */
  async linesForAdvice(
    companyId: string,
    range: { from: string; to: string },
    campaignIds: string[],
    variantIds: string[],
  ) {
    const MAX_LINES = 50_000;
    const rows = await this.prisma.adSpend.findMany({
      where: {
        companyId,
        spendDate: { gte: toDate(range.from), lte: toDate(range.to) },
        OR: [
          { campaignId: { in: campaignIds } },
          { campaignId: null, variantId: { in: variantIds } },
        ],
      },
      select: {
        spendDate: true,
        channel: true,
        campaignId: true,
        variantId: true,
        amount: true,
        currency: true,
      },
      take: MAX_LINES,
    });
    return rows.map((r) => ({
      date: day(r.spendDate),
      channel: r.channel,
      campaignId: r.campaignId,
      variantId: r.variantId,
      amount: r.amount.toFixed(2),
      currency: r.currency,
    }));
  }

  /** Permission in the company, and the company exists in this tenant (404 otherwise). */
  private async assertCompany(
    user: AuthUser,
    companyId: string,
    permission: 'products:read' | 'products:write',
  ): Promise<void> {
    await this.access.assertCompanyPermission(user, companyId, permission);
    if (!(await this.companies.namesByIds([companyId])).has(companyId)) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Firma bulunamadı',
      });
    }
  }

  /** Turns campaign names, SKUs and barcodes into ids of this company; one error per row. */
  private async resolve(companyId: string, rows: ParsedAdSpend[]) {
    const lines: SpendLine[] = [];
    const errors: RowError[] = [];
    const campaigns = rows.some((r) => r.campaign)
      ? await this.campaigns.linkTargets(companyId)
      : [];
    // SKUs ignore case in the service; a SKU typed in another case still matches.
    const variants = await this.products.matchVariantsForChannel(
      companyId,
      rows.flatMap((r) => (r.barcode ? [r.barcode] : [])),
      rows.flatMap((r) => (r.sku ? [r.sku] : [])),
    );
    const bySku = new Map(variants.map((v) => [v.sku.toLowerCase(), v.id]));
    const byBarcode = new Map(
      variants.flatMap((v) => (v.barcode ? [[v.barcode, v.id] as const] : [])),
    );

    const seen = new Map<string, number>();
    for (const r of rows) {
      const fail = (column: RowError['column'], message: string) =>
        errors.push({ row: r.row, column, message });

      const skuId = r.sku ? bySku.get(r.sku.toLowerCase()) : undefined;
      if (r.sku && !skuId) {
        fail('sku', 'Bu SKU firmada bulunamadı');
        continue;
      }
      const barcodeId = r.barcode ? byBarcode.get(r.barcode) : undefined;
      if (r.barcode && !barcodeId) {
        fail('barkod', 'Bu barkod firmada bulunamadı');
        continue;
      }
      if (skuId && barcodeId && skuId !== barcodeId) {
        fail('barkod', 'SKU ve barkod farklı ürünlere ait');
        continue;
      }

      let campaignId: string | null = null;
      if (r.campaign) {
        let found = campaigns.filter(
          (c) => c.channel === r.channel && fold(c.name) === fold(r.campaign!),
        );
        // Same name more than once: the one running on the spend date.
        if (found.length > 1) {
          found = found.filter(
            (c) => day(c.startsAt) <= r.date && r.date <= day(c.endsAt),
          );
        }
        if (found.length !== 1) {
          fail(
            'kampanya',
            'Bu kanalda bu adla tek bir kampanya bulunamadı (Kampanyalar ekranındaki adı yazın)',
          );
          continue;
        }
        campaignId = found[0].id;
      }

      const line: SpendLine = {
        channel: r.channel,
        date: r.date,
        campaignId,
        variantId: skuId ?? barcodeId ?? null,
        amount: r.amount,
        currency: r.currency,
      };
      const first = seen.get(lineKey(line));
      if (first) {
        fail(
          null,
          `${first}. satırla aynı gün, kanal, kampanya ve ürün; tek satırda toplayın`,
        );
        continue;
      }
      seen.set(lineKey(line), r.row);
      lines.push(line);
    }
    return { lines, errors };
  }
}
