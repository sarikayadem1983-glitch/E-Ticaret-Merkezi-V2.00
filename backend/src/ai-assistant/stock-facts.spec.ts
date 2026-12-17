import { describe, expect, it } from 'vitest';
import type { StockReportRow } from '../reports/stock-report.js';
import { buildStockFacts } from './stock-facts.js';

function row(over: Partial<StockReportRow>): StockReportRow {
  return {
    variantId: 'v',
    companyId: 'c',
    sku: 'SKU',
    name: 'Ürün',
    onHand: 10,
    available: 10,
    soldUnits: 0,
    turnover: null,
    daysOfCover: null,
    outOfStock: false,
    unitCost: null,
    value: null,
    currency: null,
    ...over,
  };
}

const totals = (over = {}) => ({
  variants: 0,
  outOfStock: 0,
  missingCost: 0,
  ...over,
});

describe('AIE-02 buildStockFacts', () => {
  it('states totals, out-of-stock and critical counts', () => {
    const rows = [
      row({ sku: 'A', name: 'Boş', onHand: 0, available: 0, outOfStock: true }),
      row({ sku: 'B', name: 'Az', daysOfCover: 3, soldUnits: 10 }),
      row({ sku: 'C', name: 'Bol', daysOfCover: 90, soldUnits: 1 }),
    ];
    const facts = buildStockFacts({
      rows,
      totals: totals({ variants: 3, outOfStock: 1 }),
      days: 30,
    });
    expect(facts).toContain('Toplam varyant sayısı: 3.');
    expect(facts).toContain('Stoksuz varyant sayısı: 1.');
    expect(facts).toContain('Stoksuz ürün: Boş (A).');
    expect(facts).toContain(
      'Kritik stok (7 gün içinde tükenecek) varyant sayısı: 1.',
    );
    expect(facts.some((f) => f.startsWith('Kritik stok: Az (B)'))).toBe(true);
  });

  it('lists the top five sellers in order and never more', () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      row({ sku: `S${i}`, name: `P${i}`, soldUnits: i + 1 }),
    );
    const facts = buildStockFacts({
      rows,
      totals: totals({ variants: 8 }),
      days: 14,
    });
    const sellers = facts.filter((f) => f.includes('en çok satanı'));
    expect(sellers).toHaveLength(5);
    expect(sellers[0]).toBe('Son 14 günün en çok satanı #1: P7 (S7), 8 adet.');
  });

  it('hides the cost fact when no cost is visible', () => {
    const facts = buildStockFacts({
      rows: [row({ unitCost: null })],
      totals: totals({ variants: 1, missingCost: 0 }),
      days: 30,
    });
    expect(facts.join(' ')).not.toContain('Maliyeti');
  });

  it('shows the cost fact when costs are visible', () => {
    const facts = buildStockFacts({
      rows: [row({ unitCost: '10.00' })],
      totals: totals({ variants: 1, missingCost: 0 }),
      days: 30,
    });
    expect(facts).toContain('Maliyeti girilmemiş varyant sayısı: 0.');
  });

  it('keeps at most 40 facts of at most 200 characters', () => {
    const rows = Array.from({ length: 200 }, (_, i) =>
      row({
        sku: `K${i}`,
        name: 'x'.repeat(500),
        outOfStock: true,
        onHand: 0,
        available: 0,
        soldUnits: i + 1,
        daysOfCover: 1,
      }),
    );
    const facts = buildStockFacts({
      rows,
      totals: totals({ variants: 200, outOfStock: 200 }),
      days: 30,
    });
    expect(facts.length).toBeLessThanOrEqual(40);
    for (const f of facts) expect(f.length).toBeLessThanOrEqual(200);
  });

  it('gives an empty catalog only the zero totals', () => {
    const facts = buildStockFacts({ rows: [], totals: totals(), days: 30 });
    expect(facts).toContain('Toplam varyant sayısı: 0.');
    expect(facts.join(' ')).not.toContain('tenant');
  });
});
