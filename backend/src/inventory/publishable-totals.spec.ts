import { describe, expect, it, vi } from 'vitest';
import { InventoryService } from './inventory.service.js';

function setup(
  available: Map<string, number> | null,
  safety: [string, number][],
) {
  const products = {
    safetyStocks: vi.fn().mockResolvedValue(new Map(safety)),
  };
  const service = Object.assign(Object.create(InventoryService.prototype), {
    products,
  }) as InventoryService;
  vi.spyOn(service, 'availableTotals').mockResolvedValue(available);
  return { service, products };
}

describe('InventoryService.publishableTotals', () => {
  it('subtracts the safety stock and never goes below zero', async () => {
    const { service } = setup(
      new Map([
        ['a', 10],
        ['b', 2],
        ['c', 1],
        ['d', 5],
      ]),
      [
        ['a', 2],
        ['b', 2],
        ['c', 2],
        ['d', 0],
      ],
    );
    expect(await service.publishableTotals('co', ['a', 'b', 'c', 'd'])).toEqual(
      new Map([
        ['a', 8],
        ['b', 0],
        ['c', 0],
        ['d', 5],
      ]),
    );
  });

  it('leaves a variant without a stock row out instead of reporting 0', async () => {
    const { service } = setup(new Map([['a', 4]]), [['a', 2]]);
    const out = await service.publishableTotals('co', ['a', 'unknown']);
    expect(out?.has('unknown')).toBe(false);
    expect(out?.get('a')).toBe(2);
  });

  it('returns null when the company keeps no stock', async () => {
    const { service, products } = setup(null, []);
    expect(await service.publishableTotals('co', ['a'])).toBeNull();
    expect(products.safetyStocks).not.toHaveBeenCalled();
  });

  it('reads both amounts through the given transaction', async () => {
    const { service, products } = setup(new Map([['a', 4]]), [['a', 2]]);
    const tx = {} as never;
    await service.publishableTotals('co', ['a'], tx);
    expect(service.availableTotals).toHaveBeenCalledWith('co', ['a'], tx);
    expect(products.safetyStocks).toHaveBeenCalledWith(['a'], tx);
  });
});
