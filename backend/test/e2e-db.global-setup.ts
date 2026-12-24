import { execFileSync } from 'node:child_process';
import { config } from 'dotenv';
import pg from 'pg';

/**
 * R-35: e2e tests never touch the dev database. Locally both URLs are pointed at
 * an isolated database (E2E_DB, default `tm_e2e`; create it once with
 * `bash database/scripts/prepare-e2e-db.sh`); CI keeps its throwaway `tm_ci`.
 * Any other database name stops the run before a single test connects.
 * Pending migrations are applied to the e2e database only.
 */
const ALLOWED = /^tm_(e2e|ci)(_[a-z0-9_]+)?$/;

export function e2eDatabaseUrl(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

export default async function setup(): Promise<void> {
  config({ path: '../.env', quiet: true });
  // A dev .env may allow live marketplace calls; tests must opt in themselves (stubbed adapters).
  process.env.SYNC_LIVE_CALLS = 'false';
  const app = process.env.DATABASE_URL;
  const migrator = process.env.MIGRATION_DATABASE_URL;
  if (!app || !migrator) throw new Error('e2e: DATABASE_URL / MIGRATION_DATABASE_URL yok');

  if (process.env.CI !== 'true') {
    const name = process.env.E2E_DB ?? 'tm_e2e';
    process.env.DATABASE_URL = e2eDatabaseUrl(app, name);
    process.env.MIGRATION_DATABASE_URL = e2eDatabaseUrl(migrator, name);
  }
  for (const key of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
    const name = databaseName(process.env[key]!);
    if (!ALLOWED.test(name)) {
      throw new Error(`e2e durdu: ${key} veritabanı "${name}" izole değil (tm_e2e* veya tm_ci* olmalı)`);
    }
  }

  const probe = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  try {
    await probe.connect();
  } catch (err) {
    throw new Error(
      `e2e: ${databaseName(process.env.MIGRATION_DATABASE_URL!)} açılamadı; bir kez çalıştırın: ` +
        `bash database/scripts/prepare-e2e-db.sh (${(err as Error).message})`,
    );
  } finally {
    await probe.end().catch(() => undefined);
  }
  if (process.env.CI !== 'true') {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    });
  }
}
