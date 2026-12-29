import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import type { AuthUser } from '../auth/decorators.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  ChannelQuestionStatus,
  ListChannelQuestionsQuery,
} from './channel-questions.dto.js';

export const READ = 'orders:read';

export interface ChannelQuestionOwner {
  companyId: string;
  channelAccountId: string;
  channel: string;
}

export interface ChannelQuestionUpsertInput {
  externalId: string;
  status: ChannelQuestionStatus;
  questionText: string;
  productName: string | null;
  productRef: string | null;
  productUrl: string | null;
  answerText: string | null;
  askedAt: Date;
  answeredAt: Date | null;
}

export interface UpsertManyResult {
  created: number;
  updated: number;
  unchanged: number;
}

const QUESTION_FIELDS = {
  id: true,
  channel: true,
  companyId: true,
  channelAccountId: true,
  status: true,
  questionText: true,
  productName: true,
  productRef: true,
  productUrl: true,
  answerText: true,
  askedAt: true,
  answeredAt: true,
} satisfies Prisma.ChannelQuestionSelect;

type QuestionRow = Prisma.ChannelQuestionGetPayload<{
  select: typeof QUESTION_FIELDS;
}>;

const EXISTING_FIELDS = {
  id: true,
  externalId: true,
  status: true,
  questionText: true,
  productName: true,
  productRef: true,
  productUrl: true,
  answerText: true,
  askedAt: true,
  answeredAt: true,
} satisfies Prisma.ChannelQuestionSelect;

type ExistingRow = Prisma.ChannelQuestionGetPayload<{
  select: typeof EXISTING_FIELDS;
}>;

const WAITING_WHERE = {
  status: 'WAITING',
  channelAccount: { deletedAt: null, isActive: true },
} satisfies Prisma.ChannelQuestionWhereInput;

const sameQuestion = (
  row: ExistingRow,
  item: ChannelQuestionUpsertInput,
): boolean =>
  row.status === item.status &&
  row.questionText === item.questionText &&
  row.productName === item.productName &&
  row.productRef === item.productRef &&
  row.productUrl === item.productUrl &&
  row.answerText === item.answerText &&
  row.askedAt.getTime() === item.askedAt.getTime() &&
  (row.answeredAt?.getTime() ?? null) === (item.answeredAt?.getTime() ?? null);

const view = (row: QuestionRow) => ({
  id: row.id,
  channel: row.channel,
  companyId: row.companyId,
  channelAccountId: row.channelAccountId,
  status: row.status as ChannelQuestionStatus,
  question: row.questionText,
  productName: row.productName,
  productRef: row.productRef,
  productUrl: row.productUrl,
  answer: row.answerText,
  askedAt: row.askedAt.toISOString(),
  answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
});

/**
 * Sole owner of `channel_questions`. Marketplace sync handlers write through
 * `upsertMany`; UI reads go through `list`, scoped by `companyScope`.
 */
@Injectable()
export class ChannelQuestionsService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
  ) {}

  /**
   * Idempotent batch upsert keyed by `(tenant_id, channel_account_id, external_id)`.
   * Marketplace state is the source of truth: an ANSWERED row can return to
   * WAITING (e.g. if Trendyol rejects an answer) and is overwritten accordingly.
   */
  async upsertMany(
    owner: ChannelQuestionOwner,
    items: readonly ChannelQuestionUpsertInput[],
  ): Promise<UpsertManyResult> {
    if (items.length === 0) return { created: 0, updated: 0, unchanged: 0 };
    const byExternalId = new Map<string, ChannelQuestionUpsertInput>();
    for (const item of items) byExternalId.set(item.externalId, item);
    const unique = [...byExternalId.values()];
    const tenantId = TenantContext.requireTenantId();

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.channelQuestion.findMany({
        where: {
          channelAccountId: owner.channelAccountId,
          externalId: { in: unique.map((i) => i.externalId) },
        },
        select: EXISTING_FIELDS,
      });
      const existingByExt = new Map(existing.map((r) => [r.externalId, r]));

      let created = 0;
      let updated = 0;
      let unchanged = 0;

      for (const item of unique) {
        const current = existingByExt.get(item.externalId);
        if (current) {
          if (sameQuestion(current, item)) {
            unchanged += 1;
            continue;
          }
          await tx.channelQuestion.update({
            where: { id: current.id },
            data: {
              status: item.status,
              questionText: item.questionText,
              productName: item.productName,
              productRef: item.productRef,
              productUrl: item.productUrl,
              answerText: item.answerText,
              askedAt: item.askedAt,
              answeredAt: item.answeredAt,
            },
          });
          updated += 1;
        } else {
          await tx.channelQuestion.upsert({
            where: {
              tenantId_channelAccountId_externalId: {
                tenantId,
                channelAccountId: owner.channelAccountId,
                externalId: item.externalId,
              },
            },
            create: {
              tenantId,
              companyId: owner.companyId,
              channelAccountId: owner.channelAccountId,
              channel: owner.channel,
              externalId: item.externalId,
              status: item.status,
              questionText: item.questionText,
              productName: item.productName,
              productRef: item.productRef,
              productUrl: item.productUrl,
              answerText: item.answerText,
              askedAt: item.askedAt,
              answeredAt: item.answeredAt,
            },
            update: {
              status: item.status,
              questionText: item.questionText,
              productName: item.productName,
              productRef: item.productRef,
              productUrl: item.productUrl,
              answerText: item.answerText,
              askedAt: item.askedAt,
              answeredAt: item.answeredAt,
            },
          });
          created += 1;
        }
      }

      return { created, updated, unchanged };
    });
  }

  /** When the oldest question still waiting for an answer in this account was asked. */
  async oldestWaitingAt(channelAccountId: string): Promise<Date | null> {
    const row = await this.prisma.channelQuestion.findFirst({
      where: { channelAccountId, status: 'WAITING' },
      orderBy: { askedAt: 'asc' },
      select: { askedAt: true },
    });
    return row?.askedAt ?? null;
  }

  /** Minimal record needed to answer a question, scoped to company and account. */
  async findForAnswer(
    companyId: string,
    channelAccountId: string,
    id: string,
  ): Promise<{
    id: string;
    externalId: string;
    status: ChannelQuestionStatus;
  } | null> {
    const row = await this.prisma.channelQuestion.findFirst({
      where: { id, companyId, channelAccountId },
      select: { id: true, externalId: true, status: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      externalId: row.externalId,
      status: row.status as ChannelQuestionStatus,
    };
  }

  /**
   * Marks a WAITING question as ANSWERED after a live marketplace write.
   * Conditional on `status: 'WAITING'` so an already changed row is untouched.
   */
  async markAnswered(
    id: string,
    answerText: string,
    answeredAt: Date,
  ): Promise<boolean> {
    const { count } = await this.prisma.channelQuestion.updateMany({
      where: { id, status: 'WAITING' },
      data: {
        status: 'ANSWERED',
        answerText,
        answeredAt,
      },
    });
    return count > 0;
  }

  /**
   * Lists customer questions within the member's authorized companies (`orders:read`).
   * `meta.waiting` is the total WAITING count across the authorized scope
   * (independent of pagination and the `status` filter). WAITING rows of a deleted
   * or inactive account can never be refreshed, so they are not counted or listed as
   * waiting; they stay visible in the unfiltered list.
   */
  async list(user: AuthUser, q: ListChannelQuestionsQuery) {
    const page = q.page ?? 1;
    const perPage = q.per_page ?? 20;
    const scope = await this.access.companyScope(user, READ);
    let companyIds: string[] | undefined;
    if (scope === null) {
      companyIds = q.company_id ? [q.company_id] : undefined;
    } else {
      companyIds = q.company_id
        ? scope.filter((id) => id === q.company_id)
        : scope;
    }
    if (companyIds && companyIds.length === 0) {
      return {
        data: [],
        meta: { page, per_page: perPage, total: 0, waiting: 0 },
      };
    }

    const baseWhere: Prisma.ChannelQuestionWhereInput = companyIds
      ? { companyId: { in: companyIds } }
      : {};
    const where: Prisma.ChannelQuestionWhereInput = {
      ...baseWhere,
      ...(q.status === 'WAITING'
        ? WAITING_WHERE
        : q.status
          ? { status: q.status }
          : {}),
    };

    // One snapshot: a pull that commits in between must not mix old rows with new counts.
    const [rows, total, waiting] = await this.prisma.$transaction(
      [
        this.prisma.channelQuestion.findMany({
          where,
          select: QUESTION_FIELDS,
          orderBy: [{ askedAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * perPage,
          take: perPage,
        }),
        this.prisma.channelQuestion.count({ where }),
        this.prisma.channelQuestion.count({
          where: { ...baseWhere, ...WAITING_WHERE },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );

    return {
      data: rows.map(view),
      meta: { page, per_page: perPage, total, waiting },
    };
  }
}
