/**
 * INT-TY-03b channel returns migration (stock_return), rehearsed on a throwaway database.
 * Never touches the development database: a `tm_migration_test_returns_*` database is
 * created (as the Postgres superuser), migrated as tm_migrator, and dropped.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from 'dotenv';
import pg from 'pg';

config({ path: '../.env', quiet: true });

const MIGRATIONS = join(
  process.cwd(),
  '..',
  'database',
  'prisma',
  'migrations',
);
const NAME = '20261129180000_channel_returns';
const DB = `tm_migration_test_returns_${process.pid}`;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Refuses anything that is not a local, throwaway tm_migration_test database. */
function urlFor(db: string): URL {
  const url = new URL(env('MIGRATION_DATABASE_URL'));
  const devDb = url.pathname.replace(/^\//, '');
  if (!db.startsWith('tm_migration_test'))
    throw new Error(`unsafe database name: ${db}`);
  if (db === devDb || db === process.env.POSTGRES_DB)
    throw new Error('refusing the development database');
  if (!['localhost', '127.0.0.1'].includes(url.hostname))
    throw new Error(`unsafe host: ${url.hostname}`);
  url.pathname = `/${db}`;
  return url;
}

const read = (name: string, file: string) =>
  readFileSync(join(MIGRATIONS, name, file), 'utf8');
const allMigrations = () =>
  readdirSync(MIGRATIONS)
    .filter((n) => /^\d{14}_/.test(n))
    .sort();

let admin: pg.Client;
let db: pg.Client;


beforeAll(async () => {
  const target = urlFor(DB);
  admin = new pg.Client({
    host: target.hostname,
    port: Number(target.port || 5432),
    user: env('POSTGRES_USER'),
    password: env('POSTGRES_PASSWORD'),
    database: 'postgres',
  });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${DB}"`);
  await admin.query(`CREATE DATABASE "${DB}" OWNER tm_migrator`);
  db = new pg.Client({ connectionString: target.toString() });
  await db.connect();
  const { rows } = await db.query<{ d: string }>(
    'select current_database() as d',
  );
  if (rows[0].d !== DB) throw new Error(`connected to ${rows[0].d}`);
  await db.query(`create table _prisma_migrations (
    id varchar(36) primary key, checksum varchar(64) not null, finished_at timestamptz,
    migration_name varchar(255) not null, logs text, rolled_back_at timestamptz,
    started_at timestamptz not null default now(), applied_steps_count integer not null default 0)`);
  const all = allMigrations();
  if (!all.includes(NAME)) throw new Error(`${NAME} missing`);
  for (const name of all.slice(0, all.indexOf(NAME) + 1))
    await db.query(read(name, 'migration.sql'));
}, 180_000);

afterAll(async () => {
  await db?.end();
  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${DB}" WITH (FORCE)`);
    await admin.end();
  }
});
/** Same throwaway database, but as the application role tm_app (DATABASE_URL credentials). */
function appUrl(): string {
  const app = new URL(env('DATABASE_URL'));
  const target = urlFor(DB);
  target.username = app.username;
  target.password = app.password;
  return target.toString();
}

type Ids = Awaited<ReturnType<typeof seed>>;

/** Tenant with a company, warehouse, variant (on_hand = stock) and an order with two lines. */
async function seed(client: pg.Client, stock: number) {
  const ids = {
    t: randomUUID(),
    c: randomUUID(),
    w: randomUUID(),
    p: randomUUID(),
    v: randomUUID(),
    o: randomUUID(),
    i1: randomUUID(),
    i2: randomUUID(),
  };
  await client.query(
    `insert into tenants (id, name, slug, updated_at) values ($1, 'T', $2, now())`,
    [ids.t, `t-${ids.t}`],
  );
  await client.query(
    `insert into companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
     values ($1, $2, 'A', $3, 'X', 'Y', 'Z', 'W', now())`,
    [ids.c, ids.t, String(Date.now() % 1e10).padStart(10, '0')],
  );
  await client.query(
    `insert into warehouses (id, tenant_id, company_id, name, updated_at) values ($1, $2, $3, 'Ana', now())`,
    [ids.w, ids.t, ids.c],
  );
  await client.query(
    `insert into products (id, tenant_id, company_id, name, updated_at) values ($1, $2, $3, 'Ürün', now())`,
    [ids.p, ids.t, ids.c],
  );
  await client.query(
    `insert into product_variants (id, tenant_id, company_id, product_id, sku, updated_at) values ($1, $2, $3, $4, $5, now())`,
    [ids.v, ids.t, ids.c, ids.p, `S-${ids.t}`],
  );
  if (stock > 0)
    await client.query(
      `insert into stock_movements (id, tenant_id, company_id, warehouse_id, variant_id, quantity, reason)
       values (gen_random_uuid(), $1, $2, $3, $4, $5, 'opening')`,
      [ids.t, ids.c, ids.w, ids.v, stock],
    );
  await client.query(
    `insert into orders (id, tenant_id, company_id, channel, currency, subtotal, total, ordered_at, updated_at)
     values ($1, $2, $3, 'manual', 'TRY', 0, 0, now(), now())`,
    [ids.o, ids.t, ids.c],
  );
  for (const i of [ids.i1, ids.i2])
    await client.query(
      `insert into order_items (id, tenant_id, company_id, order_id, variant_id, sku, name, quantity, unit_price, line_total, updated_at)
       values ($1, $2, $3, $4, $5, 'S', 'Ürün', 1, 0, 0, now())`,
      [i, ids.t, ids.c, ids.o, ids.v],
    );
  return ids;
}

async function purge(ids: Ids) {
  await db.query('BEGIN');
  await db.query("SET LOCAL app.allow_stock_purge = 'on'");
  for (const table of [
    'stock_reservations',
    'stock_movements',
    'stock_levels',
    'warehouses',
    'order_items',
    'orders',
    'product_variants',
    'products',
    'companies',
  ])
    await db.query(`delete from ${table} where tenant_id = $1`, [ids.t]);
  await db.query('delete from tenants where id = $1', [ids.t]);
  await db.query('COMMIT');
}

/** The functions require app.tenant_id (set in the same transaction/session) = p_tenant. */
const as = async (c: pg.Client, tenant: string) => {
  await c.query("select set_config('app.tenant_id', $1, false)", [tenant]);
};
const reserve = async (
  c: pg.Client,
  ids: Ids,
  item: string,
  qty: number,
  tenant = ids.t,
  wh = ids.w,
) => {
  await as(c, tenant);
  return c.query<{ id: string }>('select stock_reserve($1, $2, $3, $4) as id', [
    tenant,
    item,
    wh,
    qty,
  ]);
};
const consume = async (c: pg.Client, ids: Ids, item: string) => {
  await as(c, ids.t);
  return c.query<{ n: number }>('select stock_consume($1, $2, $3) as n', [
    ids.t,
    item,
    randomUUID(),
  ]);
};
const level = async (ids: Ids) =>
  (
    await db.query<{ on_hand: number; reserved: number }>(
      'select on_hand, reserved from stock_levels where tenant_id = $1 and warehouse_id = $2 and variant_id = $3',
      [ids.t, ids.w, ids.v],
    )
  ).rows[0];

const ret = async (c: pg.Client, ids: Ids, item: string, qty: number) => {
  await as(c, ids.t);
  return c.query<{ n: number }>('select stock_return($1, $2, $3, null) as n', [
    ids.t,
    item,
    qty,
  ]);
};
const returns = async (ids: Ids, item: string) =>
  (
    await db.query<{ q: number }>(
      `select coalesce(sum(quantity), 0)::int q from stock_movements
        where tenant_id = $1 and reason = 'return' and reference_type = 'order_item' and reference_id = $2`,
      [ids.t, item],
    )
  ).rows[0].q;

describe('channel returns migration (INT-TY-03b)', () => {
  it('passes verify.sql; stock_return executable by tm_app only', async () => {
    const checks = await db.query(read(NAME, 'verify.sql'));
    for (const r of checks as unknown as pg.QueryResult[])
      expect(Object.values(r.rows[0])[1]).toBe('t');
    const { rows } = await db.query(
      `select has_function_privilege('tm_app', 'stock_return(uuid,uuid,integer,uuid)', 'EXECUTE') a,
              has_function_privilege('public', 'stock_return(uuid,uuid,integer,uuid)', 'EXECUTE') p`,
    );
    expect(rows[0]).toEqual({ a: true, p: false });
  });

  it('restocks a shipped line once per unit, never more than shipped', async () => {
    const ids = await seed(db, 5);
    try {
      // i1 ships 1 unit: on_hand 5 -> 4.
      await reserve(db, ids, ids.i1, 1);
      await consume(db, ids, ids.i1);
      expect(await level(ids)).toEqual({ on_hand: 4, reserved: 0 });
      expect((await ret(db, ids, ids.i1, 1)).rows[0].n).toBe(1);
      // The trigger applies the movement exactly once.
      expect(await level(ids)).toEqual({ on_hand: 5, reserved: 0 });
      expect(await returns(ids, ids.i1)).toBe(1);
      await expect(ret(db, ids, ids.i1, 1)).rejects.toThrow(
        /STOCK_RETURN_EXCEEDS/,
      );
      expect(await level(ids)).toEqual({ on_hand: 5, reserved: 0 });
      // A line that never shipped writes nothing.
      expect((await ret(db, ids, ids.i2, 1)).rows[0].n).toBe(0);
      expect(await returns(ids, ids.i2)).toBe(0);
      await expect(ret(db, ids, ids.i1, 0)).rejects.toThrow(
        /STOCK_INVALID_REQUEST/,
      );
      // Another tenant id is refused before anything is read.
      await as(db, ids.t);
      await expect(
        db.query('select stock_return($1, $2, 1, null)', [
          randomUUID(),
          ids.i1,
        ]),
      ).rejects.toThrow(/STOCK_TENANT_MISMATCH/);
    } finally {
      await purge(ids);
    }
  });

  it('runs as tm_app and accepts claim_item external refs', async () => {
    const ids = await seed(db, 2);
    const app = new pg.Client({ connectionString: appUrl() });
    await app.connect();
    try {
      await reserve(db, ids, ids.i1, 1);
      await consume(db, ids, ids.i1);
      expect((await ret(app, ids, ids.i1, 1)).rows[0].n).toBe(1);
      expect(await level(ids)).toEqual({ on_hand: 2, reserved: 0 });
      const { rows } = await db.query(
        `select pg_get_constraintdef(oid) d from pg_constraint where conname = 'channel_external_refs_entity_type_known'`,
      );
      expect(rows[0].d).toContain('claim_item');
    } finally {
      await app.end();
      await purge(ids);
    }
  });

  it('down.sql restores the previous function set and constraint', async () => {
    await db.query(read(NAME, 'down.sql'));
    const { rows } = await db.query(
      `select exists (select 1 from pg_proc where proname = 'stock_return') f,
              pg_get_constraintdef(c.oid) d from pg_constraint c
        where conname = 'channel_external_refs_entity_type_known'`,
    );
    expect(rows[0].f).toBe(false);
    expect(rows[0].d).not.toContain('claim_item');
    await db.query(read(NAME, 'migration.sql'));
  });
});
