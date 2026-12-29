import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  type AuthUser,
  CurrentUser,
  RequireModule,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelQuestionsService } from '../channel-questions/channel-questions.service.js';
import { ChannelsService, MANAGE } from '../channels/channels.service.js';
import {
  ANSWER_MAX,
  ANSWER_MIN,
  type TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** Question answer writes: 20 per user per minute, the same question once per minute. */
export const ANSWER_LIMIT = { limit: 20, windowMs: 60_000 };
export const SAME_QUESTION_LIMIT = { limit: 1, windowMs: 60_000 };

const invalid = (field: string, message: string) =>
  new UnprocessableEntityException({
    code: 'VALIDATION_ERROR',
    message: 'Geçersiz istek',
    errors: [{ field, message }],
  });

const refused = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

/** Exported for tests. Accepts only `{ text }` with 10–2000 trimmed chars. */
export function parseAnswerBody(raw: unknown): { text: string } {
  const r = raw as Record<string, unknown> | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    Object.keys(r).length !== 1 ||
    !Object.hasOwn(r, 'text') ||
    typeof r.text !== 'string'
  ) {
    throw invalid(
      'text',
      `Yalnızca text (${ANSWER_MIN}–${ANSWER_MAX} karakter)`,
    );
  }
  const text = r.text.trim();
  if (text.length < ANSWER_MIN || text.length > ANSWER_MAX) {
    throw invalid(
      'text',
      `Yanıt ${ANSWER_MIN}–${ANSWER_MAX} karakter olmalıdır`,
    );
  }
  return { text };
}

/**
 * Manual live answering of a Trendyol customer question (WAITING only).
 * Needs integration management + orders:write on the company. Refused while
 * SYNC_LIVE_CALLS is off; never automatically retried. Marketplace error texts
 * are never returned; question/answer contents are never logged or audited.
 */
@RequireModule('trendyol')
@Controller(
  'companies/:companyId/channel-accounts/:accountId/trendyol/questions',
)
export class TrendyolQuestionsController {
  private readonly log = new Logger(TrendyolQuestionsController.name);

  constructor(
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly channels: ChannelsService,
    private readonly questions: ChannelQuestionsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  @Post(':questionId/answer')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  async answer(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Param('questionId', uuid) questionId: string,
    @Body() body: unknown,
  ) {
    const req = parseAnswerBody(body);
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    const account = await this.channels.get(user, companyId, accountId);
    if (account.data.channel !== 'trendyol') {
      throw refused('CHANNEL_NOT_SUPPORTED', 'Hesap bir Trendyol hesabı değil');
    }
    if (!account.data.isActive) {
      throw refused('CHANNEL_ACCOUNT_INACTIVE', 'Kanal hesabı pasif');
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    const question = await this.questions.findForAnswer(
      companyId,
      accountId,
      questionId,
    );
    if (!question) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Soru bulunamadı',
      });
    }
    if (question.status !== 'WAITING') {
      throw new ConflictException({
        code: 'QUESTION_NOT_WAITING',
        message: 'Yalnızca yanıt bekleyen sorular yanıtlanabilir',
      });
    }
    const credentials = await this.channels.credentialsFor(
      companyId,
      accountId,
    );
    await this.hits.hit(`questions-answer:${user.sub}`, ANSWER_LIMIT);
    await this.take(accountId);
    await this.hits.hit(
      `questions-answer:${accountId}:${questionId}`,
      SAME_QUESTION_LIMIT,
    );
    await this.call(() =>
      this.adapter.answerQuestion(credentials, question.externalId, req.text),
    );
    const answeredAt = new Date();
    await this.questions
      .markAnswered(questionId, req.text, answeredAt)
      .catch(() =>
        this.log.error(
          `question markAnswered failed for question ${questionId}`,
        ),
      );
    await this.audit
      .record({
        action: 'UPDATE',
        module: 'trendyol',
        entityType: 'ChannelQuestion',
        entityId: questionId,
        after: { accountId, answerLength: req.text.length },
      })
      .catch(() =>
        this.log.error(`question audit failed for question ${questionId}`),
      );
    return {
      data: {
        id: questionId,
        status: 'ANSWERED' as const,
        answer: req.text,
        answeredAt: answeredAt.toISOString(),
      },
    };
  }

  private async take(accountId: string) {
    const budget = await this.limiter
      .take('trendyol', accountId)
      .catch(() => ({ ok: false as const, retryAfterMs: 0 }));
    if (!budget.ok) {
      throw new HttpException(
        { code: 'CHANNEL_RATE_LIMITED', message: 'Pazaryeri limiti doldu' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.kind === 'transient') {
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              "Trendyol yanıt vermedi; yanıt gitmiş olabilir. Yeniden göndermeden önce soruları Trendyol'dan çekin",
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      if (e.kind === 'rate_limited') {
        throw new HttpException(
          { code: 'CHANNEL_RATE_LIMITED', message: 'Pazaryeri limiti doldu' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new HttpException(
        {
          code: e.code,
          message:
            'Trendyol yanıtı kabul etmedi; soru yanıtlanmış veya süresi dolmuş olabilir',
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
