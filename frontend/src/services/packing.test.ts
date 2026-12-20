import { describe, expect, it } from 'vitest';
import { nextBarcode, progress, type PackingLine } from './packing';

const line = (
  sku: string,
  requiredQty: number,
  scannedQty: number,
): PackingLine => ({
  sku,
  name: sku,
  barcode: `B-${sku}`,
  requiredQty,
  scannedQty,
});

describe('packing helpers', () => {
  it('sums scanned and required units', () => {
    expect(progress({ lines: [line('A', 2, 1), line('B', 1, 1)] })).toEqual({
      scanned: 2,
      required: 3,
    });
  });
  it('never counts more scans than required', () => {
    expect(progress({ lines: [line('A', 1, 5)] })).toEqual({
      scanned: 1,
      required: 1,
    });
  });
  it('picks the first unfinished line for the manual confirm button', () => {
    expect(nextBarcode({ lines: [line('A', 1, 1), line('B', 2, 0)] })).toBe(
      'B-B',
    );
    expect(nextBarcode({ lines: [line('A', 1, 1)] })).toBeUndefined();
  });
});
