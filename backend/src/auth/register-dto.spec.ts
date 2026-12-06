import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PRIVACY_NOTICE_VERSION } from '../legal/privacy-notice.js';
import { RegisterDto } from './auth.dto.js';

const base = {
  tenantName: 'Mağaza',
  tenantSlug: 'magaza',
  name: 'Sahip',
  email: 'sahip@test.local',
  password: 'Sifre-12345',
};

const errorsFor = async (body: object) =>
  (await validate(plainToInstance(RegisterDto, body))).map((e) => e.property);

describe('RegisterDto privacy notice (OPS-05)', () => {
  it('accepts the current notice version', async () => {
    expect(
      await errorsFor({
        ...base,
        privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      }),
    ).toEqual([]);
  });

  it.each([undefined, '', 'eski-surum', true])(
    'refuses %s',
    async (privacyNoticeVersion) => {
      expect(await errorsFor({ ...base, privacyNoticeVersion })).toEqual([
        'privacyNoticeVersion',
      ]);
    },
  );
});
