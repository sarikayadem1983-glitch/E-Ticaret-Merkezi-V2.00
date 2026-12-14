import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../rate-limit/redis.provider.js';

/** Trendyol keeps a batch result for 4 hours; until then the outcome may be open. */
export const SEND_LOCK_SECONDS = 4 * 60 * 60;

/**
 * INT-TY-01b-2: remembers which barcodes of an account were just sent for
 * creation, so a second job (double click, retry after a timeout) does not
 * create them again before the product pull has linked them.
 */
@Injectable()
export class TrendyolSendLock {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  private key = (accountId: string, barcode: string) =>
    `ty-create:${accountId}:${barcode}`;

  /** False when any barcode is already locked (then none of them is taken). */
  async take(accountId: string, barcodes: readonly string[]): Promise<boolean> {
    const taken: string[] = [];
    for (const barcode of barcodes) {
      const ok = await this.redis.set(
        this.key(accountId, barcode),
        '1',
        'EX',
        SEND_LOCK_SECONDS,
        'NX',
      );
      if (ok !== 'OK') {
        await this.release(accountId, taken);
        return false;
      }
      taken.push(barcode);
    }
    return true;
  }

  /** Only when the marketplace certainly did not accept the request. */
  async release(accountId: string, barcodes: readonly string[]): Promise<void> {
    if (barcodes.length === 0) return;
    await this.redis.del(...barcodes.map((b) => this.key(accountId, b)));
  }
}
