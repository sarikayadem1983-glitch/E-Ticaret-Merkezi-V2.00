import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FixedWindowPolicy } from './rate-limit.config.js';
import { RateLimiterService } from './rate-limiter.service.js';

/** Per user and minute, shared by every route of the same kind. */
export const BULK_LIMITS = {
  export: { limit: 20, windowMs: 60_000 },
  import: { limit: 30, windowMs: 60_000 },
} satisfies Record<string, FixedWindowPolicy>;

type BulkKind = keyof typeof BULK_LIMITS;
const BULK_KIND = 'bulk-kind';

/** Runs after the global guards, so the signed-in user is known and allowed. */
@Injectable()
export class BulkLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.reflector.get<BulkKind>(BULK_KIND, context.getHandler());
    const { user } = context
      .switchToHttp()
      .getRequest<{ user: { sub: string } }>();
    await this.limiter.hit(`bulk-${kind}:${user.sub}`, BULK_LIMITS[kind]);
    return true;
  }
}

/** Whole-file exports and imports build or read large data in memory. The module must import RateLimitModule. */
export const BulkLimit = (kind: BulkKind) =>
  applyDecorators(SetMetadata(BULK_KIND, kind), UseGuards(BulkLimitGuard));
