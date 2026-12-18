import { randomBytes } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  CredentialCipher,
  parseCipherConfig,
} from '../channels/credential-cipher.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  type CustomerPii,
  flattenPii,
  maskCustomerEmail,
  maskName,
  maskPhone,
  unflattenPii,
} from './customer-pii.js';
import { CustomersService } from './customers.service.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const PII: CustomerPii = {
  firstName: 'Ayşe Nur',
  lastName: 'Yılmaz',
  email: 'ayse.nur@gmail.com',
  phone: '+90 532 123 45 67',
  shipping: {
    fullName: 'Ayşe Nur Yılmaz',
    address: 'Atatürk Cad. No:1 D:2',
    city: 'İstanbul',
    district: 'Kadıköy',
    postalCode: '34710',
    phone: '+90 532 123 45 67',
  },
  invoice: null,
};

const cipher = () =>
  new CredentialCipher(
    parseCipherConfig({
      CHANNEL_KEKS: `k1:${randomBytes(32).toString('base64')}`,
      CHANNEL_KEK_ACTIVE: 'k1',
    })!,
  );

describe('customer personal data helpers', () => {
  it('round-trips through the flat encrypted record', () => {
    expect(unflattenPii(flattenPii(PII))).toEqual(PII);
    const inv = {
      ...PII,
      shipping: null,
      invoice: {
        ...PII.shipping!,
        company: 'A Ltd',
        taxNumber: '1234567890',
        taxOffice: 'Kadıköy',
      },
    };
    expect(unflattenPii(flattenPii(inv))).toEqual(inv);
  });

  it('masks names, e-mail and phone', () => {
    expect(maskName('Ayşe Nur Yılmaz')).toBe('A*** N*** Y***');
    expect(maskName('  ')).toBeNull();
    expect(maskCustomerEmail('ayse.nur@gmail.com')).toBe('a***@g***.com');
    expect(maskCustomerEmail('a@mail.example.com.tr')).toBe('a***@m***.tr');
    expect(maskCustomerEmail('not-an-email')).toBe('***');
    expect(maskPhone('+90 532 123 45 67')).toBe('*** ** 67');
    expect(maskPhone('12')).toBe('***');
  });
});

/** In-memory customers table, enough for the service paths under test. */
function setup(
  opts: { pii?: boolean; key?: boolean; cipher?: CredentialCipher } = {},
) {
  const rows = new Map<string, Record<string, unknown>>();
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const access = {
    assertCompanyPermission: vi.fn((_u: unknown, _c: string, p: string) =>
      p === 'customers:pii' && !opts.pii
        ? Promise.reject(new ForbiddenException())
        : Promise.resolve(),
    ),
    companyScope: vi.fn(() => Promise.resolve(null)),
  };
  const table = {
    findFirst: vi.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(
        [...rows.values()].find((r) =>
          Object.entries(where).every(([k, v]) => r[k] === v),
        ) ?? null,
      ),
    ),
    findFirstOrThrow: vi.fn(({ where }: { where: { id: string } }) =>
      Promise.resolve(rows.get(where.id)),
    ),
    findMany: vi.fn(() => Promise.resolve([...rows.values()])),
    count: vi.fn(() => Promise.resolve(rows.size)),
    createMany: vi.fn(({ data }: { data: Record<string, unknown>[] }) => {
      const d = data[0];
      const dup = [...rows.values()].some(
        (r) =>
          r.channelAccountId === d.channelAccountId &&
          r.externalCustomerId === d.externalCustomerId,
      );
      if (dup) return Promise.resolve({ count: 0 });
      rows.set(d.id as string, {
        anonymizedAt: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
        ...d,
      });
      return Promise.resolve({ count: 1 });
    }),
    create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
      rows.set(data.id as string, {
        anonymizedAt: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
        ...data,
      });
      return Promise.resolve(data);
    }),
    update: vi.fn(
      ({ where, data }: { where: { id: string }; data: object }) => {
        Object.assign(rows.get(where.id)!, data);
        return Promise.resolve(rows.get(where.id));
      },
    ),
    updateMany: vi.fn(
      ({
        where,
        data,
      }: {
        where: { id: string } & Record<string, unknown>;
        data: object;
      }) => {
        const r = rows.get(where.id);
        const match =
          r &&
          Object.entries(where).every(([k, v]) =>
            k === 'id' ? true : r[k] === v,
          );
        if (!match) return Promise.resolve({ count: 0 });
        Object.assign(r, data);
        return Promise.resolve({ count: 1 });
      },
    ),
  };
  const tx = { customer: table };
  const prisma = {
    customer: table,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const svc = new CustomersService(
    prisma as never,
    access as never,
    audit as never,
    opts.key === false ? null : (opts.cipher ?? cipher()),
  );
  const run = <T>(fn: () => Promise<T>) => TenantContext.run(TENANT, fn);
  const user = { sub: 'u1' } as never;
  const input = {
    companyId: 'c1',
    channel: 'trendyol',
    channelAccountId: 'acc',
    externalCustomerId: '777',
    city: 'İstanbul',
    district: 'Kadıköy',
    pii: PII,
  };
  return { svc, rows, audit, run, user, tx, input, table, prisma };
}

describe('CustomersService (CRM-01)', () => {
  it('stores personal data only encrypted', async () => {
    const t = setup();
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    const row = t.rows.get(id)!;
    const stored = JSON.stringify(
      Object.fromEntries(
        Object.entries(row).map(([k, v]) => [
          k,
          v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v,
        ]),
      ),
    );
    for (const secret of [
      'Ayşe',
      'Yılmaz',
      'gmail',
      // Full value: a 3-digit fragment like '532' can occur by chance in ids, timestamps or ciphertext.
      '+90 532 123 45 67',
      'Atatürk',
      '34710',
    ]) {
      expect(stored).not.toContain(secret);
    }
    expect(row.city).toBe('İstanbul');
    expect(row.piiKekId).toBe('k1');
  });

  it('lists and reads masked without an audit entry', async () => {
    const t = setup();
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    const list = await t.run(() =>
      t.svc.list(t.user, { page: 1, per_page: 20 } as never),
    );
    expect(list.data[0]).toMatchObject({
      id,
      name: 'A*** N*** Y***',
      email: 'a***@g***.com',
      phone: '*** ** 67',
      city: 'İstanbul',
      piiAvailable: true,
    });
    expect(JSON.stringify(list)).not.toMatch(/Ayşe|gmail|Atatürk/);
    const one = await t.run(() => t.svc.get(t.user, id, false));
    expect(one.data).not.toHaveProperty('pii');
    expect(t.audit.record).not.toHaveBeenCalled();
  });

  it('reveals only with customers:pii and audits field names, never values', async () => {
    const denied = setup({ pii: false });
    const id1 = await denied.run(() =>
      denied.svc.upsertFromChannel(denied.tx as never, denied.input),
    );
    await expect(
      denied.run(() => denied.svc.get(denied.user, id1, true)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.audit.record).not.toHaveBeenCalled();

    const t = setup({ pii: true });
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    const res = await t.run(() => t.svc.get(t.user, id, true));
    expect((res.data as { pii: CustomerPii }).pii).toEqual(PII);
    expect(t.audit.record).toHaveBeenCalledTimes(1);
    const event = JSON.stringify(t.audit.record.mock.calls[0]);
    expect(event).toContain('PII_READ');
    expect(event).toContain('s.address');
    expect(event).not.toMatch(/Ayşe|gmail|Atatürk|532/);
  });

  it('shippingForLabel needs customers:pii, audits field names only (SHP-04)', async () => {
    const denied = setup({ pii: false });
    const id1 = await denied.run(() =>
      denied.svc.upsertFromChannel(denied.tx as never, denied.input),
    );
    await expect(
      denied.run(() => denied.svc.shippingForLabel(denied.user, id1)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.audit.record).not.toHaveBeenCalled();

    const t = setup({ pii: true });
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    const label = await t.run(() => t.svc.shippingForLabel(t.user, id));
    expect(label).toEqual({
      name: 'Ayşe Nur Yılmaz',
      phone: '+90 532 123 45 67',
      address: 'Atatürk Cad. No:1 D:2',
      district: 'Kadıköy',
      city: 'İstanbul',
    });
    expect(t.audit.record).toHaveBeenCalledTimes(1);
    const event = JSON.stringify(t.audit.record.mock.calls[0]);
    expect(event).toContain('PII_READ');
    expect(event).toContain('shipping_label');
    expect(event).not.toMatch(/Ayşe|gmail|Atatürk|532|Kadıköy/);
  });

  it('shippingForLabel is null without a stored address or after erasure (SHP-04)', async () => {
    const t = setup({ pii: true });
    const noAddr = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, {
        ...t.input,
        externalCustomerId: '888',
        pii: { ...PII, shipping: null },
      }),
    );
    expect(
      await t.run(() => t.svc.shippingForLabel(t.user, noAddr)),
    ).toBeNull();
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    await t.run(() => t.svc.anonymize(t.user, id));
    t.audit.record.mockClear();
    expect(await t.run(() => t.svc.shippingForLabel(t.user, id))).toBeNull();
    expect(t.audit.record).not.toHaveBeenCalled();
  });

  it('a ciphertext copied to another customer does not decrypt', async () => {
    const t = setup({ pii: true });
    const a = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    const b = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, {
        ...t.input,
        externalCustomerId: '888',
      }),
    );
    const ra = t.rows.get(a)!;
    Object.assign(t.rows.get(b)!, {
      piiCiphertext: ra.piiCiphertext,
      piiIv: ra.piiIv,
      piiTag: ra.piiTag,
      piiWrappedDek: ra.piiWrappedDek,
      piiDekIv: ra.piiDekIv,
      piiDekTag: ra.piiDekTag,
    });
    const res = await t.run(() => t.svc.get(t.user, b, true));
    expect(res.data).toMatchObject({ piiAvailable: false, pii: null });
  });

  it('anonymizes once (audited) and is never refilled by a later pull', async () => {
    const t = setup({ pii: true });
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    const res = await t.run(() => t.svc.anonymize(t.user, id));
    expect(res.data).toMatchObject({
      anonymized: true,
      name: null,
      city: null,
    });
    expect(t.rows.get(id)!.piiCiphertext).toBeNull();
    await t.run(() => t.svc.anonymize(t.user, id));
    expect(
      t.audit.record.mock.calls.filter((c) =>
        JSON.stringify(c).includes('PII_ERASED'),
      ),
    ).toHaveLength(1);
    expect(
      await t.run(() => t.svc.upsertFromChannel(t.tx as never, t.input)),
    ).toBe(id);
    expect(t.rows.get(id)!.piiCiphertext).toBeNull();
    expect(t.rows.get(id)!.city).toBeNull();
  });

  it('without a key it keeps the customer but stores no personal data', async () => {
    const t = setup({ key: false });
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    expect(t.rows.get(id)!.piiCiphertext).toBeNull();
    expect(t.rows.get(id)!.city).toBe('İstanbul');
  });

  it('a concurrent import of the same customer refreshes instead of failing', async () => {
    const t = setup();
    const first = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    // The lookup misses (as in a concurrent job), the insert is skipped as a duplicate.
    t.table.findFirst.mockResolvedValueOnce(null);
    const second = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    expect(second).toBe(first);
    expect(t.rows.size).toBe(1);
  });

  it('an erasure that committed during an import is not overwritten', async () => {
    const t = setup({ pii: true });
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    // The import read the row before the erasure committed.
    t.table.findFirst.mockResolvedValueOnce({
      id,
      anonymizedAt: null,
    } as never);
    await t.run(() => t.svc.anonymize(t.user, id));
    await t.run(() => t.svc.upsertFromChannel(t.tx as never, t.input));
    expect(t.rows.get(id)!.piiCiphertext).toBeNull();
  });

  it('rewraps customer keys that are not under the active KEK', async () => {
    const t = setup({ pii: true });
    const id = await t.run(() =>
      t.svc.upsertFromChannel(t.tx as never, t.input),
    );
    t.rows.get(id)!.piiKekId = 'old';
    t.table.findMany
      .mockResolvedValueOnce([t.rows.get(id)] as never)
      .mockResolvedValueOnce([] as never);
    const r = await t.run(() => t.svc.rewrapAll());
    // Wrapped under 'k1' with the 'old' label: the unwrap fails and is counted, not thrown.
    expect(r).toEqual({ rewrapped: 0, failed: 1 });
  });

  it('rotation re-wraps under the new KEK and the data still decrypts', async () => {
    const oldKey = randomBytes(32).toString('base64');
    const newKey = randomBytes(32).toString('base64');
    const before = new CredentialCipher(
      parseCipherConfig({
        CHANNEL_KEKS: `k0:${oldKey}`,
        CHANNEL_KEK_ACTIVE: 'k0',
      })!,
    );
    const after = new CredentialCipher(
      parseCipherConfig({
        CHANNEL_KEKS: `k0:${oldKey},k2:${newKey}`,
        CHANNEL_KEK_ACTIVE: 'k2',
      })!,
    );
    const a = setup({ pii: true, cipher: before });
    const id = await a.run(() =>
      a.svc.upsertFromChannel(a.tx as never, a.input),
    );
    const b = setup({ pii: true, cipher: after });
    b.rows.set(id, a.rows.get(id)!);
    b.table.findMany
      .mockResolvedValueOnce([b.rows.get(id)] as never)
      .mockResolvedValueOnce([] as never);
    expect(await b.run(() => b.svc.rewrapAll())).toEqual({
      rewrapped: 1,
      failed: 0,
    });
    expect(b.rows.get(id)!.piiKekId).toBe('k2');
    // Only the new key remains: the record still opens.
    const c = setup({
      pii: true,
      cipher: new CredentialCipher(
        parseCipherConfig({
          CHANNEL_KEKS: `k2:${newKey}`,
          CHANNEL_KEK_ACTIVE: 'k2',
        })!,
      ),
    });
    c.rows.set(id, b.rows.get(id)!);
    const res = await c.run(() => c.svc.get(c.user, id, true));
    expect((res.data as { pii: CustomerPii }).pii).toEqual(PII);
  });
});
