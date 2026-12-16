import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  PayloadTooLargeException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { IsString, IsUUID, MaxLength } from 'class-validator';
import type { AuthUser } from '../auth/decorators.js';
import { ProductsService } from '../catalog/products.service.js';
import { RequestContext } from '../common/request-context.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { jobIdFor, QueueService } from '../queue/queue.service.js';
import {
  defineJob,
  type JobContext,
  type JobDefinition,
} from '../queue/queue.types.js';
import { MembershipsRepository } from '../memberships/memberships.repository.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { toCsv } from './csv-writer.js';
import { errorText, ImportsService } from './imports.service.js';
import {
  ASYNC_MAX_BYTES,
  ASYNC_MAX_ROWS,
  type ParsedProduct,
  type RowError,
  validate,
} from './product-csv.js';
import { fetchPublicText, SafeFetchError } from './safe-fetch.js';

export class StartImportJobDto {
  @IsUUID()
  companyId: string;

  @IsString()
  @MaxLength(ASYNC_MAX_BYTES)
  csv: string;
}

export class StartUrlImportJobDto {
  @IsUUID()
  companyId: string;

  @IsString()
  @MaxLength(2048)
  url: string;
}

/** Downloads per store: each one makes the server call an outside address. */
const URL_FETCH_LIMIT = { limit: 10, windowMs: 60_000 };

const URL_ERROR_MESSAGES: Record<SafeFetchError['code'], string> = {
  URL_NOT_ALLOWED: 'Bu adrese izin verilmiyor (yalnız herkese açık https)',
  URL_UNREACHABLE: 'Adresten dosya alınamadı (yönlendirme takip edilmez)',
  URL_TOO_LARGE: 'Dosya çok büyük; bölün',
  URL_NOT_CSV: 'Adres UTF-8 CSV dosyası döndürmüyor',
};

interface ImportQueuePayload {
  importJobId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** BullMQ states in which the owning queue job can still run the row. */
const LIVE_QUEUE_STATES = new Set([
  'waiting',
  'wait',
  'active',
  'delayed',
  'prioritized',
  'waiting-children',
]);
/** Row errors kept for the report. */
export const MAX_STORED_ERRORS = 1000;
/** Progress is written after this many products (and always at the end). */
export const PROGRESS_EVERY = 25;
/** A run holds the row this long; every progress save extends it. */
export const LEASE_MS = 120_000;

export const IMPORT_ERROR_MESSAGES: Record<string, string> = {
  IMPORT_FORBIDDEN:
    'İçe aktarmayı başlatan kullanıcının bu firmada ürün yazma yetkisi kalmadı',
  IMPORT_INVALID_FILE: 'Dosya artık geçerli değil; yeniden yükleyin',
  IMPORT_ABANDONED:
    'İçe aktarma tamamlanamadı; kaldığı yerden yeniden başlatın',
};

const VIEW_FIELDS = {
  id: true,
  companyId: true,
  kind: true,
  status: true,
  total: true,
  processed: true,
  created: true,
  skipped: true,
  errors: true,
  errorCode: true,
  runToken: true,
  createdBy: true,
  queuedAt: true,
  startedAt: true,
  finishedAt: true,
} satisfies Prisma.ImportJobSelect;

type ViewRow = Prisma.ImportJobGetPayload<{ select: typeof VIEW_FIELDS }>;

/** API view: no CSV (business data), no run token, error count instead of the list. */
function view(row: ViewRow) {
  const { errors, runToken: _runToken, createdBy: _createdBy, ...rest } = row;
  return {
    ...rest,
    errorCount: Array.isArray(errors) ? errors.length : 0,
    errorMessage: row.errorCode
      ? (IMPORT_ERROR_MESSAGES[row.errorCode] ?? null)
      : null,
  };
}

function parseQueuePayload(raw: unknown): ImportQueuePayload {
  const id = (raw as { importJobId?: unknown } | null)?.importJobId;
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('invalid');
  return { importJobId: id };
}

const notFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Bulunamadı' });

/** Permission loss while running: the import stops instead of skipping rows. */
function isAccessError(error: unknown): boolean {
  return (
    error instanceof ForbiddenException || error instanceof NotFoundException
  );
}

/**
 * IMP-02: queued product import up to 10.000 rows. The file is validated in full before a
 * job exists (same rules as IMP-01), then stored in import_jobs; the queue job carries only
 * the row id. The worker creates products one by one through ProductsService as the user
 * who started the import: that user's role is read from the database for every product, so
 * a revoked role stops the import, and the audit log names that user. `processed` is the
 * resume cursor: a retried or restarted job continues from it, and a product whose SKUs
 * all exist when reached again (created just before a crash) is counted as skipped.
 */
@Injectable()
export class ImportJobsService implements OnModuleInit {
  private readonly logger = new Logger('ImportJobs');
  readonly definition: JobDefinition<ImportQueuePayload> = defineJob({
    name: 'imports.products',
    attempts: 3,
    backoffMs: 5000,
    parse: parseQueuePayload,
    onFinalFailure: (raw, ctx) => this.abandon(raw, ctx.jobId),
  });

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly queue: QueueService,
    private readonly imports: ImportsService,
    private readonly products: ProductsService,
    private readonly memberships: MembershipsRepository,
    private readonly limiter: RateLimiterService,
  ) {}

  onModuleInit(): void {
    this.queue.register(this.definition, (payload, context) =>
      this.run(payload, context),
    );
  }

  /**
   * Validates the whole file; with any row error nothing is queued and the report is
   * returned (job: null). Otherwise the job is stored and queued.
   */
  async start(user: AuthUser, dto: StartImportJobDto) {
    // MaxLength counts characters; the stored limit is bytes.
    if (Buffer.byteLength(dto.csv) > ASYNC_MAX_BYTES) {
      throw new PayloadTooLargeException({
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Dosya çok büyük; bölün',
      });
    }
    // The database cannot store a NUL character; refuse it here, not with a 500.
    if (dto.csv.includes('\0')) {
      throw new UnprocessableEntityException({
        code: 'INVALID_FILE',
        message: 'Dosya UTF-8 CSV metni değil',
      });
    }
    const parsed = await this.imports.prepare(
      user,
      dto.companyId,
      dto.csv,
      ASYNC_MAX_ROWS,
    );
    const report = {
      rows: parsed.rows,
      products: parsed.products.length,
      variants: parsed.variants,
      errors: parsed.errors,
    };
    if (parsed.errors.length > 0 || parsed.products.length === 0) {
      return { data: { report, job: null } };
    }
    // One running import per company: bounds stored files and worker load.
    const active = await this.prisma.importJob.count({
      where: {
        companyId: dto.companyId,
        status: { in: ['queued', 'running'] },
      },
    });
    if (active > 0) throw notRetryable('IMPORT_JOB_ACTIVE');
    const tenantId = TenantContext.requireTenantId();
    const id = randomUUID();
    const runToken = jobIdFor(this.definition, tenantId, id);
    // The partial unique index import_jobs_one_active_per_company closes the race
    // between the count above and this insert.
    const row = await this.prisma.importJob
      .create({
        data: {
          id,
          tenantId,
          companyId: dto.companyId,
          kind: 'products',
          createdBy: user.sub,
          csv: dto.csv,
          total: parsed.products.length,
          runToken,
        },
        select: VIEW_FIELDS,
      })
      .catch((error: unknown) => {
        if ((error as { code?: unknown })?.code === 'P2002') {
          throw notRetryable('IMPORT_JOB_ACTIVE');
        }
        throw error;
      });
    await this.enqueue(id, id);
    return { data: { report, job: view(row) } };
  }

  /** IMP-03: same as `start`, with the file downloaded from a public address. */
  async startFromUrl(user: AuthUser, dto: StartUrlImportJobDto) {
    // Permission first: no request leaves the server for someone who may not import.
    await this.imports.assertCompany(user, dto.companyId);
    await this.limiter.hit(
      `import-url:${TenantContext.requireTenantId()}`,
      URL_FETCH_LIMIT,
    );
    let csv: string;
    try {
      csv = await fetchPublicText(dto.url, ASYNC_MAX_BYTES);
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      throw new UnprocessableEntityException({
        code: error.code,
        message: URL_ERROR_MESSAGES[error.code],
      });
    }
    return this.start(user, { companyId: dto.companyId, csv });
  }

  async list(user: AuthUser, companyId: string) {
    await this.imports.assertCompany(user, companyId);
    const rows = await this.prisma.importJob.findMany({
      where: { companyId },
      select: VIEW_FIELDS,
      orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return { data: rows.map(view) };
  }

  async get(user: AuthUser, id: string) {
    return { data: view(await this.load(user, id)) };
  }

  /** Row errors as CSV (same format and injection guard as the exports). */
  async errorReport(user: AuthUser, id: string): Promise<string> {
    const row = await this.load(user, id);
    const errors = (Array.isArray(row.errors)
      ? row.errors
      : []) as unknown as RowError[];
    return toCsv(
      ['satir', 'kolon', 'hata'],
      errors.map((e) => [e.row, e.column, e.message]),
    );
  }

  /**
   * Continues a failed job, or one whose queue job is gone, from its cursor. One
   * conditional UPDATE hands the row to a new queue job, so concurrent retries start it
   * once and the previous queue job can no longer touch it.
   */
  async retry(user: AuthUser, id: string) {
    const row = await this.load(user, id);
    // The job runs as its importer, so only the importer may resume it.
    if (row.createdBy !== user.sub) {
      throw new ForbiddenException({
        code: 'IMPORT_NOT_OWNER',
        message: 'Yalnızca içe aktarmayı başlatan kullanıcı devam ettirebilir',
      });
    }
    if (row.status === 'succeeded') throw notRetryable('IMPORT_JOB_DONE');
    if (row.status !== 'failed') {
      const state = row.runToken
        ? await this.queue.jobState(this.definition, row.runToken).catch(() => {
            throw queueUnavailable();
          })
        : 'missing';
      if (LIVE_QUEUE_STATES.has(state)) throw notRetryable('IMPORT_JOB_ACTIVE');
    }
    const key = `${id}:retry:${randomUUID()}`;
    const runToken = jobIdFor(
      this.definition,
      TenantContext.requireTenantId(),
      key,
    );
    const { count } = await this.prisma.importJob
      .updateMany({
        where: { id, status: row.status, runToken: row.runToken },
        data: { status: 'queued', runToken, errorCode: null, finishedAt: null },
      })
      .catch((error: unknown) => {
        // Another import of the company is active (one-active index).
        if ((error as { code?: unknown })?.code === 'P2002') {
          throw notRetryable('IMPORT_JOB_ACTIVE');
        }
        throw error;
      });
    if (count === 0) throw notRetryable('IMPORT_JOB_ACTIVE');
    await this.enqueue(id, key);
    return this.get(user, id);
  }

  private async enqueue(id: string, key: string): Promise<void> {
    try {
      await this.queue.enqueue(
        this.definition,
        { importJobId: id },
        { idempotencyKey: key },
      );
    } catch {
      // The row stays queued without a live job: retry() can start it later.
      throw queueUnavailable();
    }
  }

  /** Visible only to members with products:write in the job's company (as starting one). */
  private async load(user: AuthUser, id: string) {
    const row = await this.prisma.importJob.findFirst({
      where: { id },
      select: VIEW_FIELDS,
    });
    if (!row) throw notFound();
    try {
      await this.imports.assertCompany(user, row.companyId);
    } catch (error) {
      if (error instanceof NotFoundException) throw notFound();
      throw error;
    }
    return row;
  }

  private async abandon(raw: unknown, jobId: string): Promise<void> {
    const id = (raw as { importJobId?: unknown } | null)?.importJobId;
    if (typeof id !== 'string' || !UUID.test(id)) return;
    // A run that still holds a live lease is not abandoned: it finishes the row itself.
    await this.prisma.importJob.updateMany({
      where: {
        id,
        runToken: jobId,
        status: { in: ['queued', 'running'] },
        OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
      },
      data: {
        status: 'failed',
        errorCode: 'IMPORT_ABANDONED',
        finishedAt: new Date(),
        lease: null,
        leaseUntil: null,
      },
    });
  }

  /** Queue handler. Runs inside the job's tenant context (QueueService). */
  async run(
    { importJobId }: ImportQueuePayload,
    context: JobContext,
  ): Promise<void> {
    const owned = { id: importJobId, runToken: context.jobId };
    const job = await this.prisma.importJob.findFirst({
      where: { ...owned, status: { in: ['queued', 'running'] } },
      select: {
        companyId: true,
        createdBy: true,
        csv: true,
        processed: true,
        created: true,
        skipped: true,
        errors: true,
      },
    });
    // Not ours (retried elsewhere), finished, or gone: nothing to do.
    if (!job) return;
    // Lease: a re-delivered copy of the same queue job (stalled lock) cannot run the row
    // while another worker holds it. Every later write is fenced by this lease.
    const lease = randomUUID();
    const now = new Date();
    const claimed = await this.prisma.importJob.updateMany({
      where: {
        ...owned,
        status: { in: ['queued', 'running'] },
        OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
      },
      data: {
        status: 'running',
        lease,
        leaseUntil: new Date(now.getTime() + LEASE_MS),
      },
    });
    if (claimed.count === 0) {
      // Held by another run, or by one that crashed: wait until the lease ends without
      // spending an attempt (a crashed run's lease simply expires), then try again.
      const held = await this.prisma.importJob.findFirst({
        where: owned,
        select: { leaseUntil: true },
      });
      const waitMs = held?.leaseUntil
        ? held.leaseUntil.getTime() - Date.now() + 1000
        : 1000;
      if (context.defer) await context.defer(Math.max(1000, waitMs));
      throw new Error('IMPORT_LEASE_HELD');
    }
    const fenced: Fence = { ...owned, lease };
    await this.prisma.importJob.updateMany({
      where: { ...fenced, startedAt: null },
      data: { startedAt: now },
    });

    // Format only: existing SKUs are expected on resume and handled per product.
    const parsed = validate(job.csv, ASYNC_MAX_ROWS);
    if (parsed.errors.length > 0) {
      await this.finish(fenced, 'failed', 'IMPORT_INVALID_FILE');
      return;
    }
    // The importer as a token-less principal: every permission check on the write path
    // reads the database (AccessService), never these fields.
    const user: AuthUser = {
      sub: job.createdBy,
      tid: TenantContext.requireTenantId(),
      perms: [],
      ver: 0,
    };
    try {
      await RequestContext.enter({ requestId: `import-${importJobId}` }, () => {
        RequestContext.setUser(job.createdBy);
        return this.process(fenced, job, parsed.products, user);
      });
    } catch (error) {
      // Hand the row back so the queue's retry can take it right away (progress is saved).
      await this.prisma.importJob
        .updateMany({ where: fenced, data: { lease: null, leaseUntil: null } })
        .catch(() => undefined);
      throw error;
    }
  }

  private async process(
    owned: Fence,
    start: {
      companyId: string;
      processed: number;
      created: number;
      skipped: number;
      errors: Prisma.JsonValue;
    },
    products: ParsedProduct[],
    user: AuthUser,
  ): Promise<void> {
    let { processed, created, skipped } = start;
    const errors = (Array.isArray(start.errors)
      ? [...start.errors]
      : []) as unknown as RowError[];
    let dirty = 0;
    const save = async (): Promise<boolean> => {
      const { count } = await this.prisma.importJob.updateMany({
        where: owned,
        data: {
          processed,
          created,
          skipped,
          errors: errors as unknown as Prisma.InputJsonValue,
          leaseUntil: new Date(Date.now() + LEASE_MS),
        },
      });
      dirty = 0;
      return count > 0;
    };

    const tenantId = TenantContext.requireTenantId();
    for (let i = processed; i < products.length; i++) {
      const p = products[i];
      // Roles are re-read inside create(); this covers what roles do not: a deactivated
      // user or membership, a removed user, a suspended store.
      const state = await this.memberships.sessionState(tenantId, user.sub);
      if (!state?.usable) {
        await save();
        await this.finish(owned, 'failed', 'IMPORT_FORBIDDEN');
        return;
      }
      // Resume after a crash between "product created" and "progress saved".
      const taken = await this.products.takenIdentifiers(
        p.variants.map((v) => v.sku),
        [],
      );
      if (p.variants.every((v) => taken.skus.has(v.sku.toLowerCase()))) {
        skipped++;
      } else {
        try {
          await this.products.create(user, {
            companyId: start.companyId,
            name: p.name,
            vatRate: p.vatRate,
            variants: p.variants.map((v) => ({
              sku: v.sku,
              barcode: v.barcode,
              prices: v.price ? [{ channel: 'list', ...v.price }] : undefined,
            })),
          });
          created++;
        } catch (error) {
          if (isAccessError(error)) {
            await save();
            await this.finish(owned, 'failed', 'IMPORT_FORBIDDEN');
            return;
          }
          // Infrastructure errors (DB, network) are retried by the queue from the cursor;
          // only a refusal of this product (4xx) becomes a row error.
          if (!(error instanceof HttpException) || error.getStatus() >= 500) {
            await save();
            throw error;
          }
          if (errors.length < MAX_STORED_ERRORS) {
            errors.push({
              row: p.variants[0].row,
              column: null,
              message: errorText(error),
            });
          }
        }
      }
      processed = i + 1;
      dirty++;
      // Ownership lost (retried by someone else): stop without touching the row.
      if (dirty >= PROGRESS_EVERY && !(await save())) return;
    }
    if (!(await save())) return;
    await this.finish(owned, 'succeeded', null);
    this.logger.log(
      `import=${owned.id} done processed=${processed} created=${created} skipped=${skipped} errors=${errors.length}`,
    );
  }

  private async finish(
    owned: Fence,
    status: 'succeeded' | 'failed',
    errorCode: string | null,
  ): Promise<void> {
    await this.prisma.importJob.updateMany({
      where: owned,
      data: {
        status,
        errorCode,
        finishedAt: new Date(),
        lease: null,
        leaseUntil: null,
        // A finished import no longer needs the file (business data).
        ...(status === 'succeeded' ? { csv: '' } : {}),
      },
    });
  }
}

type Fence = { id: string; runToken: string; lease: string };

function notRetryable(code: 'IMPORT_JOB_DONE' | 'IMPORT_JOB_ACTIVE') {
  return new ConflictException({
    code,
    message:
      code === 'IMPORT_JOB_DONE'
        ? 'İçe aktarma tamamlandı'
        : 'İçe aktarma hâlâ çalışıyor',
  });
}

function queueUnavailable() {
  return new ServiceUnavailableException({
    code: 'QUEUE_UNAVAILABLE',
    message: 'İş kuyruğu şu an kullanılamıyor; biraz sonra yeniden deneyin',
  });
}
