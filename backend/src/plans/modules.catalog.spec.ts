import { describe, expect, it } from 'vitest';
import { effectiveModules, effectiveProducts } from './modules.catalog.js';

const BOTH = { pazarvisionEnabled: true, faturakesPlan: 'fk-pro' };
const ONLY_INVOICE = { pazarvisionEnabled: false, faturakesPlan: 'fk-starter' };
const NOW = new Date('2026-12-14T12:00:00Z');
const row = (
  module: string,
  status: string,
  periodEnd: Date | null = null,
) => ({
  module,
  status,
  periodEnd,
});
const open = (
  legacy: Parameters<typeof effectiveModules>[0],
  rows: ReturnType<typeof row>[] = [],
) => [...effectiveModules(legacy, rows, NOW)].sort();

describe('effectiveModules (OPS-04 portals)', () => {
  it('keeps what existing tenants have today when there is no row', () => {
    expect(open(BOTH)).toEqual([
      'amazon',
      'efatura',
      'hepsiburada',
      'n11',
      'panel',
      'trendyol',
    ]);
    // FaturaKes pulls marketplace orders, so it shares the channel accounts.
    expect(open(ONLY_INVOICE)).toEqual([
      'amazon',
      'efatura',
      'hepsiburada',
      'n11',
      'trendyol',
    ]);
    // The panel has always included e-invoicing.
    expect(open({ pazarvisionEnabled: true, faturakesPlan: null })).toEqual([
      'amazon',
      'efatura',
      'hepsiburada',
      'n11',
      'panel',
      'trendyol',
    ]);
  });

  it.each(['disabled', 'ended', 'pending_payment', 'nonsense'])(
    'a %s row closes the portal',
    (status) => {
      expect(open(BOTH, [row('trendyol', status)])).toEqual([
        'amazon',
        'efatura',
        'hepsiburada',
        'n11',
        'panel',
      ]);
    },
  );

  it('an active row opens a portal the tenant did not have', () => {
    expect(open(ONLY_INVOICE, [row('panel', 'active')])).toEqual(
      ['amazon', 'efatura', 'hepsiburada', 'n11', 'panel'].concat('trendyol'),
    );
  });

  it('a marketplace portal closes with the panel', () => {
    expect(open(BOTH, [row('panel', 'disabled')])).toEqual(['efatura']);
    // A closed or unpaid panel row takes nothing from an invoice-only store.
    for (const status of ['disabled', 'ended', 'pending_payment']) {
      expect(open(ONLY_INVOICE, [row('panel', status)])).toEqual([
        'amazon',
        'efatura',
        'hepsiburada',
        'n11',
        'trendyol',
      ]);
    }
    expect(
      open({ pazarvisionEnabled: false, faturakesPlan: null }, [
        row('trendyol', 'active'),
      ]),
    ).toEqual([]);
  });

  it('e-invoicing included with the panel closes with it', () => {
    expect(
      open({ pazarvisionEnabled: true, faturakesPlan: null }, [
        row('panel', 'disabled'),
      ]),
    ).toEqual([]);
  });

  it('an active row past its period is closed', () => {
    const ended = new Date('2026-12-14T11:59:59Z');
    expect(open(BOTH, [row('efatura', 'active', ended)])).toEqual([
      'amazon',
      'hepsiburada',
      'n11',
      'panel',
      'trendyol',
    ]);
  });

  it('closes Hepsiburada independently', () => {
    expect(open(BOTH, [row('hepsiburada', 'disabled')])).toEqual([
      'amazon',
      'efatura',
      'n11',
      'panel',
      'trendyol',
    ]);
  });
  it('closes n11 independently', () => {
    expect(open(BOTH, [row('n11', 'disabled')])).toEqual([
      'amazon',
      'efatura',
      'hepsiburada',
      'panel',
      'trendyol',
    ]);
  });
  it('closes Amazon independently', () => {
    expect(open(BOTH, [row('amazon', 'disabled')])).toEqual([
      'efatura',
      'hepsiburada',
      'n11',
      'panel',
      'trendyol',
    ]);
  });
  it('ignores rows of unknown portals', () => {
    expect(open(ONLY_INVOICE, [row('unknown', 'active')])).toEqual([
      'amazon',
      'efatura',
      'hepsiburada',
      'n11',
      'trendyol',
    ]);
  });
});

describe('effectiveProducts', () => {
  it('reports the products behind the open portals', () => {
    expect(effectiveProducts(BOTH, [], NOW)).toEqual(BOTH);
    expect(effectiveProducts(BOTH, [row('efatura', 'disabled')], NOW)).toEqual({
      pazarvisionEnabled: true,
      faturakesPlan: null,
    });
  });

  it('does not limit a panel store that has no invoice plan', () => {
    const panel = { pazarvisionEnabled: true, faturakesPlan: null };
    expect(effectiveProducts(panel, [row('efatura', 'active')], NOW)).toEqual(
      panel,
    );
  });

  // Without a plan there is no invoice quota, which would mean unlimited.
  it('an e-invoice portal sold alone gets the trial limits', () => {
    expect(
      effectiveProducts(
        { pazarvisionEnabled: false, faturakesPlan: null },
        [row('efatura', 'active')],
        NOW,
      ),
    ).toEqual({ pazarvisionEnabled: false, faturakesPlan: 'fk-trial' });
  });
});
