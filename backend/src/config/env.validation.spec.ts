import {
  EnvValidationCheck,
  EnvValidationError,
  validateEnv,
  weakSecretReason,
} from './env.validation.js';

const STRONG = 'q8Zr3mVt0pLx7KwN2sYb5HcJ9dFg4eUa';
const DB = `postgresql://tm_app:${encodeURIComponent('Hn4#tR9zLq2Wv8Kp')}@db:5432/tm`;
const REDIS = 'redis://:Xk7Pq2Lm9Rt4Vb8N@redis:6379';

const dev = { JWT_ACCESS_SECRET: STRONG, DATABASE_URL: DB };
const prod = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: STRONG,
  DATABASE_URL: DB,
  REDIS_URL: REDIS,
  SYNC_LIVE_CALLS: 'true',
  TOTP_ENCRYPTION_KEY: 'Zt6Qw1Er8Yu3Io5Pa2Sd7Fg4Hj9Kl0Mn',
};

const problems = (env: Record<string, string | undefined>) => {
  try {
    validateEnv(env);
    return [];
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return (error as EnvValidationError).problems;
  }
};

describe('validateEnv', () => {
  it('accepts a minimal development and a complete production environment', () => {
    expect(problems(dev)).toEqual([]);
    expect(problems(prod)).toEqual([]);
  });

  it('requires DATABASE_URL and a 32-character JWT secret everywhere', () => {
    expect(problems({ JWT_ACCESS_SECRET: 'short' })).toEqual([
      'JWT_ACCESS_SECRET en az 32 karakter olmalı',
      'DATABASE_URL gerekli',
    ]);
  });

  it('refuses malformed URLs and flags', () => {
    expect(
      problems({
        ...dev,
        DATABASE_URL: 'mysql://x@y/z',
        REDIS_URL: 'http://r',
        QUEUE_WORKERS: 'yes',
        NODE_ENV: 'staging',
      }),
    ).toHaveLength(4);
  });

  it.each([
    ['JWT_ACCESS_SECRET', 'change-me-change-me-change-me-12345'],
    ['JWT_ACCESS_SECRET', 'a'.repeat(40)],
    ['DATABASE_URL', 'postgresql://tm_app:short@db/tm'],
    ['DATABASE_URL', `postgresql://postgres:Hn4tR9zLq2Wv8Kpz@db/tm`],
    ['REDIS_URL', 'redis://redis:6379'],
    ['SYNC_LIVE_CALLS', undefined],
    ['TOTP_ENCRYPTION_KEY', undefined],
    ['TOTP_ENCRYPTION_KEY', 'short'],
  ])('production refuses a weak or missing %s', (name, value) => {
    expect(problems({ ...prod, [name]: value }).length).toBeGreaterThan(0);
  });

  it('production refuses SESSION_SECRET equal to the JWT secret', () => {
    expect(problems({ ...prod, SESSION_SECRET: STRONG })).toEqual([
      'SESSION_SECRET ve JWT_ACCESS_SECRET aynı olamaz',
    ]);
  });

  it('production checks storage and SMTP secrets only when those are configured', () => {
    expect(problems({ ...prod, STORAGE_BUCKET: 'b' })).toHaveLength(1);
    expect(
      problems({ ...prod, STORAGE_BUCKET: 'b', STORAGE_SECRET_KEY: STRONG }),
    ).toEqual([]);
    expect(problems({ ...prod, SMTP_USER: 'u' })).toHaveLength(1);
    expect(
      problems({ ...prod, MAIL_TRANSPORT: 'log', SMTP_USER: 'u' }),
    ).toEqual([]);
  });

  it('never echoes secret values in the error', () => {
    const secret = 'my-leaky-placeholder-secret-value-123';
    try {
      validateEnv({ ...prod, JWT_ACCESS_SECRET: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});

describe('weakSecretReason', () => {
  it('accepts a random secret and names the reason for weak ones', () => {
    expect(weakSecretReason(STRONG)).toBeUndefined();
    expect(weakSecretReason('<JWT_ACCESS_SECRET>'.padEnd(40, 'z'))).toBe(
      'örnek/yer tutucu değer içeriyor',
    );
  });
});

describe('EnvValidationCheck', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('validates the live process.env on every start', () => {
    vi.stubEnv('JWT_ACCESS_SECRET', 'short');
    expect(() => new EnvValidationCheck().onModuleInit()).toThrow(
      EnvValidationError,
    );
    vi.stubEnv('JWT_ACCESS_SECRET', STRONG);
    vi.stubEnv('DATABASE_URL', DB);
    expect(() => new EnvValidationCheck().onModuleInit()).not.toThrow();
  });
});
