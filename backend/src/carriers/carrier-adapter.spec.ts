import { BadGatewayException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  ArasCarrierAdapter,
  normalizeShipmentStatus,
  YurticiCarrierAdapter,
} from './carrier-adapter.js';

const ok = (body: unknown) =>
  vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

describe('carrier adapters (SHP-03)', () => {
  it('normalizes carrier status texts', () => {
    expect(normalizeShipmentStatus('Teslim Edildi')).toBe('delivered');
    expect(normalizeShipmentStatus('Dağıtımda')).toBe('out_for_delivery');
    expect(normalizeShipmentStatus('Transfer Merkezinde')).toBe('in_transit');
    expect(normalizeShipmentStatus('İade Edildi')).toBe('returned');
    expect(normalizeShipmentStatus('Kargo Kabul Edildi')).toBe('created');
    expect(normalizeShipmentStatus('???')).toBe('unknown');
    expect(normalizeShipmentStatus(undefined)).toBe('unknown');
  });

  it('tracks a Yurtiçi shipment and normalizes events', async () => {
    const fetchFn = ok({
      status: 'Teslim Edildi',
      events: [
        { date: '2026-12-05T10:00:00Z', location: 'İstanbul', description: 'Teslim edildi' },
      ],
    });
    const adapter = new YurticiCarrierAdapter(
      'https://kargo.example.test/yurtici',
      fetchFn as unknown as typeof globalThis.fetch,
    );
    const res = await adapter.track({ username: 'u', password: 'p' }, 'YK123');
    expect(res).toMatchObject({
      carrier: 'yurtici-kargo',
      trackingNo: 'YK123',
      status: 'delivered',
    });
    expect(res.events[0]).toMatchObject({ location: 'İstanbul' });
    const [url, init] = fetchFn.mock.calls[0] as [string, { body: string }];
    expect(url).toBe('https://kargo.example.test/yurtici/tracking');
    expect(JSON.parse(init.body)).toMatchObject({ trackingNo: 'YK123' });
  });

  it('tracks an Aras shipment and requires customerCode', async () => {
    const fetchFn = ok({ status: 'Yolda', events: [] });
    const adapter = new ArasCarrierAdapter(
      'https://kargo.example.test/aras',
      fetchFn as unknown as typeof globalThis.fetch,
    );
    await expect(
      adapter.track({ username: 'u', password: 'p' }, 'AR1'),
    ).rejects.toThrow(BadGatewayException);
    const res = await adapter.track(
      { username: 'u', password: 'p', customerCode: 'C1' },
      'AR1',
    );
    expect(res.status).toBe('in_transit');
  });

  it('refuses http base URLs, bad tracking numbers and carrier errors', async () => {
    expect(() => new YurticiCarrierAdapter('http://insecure.test')).toThrow();
    const adapter = new YurticiCarrierAdapter(
      'https://kargo.example.test',
      vi.fn().mockResolvedValue({ ok: false, status: 401 }) as unknown as typeof globalThis.fetch,
    );
    await expect(
      adapter.track({ username: 'u', password: 'p' }, '../etc'),
    ).rejects.toThrow(BadGatewayException);
    await expect(
      adapter.track({ username: 'u', password: 'p' }, 'OK1'),
    ).rejects.toMatchObject({ response: { code: 'CARRIER_REJECTED_CREDENTIALS' } });
  });
});
