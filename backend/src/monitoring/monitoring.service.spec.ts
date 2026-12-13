import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailDeliveryError } from '../mail/mail.errors.js';
import { MonitoringService } from './monitoring.service.js';

/** Redis is down, so every check has one alert to mail. */
function service(send: () => Promise<void>) {
  return new MonitoringService(
    {
      get: (name: string) => (name === 'ALERT_EMAIL' ? 'a@b.test' : undefined),
    } as never,
    { isDatabaseUp: async () => true } as never,
    { health: async () => 'down', counts: async () => ({}) } as never,
    { outcomesSince: async () => ({ total: 0, failed: 0 }) } as never,
    { send } as never,
  );
}

async function errorLoggedFor(failure: Error) {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  const error = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => {});
  await service(() => Promise.reject(failure)).check();
  return error.mock.calls[0]?.[0];
}

describe('MonitoringService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs why an alert mail was not delivered', async () => {
    expect(await errorLoggedFor(new MailDeliveryError('SMTP_TIMEOUT'))).toBe(
      'Alarm denetimi başarısız: MailDeliveryError (SMTP_TIMEOUT)',
    );
  });

  it('logs only the name of an error without a delivery code', async () => {
    expect(await errorLoggedFor(new TypeError('secret detail'))).toBe(
      'Alarm denetimi başarısız: TypeError',
    );
  });
});
