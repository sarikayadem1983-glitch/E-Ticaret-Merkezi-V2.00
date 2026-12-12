import { vi } from 'vitest';
import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  findBreachCount,
  HIBP_RANGE_URL,
  PasswordBreachService,
  sha1KAnonymitySplit,
} from './password-breach.service.js';

describe('PasswordBreachService (INF-15 HIBP k-anonymity)', () => {
  it('splits SHA-1 into 5-char prefix and 35-char suffix without leaking password', () => {
    // Known SHA-1 of "password": 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
    const split = sha1KAnonymitySplit('password');
    expect(split.prefix).toBe('5BAA6');
    expect(split.suffix).toBe('1E4C9B93F3F0682250B6CF8331B7EE68FD8');
  });

  it('parses HIBP range lines and ignores padded 0-count lines', () => {
    const body = [
      '0018A45C4D1DEF81644B54AB7F969B88D65:0',
      '1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493',
      'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:12',
    ].join('\r\n');
    expect(findBreachCount(body, '1E4C9B93F3F0682250B6CF8331B7EE68FD8')).toBe(3861493);
    expect(findBreachCount(body, '0018A45C4D1DEF81644B54AB7F969B88D65')).toBe(0);
    expect(findBreachCount(body, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).toBe(0);
  });

  it('skips network calls when disabled', async () => {
    const fetchMock = vi.fn();
    const svc = new PasswordBreachService(undefined, {
      enabled: false,
      failOpen: false,
      timeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(svc.assertNotCompromised('password')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects compromised password with 422 PASSWORD_COMPROMISED and sends only 5-char prefix', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '1E4C9B93F3F0682250B6CF8331B7EE68FD8:999\r\n',
    });
    const svc = new PasswordBreachService(undefined, {
      enabled: true,
      failOpen: false,
      timeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(svc.assertNotCompromised('password')).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${HIBP_RANGE_URL}5BAA6`);
    expect((init.headers as Record<string, string>)['Add-Padding']).toBe('true');
  });

  it('allows clean password not found in range response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:42\r\n',
    });
    const svc = new PasswordBreachService(undefined, {
      enabled: true,
      failOpen: false,
      timeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(svc.assertNotCompromised('CokGuclu-Benzersiz-Sifre-2026!')).resolves.toBeUndefined();
  });

  it('respects failOpen=true vs failOpen=false on network error', async () => {
    const fetchErr = vi.fn().mockRejectedValue(new Error('network down'));
    const openSvc = new PasswordBreachService(undefined, {
      enabled: true,
      failOpen: true,
      timeoutMs: 1000,
      fetchImpl: fetchErr as unknown as typeof fetch,
    });
    await expect(openSvc.assertNotCompromised('anything')).resolves.toBeUndefined();

    const closedSvc = new PasswordBreachService(undefined, {
      enabled: true,
      failOpen: false,
      timeoutMs: 1000,
      fetchImpl: fetchErr as unknown as typeof fetch,
    });
    await expect(closedSvc.assertNotCompromised('anything')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
