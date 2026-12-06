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
    if (process.platform !== 'win32') {
      expect(statSync(out).mode & 0o777).toBe(0o600);
    }
  });

  it('never overwrites an existing file and refuses paths inside the repository', () => {
    const out = join(dir, 'twice.env');
    expect(run(out).status).toBe(0);
    expect(run(out).status).toBe(2);
    expect(run(join(SCRIPT, '..', 'x.env')).status).toBe(2);
  });
});
