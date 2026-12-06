import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PRIVACY_NOTICE_VERSION } from '../legal/privacy-notice.js';
import { AcceptAsCurrentDto, AcceptInvitationDto } from './invitations.dto.js';

const token = 'a'.repeat(43);

const errorsFor = async (cls: new () => object, body: object) =>
  (await validate(plainToInstance(cls, body))).map((e) => e.property);

describe.each([
  [
    'AcceptInvitationDto',
    AcceptInvitationDto,
    { token, password: 'Sifre-12345' },
  ],
  ['AcceptAsCurrentDto', AcceptAsCurrentDto, { token }],
] as const)('%s privacy notice (OPS-05)', (_name, cls, base) => {
  it('accepts the current notice version', async () => {
    expect(
      await errorsFor(cls, {
        ...base,
        privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      }),
    ).toEqual([]);
  });

  it.each([undefined, '', 'eski-surum'])(
    'refuses %s',
    async (privacyNoticeVersion) => {
      expect(await errorsFor(cls, { ...base, privacyNoticeVersion })).toEqual([
        'privacyNoticeVersion',
      ]);
    },
  );
});
