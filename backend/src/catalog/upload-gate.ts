import { ServiceUnavailableException } from '@nestjs/common';

const RETRY_MS = 50;

/**
 * Bounds how many uploads this process buffers and decodes at once, in total and per
 * tenant, so one store can neither exhaust memory nor take every slot. A busy server
 * answers 503 and the client retries; a caller may first wait a short time for a slot.
 */
export class UploadGate {
  private readonly active = new Map<string, number>();
  private total = 0;

  constructor(
    private readonly maxTotal: number,
    private readonly maxPerTenant: number,
  ) {}

  private isFull(tenantId: string): boolean {
    return (
      this.total >= this.maxTotal ||
      (this.active.get(tenantId) ?? 0) >= this.maxPerTenant
    );
  }

  async run<T>(
    tenantId: string,
    fn: () => Promise<T>,
    waitMs = 0,
  ): Promise<T> {
    const deadline = Date.now() + waitMs;
    while (this.isFull(tenantId) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
    // No await between this check and taking the slot.
    if (this.isFull(tenantId)) {
      throw new ServiceUnavailableException({
        code: 'UPLOAD_BUSY',
        message: 'Çok sayıda yükleme sürüyor, biraz sonra tekrar deneyin',
      });
    }
    this.total++;
    this.active.set(tenantId, (this.active.get(tenantId) ?? 0) + 1);
    try {
      return await fn();
    } finally {
      this.total--;
      const left = (this.active.get(tenantId) ?? 1) - 1;
      if (left === 0) this.active.delete(tenantId);
      else this.active.set(tenantId, left);
    }
  }
}
