import { Prisma } from '../generated/prisma/client.js';
import { isWriteConflict } from './write-conflict.js';

/** Same shape as @prisma/driver-adapter-utils DriverAdapterError. */
class DriverAdapterError extends Error {
  name = 'DriverAdapterError';
  constructor(readonly cause: { kind: string }) {
    super(cause.kind);
  }
}

describe('isWriteConflict', () => {
  it('accepts P2034', () => {
    const e = new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2034',
      clientVersion: 't',
    });
    expect(isWriteConflict(e)).toBe(true);
  });

  it('accepts a driver adapter TransactionWriteConflict, also wrapped', () => {
    const e = new DriverAdapterError({ kind: 'TransactionWriteConflict' });
    expect(isWriteConflict(e)).toBe(true);
    expect(isWriteConflict(new Error('wrap', { cause: e }))).toBe(true);
  });

  it('rejects other errors', () => {
    expect(
      isWriteConflict(
        new DriverAdapterError({ kind: 'UniqueConstraintViolation' }),
      ),
    ).toBe(false);
    expect(isWriteConflict(new Error('TransactionWriteConflict'))).toBe(false);
    expect(isWriteConflict(null)).toBe(false);
  });
});
