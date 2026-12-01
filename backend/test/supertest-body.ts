import { Test } from 'supertest';

/**
 * Status mismatches in e2e tests also print the response's error code and
 * message, so a flaky CI failure (e.g. an unexpected 409) says which rule fired.
 * Only `code`/`message` are shown: test data, never secrets.
 */
type WithAssert = {
  _assertStatus(
    status: number,
    res: { status: number; body?: unknown },
  ): Error | undefined;
};
const proto = Test.prototype as unknown as WithAssert;
const original = proto._assertStatus.bind(Test.prototype);
proto._assertStatus = function (status, res) {
  const error = original.call(this, status, res) as Error | undefined;
  if (error) {
    const b = (res.body ?? {}) as {
      code?: unknown;
      message?: unknown;
      error?: { code?: unknown; message?: unknown };
    };
    const src = b.error ?? b;
    error.message += ` [${String(src.code ?? '-')}: ${String(src.message ?? '-')}]`;
  }
  return error;
};
