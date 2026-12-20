import { describe, expect, it } from 'vitest';
import { fetchPackingQueue, progress, scanBarcode } from './packing';

describe('packing scan', () => {
  it('counts a right scan and completes the order on the last item', async () => {
    const [order] = await fetchPackingQueue();
    let o = order;
    for (const code of ['8690000000011', '8690000000011', '8690000000028']) {
      const r = scanBarcode(o, code);
      expect(r.ok).toBe(true);
      o = r.order;
    }
    expect(o.status).toBe('packed');
    expect(progress(o)).toEqual({ scanned: 3, required: 3 });
  });

  it('rejects a wrong product and an over-scan without changing the order', async () => {
    const [order] = await fetchPackingQueue();
    const wrong = scanBarcode(order, '0000');
    expect(wrong).toMatchObject({ ok: false, reason: 'wrong-product' });
    expect(wrong.order).toBe(order);
    const once = scanBarcode(order, '8690000000028');
    if (!once.ok) throw Error('expected ok');
    expect(scanBarcode(once.order, '8690000000028')).toMatchObject({
      ok: false,
      reason: 'already-complete',
    });
  });
});
