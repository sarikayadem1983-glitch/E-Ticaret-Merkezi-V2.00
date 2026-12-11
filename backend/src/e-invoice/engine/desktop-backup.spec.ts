import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import {
  DESKTOP_BACKUP_FORMAT,
  DesktopBackupError,
  normalizeChannel,
  openDesktopBackup,
  parseDesktopSnapshot,
} from './desktop-backup.js';

function encryptLikeDesktop(snapshot: unknown, password: string) {
  const raw = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(DESKTOP_BACKUP_FORMAT));
  const encrypted = Buffer.concat([cipher.update(raw), cipher.final()]);
  return {
    format: DESKTOP_BACKUP_FORMAT,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function sampleSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    app: 'FaturaKes',
    version: 1,
    exportedAt: '2026-12-10T10:00:00.000Z',
    settings: {
      company: { name: 'AurumSaffron Ltd.', taxId: '1234567890' },
      invoice: { vatRate: 20, currency: 'TRY' },
      gib: { username: 'gib_user', password: 'SUPER_SECRET_GIB_PASSWORD' },
      efaturam: { email: 'a@b.com', password: 'SUPER_SECRET_EFATURAM_PASSWORD' },
      marketplaces: { trendyol: { apiKey: 'TY_KEY', apiSecret: 'TY_SECRET' } },
    },
    orders: [
      {
        id: 'ord_1',
        marketplace: 'trendyol',
        orderNumber: 'TY-10001',
        date: '2026-12-09',
        time: '14:30',
        customer: { name: 'Ayşe Yılmaz', taxId: '11111111111', phone: '5551234567' },
        lines: [{ name: 'Safran 2g', sku: 'SAF-2G', quantity: 2, unitPriceGross: 600, vatRate: 20 }],
        shippingGross: 0,
        discountGross: 0,
        totalGross: 1200,
      },
    ],
    invoices: [
      {
        id: 'inv_1',
        uuid: '11111111-2222-4333-8444-555555555555',
        orderId: 'ord_1',
        orderNumber: 'TY-10001',
        marketplace: 'trendyol',
        profile: 'EARSIVFATURA',
        date: '2026-12-09',
        time: '15:00',
        customer: { name: 'Ayşe Yılmaz', taxId: '11111111111' },
        lines: [{ name: 'Safran 2g', sku: 'SAF-2G', quantity: 2, unitPriceGross: 600, vatRate: 20 }],
        shippingGross: 0,
        discountGross: 0,
        totals: { net: 1000, vat: 200, gross: 1200, discount: 0 },
        status: 'sent',
        providerInvoiceNo: 'EARS2026000000001',
        sentAt: '2026-12-09T12:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

describe('FKC-04 desktop-backup engine', () => {
  it('decrypts a FaturaKes-backup-v1 envelope asynchronously and strips all credentials & customer PII', async () => {
    const pw = 'guclu-yedek-parolasi-2026';
    const env = encryptLikeDesktop(sampleSnapshot(), pw);
    const parsed = await openDesktopBackup(env, pw, 'company-a');

    expect(parsed.orders).toHaveLength(1);
    expect(parsed.orders[0].externalOrderNo).toBe('TY-10001');
    expect(parsed.orders[0].total).toBe('1200.00');
    expect(parsed.invoices).toHaveLength(1);
    expect(parsed.invoices[0].ettn).toBe('11111111-2222-4333-8444-555555555555');
    expect(parsed.invoices[0].status).toBe('sent');
    expect(parsed.invoices[0].providerInvoiceId).toBe('EARS2026000000001');
    expect(parsed.strippedCredentialKeys).toEqual(
      expect.arrayContaining(['efaturam', 'gib', 'marketplaces']),
    );
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('SUPER_SECRET');
    expect(serialized).not.toContain('TY_SECRET');
    expect(serialized).not.toContain('Ayşe Yılmaz');
    expect(serialized).not.toContain('5551234567');
  });

  it('rejects wrong password or tampered ciphertext', async () => {
    const env = encryptLikeDesktop(sampleSnapshot(), 'dogru-parola-123456');
    await expect(openDesktopBackup(env, 'yanlis-parola-123456')).rejects.toThrow(DesktopBackupError);
    await expect(openDesktopBackup(env, 'kisa')).rejects.toThrow(DesktopBackupError);
    const tampered = { ...env, tag: randomBytes(16).toString('base64') };
    await expect(openDesktopBackup(tampered, 'dogru-parola-123456')).rejects.toThrow(
      DesktopBackupError,
    );
  });

  it('rejects invoices with in-flight sending or unknown issue state', () => {
    const sendingSnap = sampleSnapshot({
      invoices: [
        {
          id: 'inv_sending',
          status: 'draft',
          issue: { state: 'sending' },
          lines: [{ name: 'X', quantity: 1, unitPriceGross: 100 }],
        },
      ],
    });
    expect(() => parseDesktopSnapshot(sendingSnap)).toThrow(/sonucu belirsiz/);

    const unknownSnap = sampleSnapshot({
      invoices: [
        {
          id: 'inv_unknown',
          status: 'draft',
          issue: { state: 'unknown' },
          lines: [{ name: 'X', quantity: 1, unitPriceGross: 100 }],
        },
      ],
    });
    expect(() => parseDesktopSnapshot(unknownSnap)).toThrow(/sonucu belirsiz/);
  });

  it('generates company-scoped deterministic ETTN when desktop invoice lacks a valid UUID', () => {
    const snap = sampleSnapshot({
      invoices: [
        {
          id: 'inv_legacy_42',
          uuid: 'not-a-uuid',
          orderId: 'ord_1',
          status: 'sent',
          lines: [{ name: 'Safran 2g', quantity: 1, unitPriceGross: 600, vatRate: 20 }],
        },
      ],
    });
    const a1 = parseDesktopSnapshot(snap, 'company-a');
    const a2 = parseDesktopSnapshot(snap, 'company-a');
    const b1 = parseDesktopSnapshot(snap, 'company-b');
    expect(a1.invoices[0].ettn).toBe(a2.invoices[0].ettn);
    expect(a1.invoices[0].ettn).not.toBe(b1.invoices[0].ettn);
    expect(a1.invoices[0].ettn).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('normalizes channels to match PostgreSQL orders_channel_format and clamps negative/invalid money & VAT', () => {
    expect(normalizeChannel('hepsi_burada')).toBe('hepsi-burada');
    expect(normalizeChannel('  --N11__Magaza--  ')).toBe('n11-magaza');
    expect(normalizeChannel('a')).toBe('manual');
    expect(normalizeChannel('---')).toBe('manual');

    const badNums = sampleSnapshot({
      orders: [
        {
          id: 'ord_neg',
          marketplace: 'hepsi_burada',
          orderNumber: 'HB-NEG-1',
          lines: [{ name: 'Test', quantity: 999999999, unitPriceGross: -50, vatRate: 999 }],
          shippingGross: -10,
          discountGross: -5,
          totalGross: -100,
        },
      ],
      invoices: [
        {
          id: 'inv_empty_lines',
          orderId: 'ord_neg',
          status: 'sent',
          lines: [],
          totals: { net: 100, vat: 20, gross: 999, discount: -5 },
        },
      ],
    });
    const res = parseDesktopSnapshot(badNums, 'company-a');
    expect(res.orders[0].channel).toBe('hepsi-burada');
    expect(res.orders[0].lines[0].quantity).toBe(1_000_000);
    expect(res.orders[0].lines[0].unitPriceGross).toBe('0.00');
    expect(res.orders[0].lines[0].vatRate).toBe('100.00');
    expect(res.orders[0].total).toBe('0.00');
    // Fallback totals always satisfy net + vat === gross and discount >= 0
    expect(res.invoices[0].totals).toEqual({
      net: '100.00',
      vat: '20.00',
      gross: '120.00',
      discount: '0.00',
    });
  });
});
