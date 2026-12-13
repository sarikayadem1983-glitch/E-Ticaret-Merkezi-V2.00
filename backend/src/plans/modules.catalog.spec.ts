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
const open = (legacy: typeof BOTH, rows: ReturnType<typeof row>[] = []) =>
  [...effectiveModules(legacy, rows, NOW)].sort();

describe('effectiveModules (OPS-04 portals)', () => {
  it('keeps what existing tenants have today when there is no row', () => {
    expect(open(BOTH)).toEqual(['efatura', 'panel', 'trendyol']);
    expect(open(ONLY_INVOICE)).toEqual(['efatura']);
  });

  it.each(['disabled', 'ended', 'pending_payment', 'nonsense'])(
    'a %s row closes the portal',
    (status) => {
      expect(open(BOTH, [row('trendyol', status)])).toEqual([
        'efatura',
        'panel',
      ]);
    },
  );

  it('an active row opens a portal the tenant did not have', () => {
    expect(open(ONLY_INVOICE, [row('panel', 'active')])).toEqual([
      'efatura',
      'panel',
    ]);
  });

  it('a channel portal needs the panel', () => {
    expect(open(BOTH, [row('panel', 'disabled')])).toEqual(['efatura']);
    expect(open(ONLY_INVOICE, [row('trendyol', 'active')])).toEqual([
      'efatura',
    ]);
  });

  it('an active row past its period is closed', () => {
    const ended = new Date('2026-12-14T11:59:59Z');
    expect(open(BOTH, [row('efatura', 'active', ended)])).toEqual([
      'panel',
      'trendyol',
    ]);
  });

  it('ignores rows of unknown portals', () => {
    expect(open(ONLY_INVOICE, [row('unknown', 'active')])).toEqual(['efatura']);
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

  // Without a plan there is no invoice quota, which would mean unlimited.
  it('an e-invoice portal opened without a plan gets the trial limits', () => {
    expect(
      effectiveProducts(
        { pazarvisionEnabled: true, faturakesPlan: null },
        [row('efatura', 'active')],
        NOW,
      ),
    ).toEqual({ pazarvisionEnabled: true, faturakesPlan: 'fk-trial' });
  });
});
