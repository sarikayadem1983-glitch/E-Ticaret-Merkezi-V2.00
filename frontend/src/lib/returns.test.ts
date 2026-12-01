import { describe, expect, it } from 'vitest';
import { canOpenReturn, remainingByLine } from './returns';

describe('returns (SHP-01)', () => {
  it('opens returns only for shipped orders without a marketplace account', () => {
    expect(canOpenReturn({ status: 'delivered', channelAccountId: null })).toBe(true);
    expect(canOpenReturn({ status: 'returned', channelAccountId: null })).toBe(true);
    expect(canOpenReturn({ status: 'created', channelAccountId: null })).toBe(false);
    expect(canOpenReturn({ status: 'cancelled', channelAccountId: null })).toBe(false);
    expect(canOpenReturn({ status: 'delivered', channelAccountId: 'acc' })).toBe(false);
  });

  it('counts open and approved returns, not rejected ones', () => {
    const lines = [
      { id: 'a', quantity: 3 },
      { id: 'b', quantity: 1 },
    ];
    const item = (orderItemId: string, quantity: number) => ({
      id: `${orderItemId}${quantity}`,
      orderItemId,
      sku: 's',
      name: 'n',
      quantity,
      restockedQuantity: 0,
    });
    const left = remainingByLine(lines, [
      { status: 'requested', items: [item('a', 1)] },
      { status: 'approved', items: [item('a', 1), item('b', 1)] },
      { status: 'rejected', items: [item('a', 1)] },
    ]);
    expect(left.get('a')).toBe(1);
    expect(left.get('b')).toBe(0);
  });
});
