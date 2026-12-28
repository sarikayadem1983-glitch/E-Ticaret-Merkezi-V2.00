import { describe, expect, it } from 'vitest';
import {
  consolidatePicking,
  nextBarcode,
  sendToPackMessage,
  progress,
  type PackingLine,
  type PackingOrder,
} from './packing';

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

describe('consolidatePicking', () => {
  const order = (id: string, lines: PackingOrder['lines']): PackingOrder => ({
    id,
    companyId: 'c',
    channel: 'trendyol',
    orderNo: id,
    packStatus: 'IN_QUEUE',
    slaDeadline: null,
    lines,
  });
  it('sums remaining quantity per SKU across orders, sorted by SKU', () => {
    const rows = consolidatePicking([
      order('o1', [
        { sku: 'B', name: 'Bee', barcode: '2', requiredQty: 2, scannedQty: 0 },
        { sku: 'A', name: 'Ay', barcode: '1', requiredQty: 3, scannedQty: 1 },
      ]),
      order('o2', [
        { sku: 'A', name: 'Ay', barcode: '1', requiredQty: 1, scannedQty: 0 },
        { sku: 'C', name: 'Si', barcode: '3', requiredQty: 1, scannedQty: 1 },
      ]),
    ]);
    expect(rows.map((r) => [r.sku, r.quantity, r.orderIds])).toEqual([
      ['A', 3, ['o1', 'o2']],
      ['B', 2, ['o1']],
    ]);
  });
});

describe('consolidatePicking with a shared placeholder SKU', () => {
  it('keeps two products apart by barcode', () => {
    const o = (id: string, name: string, barcode: string): PackingOrder => ({
      id,
      companyId: 'c',
      channel: 'trendyol',
      orderNo: id,
      packStatus: 'IN_QUEUE',
      slaDeadline: null,
      lines: [{ sku: 'merchantSku', name, barcode, requiredQty: 1, scannedQty: 0 }],
    });
    const rows = consolidatePicking([o('o1', 'Mavi Pantolon', '2'), o('o2', 'Kırmızı Tişört', '1')]);
    expect(rows.map((r) => [r.name, r.quantity])).toEqual([
      ['Kırmızı Tişört', 1],
      ['Mavi Pantolon', 1],
    ]);
  });
});

describe('sendToPackMessage', () => {
  it('reports queued and skipped counts', () => {
    expect(sendToPackMessage({ queued: 3, skipped: 0 })).toBe(
      '3 sipariş paketleme kuyruğuna alındı.',
    );
    expect(sendToPackMessage({ queued: 2, skipped: 1 })).toBe(
      '2 sipariş paketleme kuyruğuna alındı, 1 sipariş atlandı.',
    );
    expect(sendToPackMessage({ queued: 0, skipped: 2 })).toMatch(/hiçbiri/);
  });
});
