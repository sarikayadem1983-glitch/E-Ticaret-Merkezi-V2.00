import { describe, expect, it } from 'vitest';
import { dayRange, type EInvoice, invoiceActions, invoiceState } from './e-invoice';

const inv = (
  status: EInvoice['status'],
  issueState: EInvoice['issueState'],
  cancelledAt: string | null = null,
) => ({ status, issueState, cancelledAt });

describe('invoiceActions (FKC-02)', () => {
  it('a fresh draft can be issued and cancelled, not resolved', () => {
    expect(invoiceActions(inv('draft', null))).toEqual({ issue: true, cancel: true, resolve: false });
  });

  it('failed and test drafts can be retried or cancelled', () => {
    for (const s of ['failed', 'test'] as const) {
      expect(invoiceActions(inv('draft', s))).toEqual({ issue: true, cancel: true, resolve: false });
    }
  });

  it('an unknown outcome only allows resolving (no second send)', () => {
    expect(invoiceActions(inv('draft', 'unknown'))).toEqual({
      issue: false,
      cancel: false,
      resolve: true,
    });
  });

  it('sending, sent and cancelled invoices allow nothing', () => {
    const none = { issue: false, cancel: false, resolve: false };
    expect(invoiceActions(inv('draft', 'sending'))).toEqual(none);
    expect(invoiceActions(inv('sent', 'sent'))).toEqual(none);
    expect(invoiceActions(inv('cancelled', null, '2026-12-08T00:00:00Z'))).toEqual(none);
  });
});

describe('invoiceState', () => {
  it('labels status before the send attempt', () => {
    expect(invoiceState({ status: 'sent', issueState: 'sent' }).label).toBe('Kesildi');
    expect(invoiceState({ status: 'cancelled', issueState: 'failed' }).label).toBe('İptal edildi');
    expect(invoiceState({ status: 'draft', issueState: 'unknown' }).tone).toBe('danger');
    expect(invoiceState({ status: 'draft', issueState: null }).label).toBe('Taslak');
  });
});

describe('dayRange', () => {
  it('makes `to` exclusive at the next local midnight', () => {
    const r = dayRange('2026-12-01', '2026-12-31');
    expect(new Date(r.from!).getDate()).toBe(1);
    const to = new Date(r.to!);
    expect([to.getMonth(), to.getDate(), to.getHours()]).toEqual([0, 1, 0]);
  });

  it('leaves empty bounds out', () => {
    expect(dayRange('', '')).toEqual({});
  });
});
