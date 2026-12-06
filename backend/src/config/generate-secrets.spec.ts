import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateEnv } from './env.validation.js';

const SCRIPT = join(
  import.meta.dirname,
  '../../../deploy/generate-secrets.mjs',
);
const run = (out: string) =>
  spawnSync(process.execPath, [SCRIPT, out], { encoding: 'utf8' });

describe('deploy/generate-secrets.mjs (INF-13)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tm-secrets-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes secrets that pass production validation, without printing them', () => {
    const out = join(dir, 'secrets.env');
    const res = run(out);
    expect(res.status).toBe(0);
    const env = Object.fromEntries(
      readFileSync(out, 'utf8')
        .split('\n')
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    expect(() =>
      validateEnv({
        ...env,
        NODE_ENV: 'production',
        SYNC_LIVE_CALLS: 'true',
        STORAGE_BUCKET: 'b',
      }),
    ).not.toThrow();
    expect(res.stdout).not.toContain(env.JWT_ACCESS_SECRET);
    expect(env.NODE_ENV).toBe('production');
    expect(env.CHANNEL_KEKS.startsWith(`${env.CHANNEL_KEK_ACTIVE}:`)).toBe(
      true,
    );
    if (process.platform !== 'win32') {
      expect(statSync(out).mode & 0o777).toBe(0o600);
    }
  });

  it('never overwrites an existing file and refuses paths inside the repository', () => {
    const out = join(dir, 'twice.env');
    expect(run(out).status).toBe(0);
    expect(run(out).status).toBe(2);
    expect(run(join(SCRIPT, '..', 'x.env')).status).toBe(2);
    expect(run(join(SCRIPT, '..', '..', '..foo.env')).status).toBe(2);
  });

  it('gives each run a different KEK id', () => {
    const kek = (f: string) => {
      run(join(dir, f));
      return /CHANNEL_KEK_ACTIVE=(.+)/.exec(
        readFileSync(join(dir, f), 'utf8'),
      )![1];
    };
    expect(kek('a.env')).not.toBe(kek('b.env'));
  });
});

describe('weak-secret rule copies (INF-13)', () => {
  it('backend, frontend and the generator use the same PLACEHOLDER regex', () => {
    const root = join(import.meta.dirname, '../../..');
    const regex = (file: string) =>
      /const PLACEHOLDER =\s*(\/.+\/i);/.exec(
        readFileSync(join(root, file), 'utf8'),
      )?.[1];
    const backend = regex('backend/src/config/env.validation.ts');
    expect(backend).toBeDefined();
    expect(regex('frontend/src/server/env.ts')).toBe(backend);
    expect(regex('deploy/generate-secrets.mjs')).toBe(backend);
  });
});
