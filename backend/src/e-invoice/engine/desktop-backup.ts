import { createDecipheriv, createHash, scrypt as scryptCb } from 'node:crypto';
import {
  computeInvoiceLines,
  normalizeVatRate,
  round2,
  type InvoiceLine,
  type InvoiceTotals,
} from './invoice-calc.js';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * FKC-04: Pure parser and async decryptor for desktop FaturaKes backup envelopes
 * (`FaturaKes-backup-v1`, AES-256-GCM + scrypt, AAD = format).
 *
 * Security invariants:
 * - Credentials (`gib`, `efaturam`, `marketplaces`, passwords, API keys, tokens) are NEVER imported.
 * - Customer PII from desktop backups is NOT copied into orders or e_invoices.
 * - Invoices in `sending` or `unknown` state are rejected to prevent double-issuance ambiguity.
 * - Async scrypt with explicit `{ N: 16384, r: 8, p: 1 }` avoids blocking the Node.js event loop.
 * - Company-scoped deterministic UUID fallback ensures idempotency without cross-company ETTN collisions.
 */

export const DESKTOP_BACKUP_FORMAT = 'FaturaKes-backup-v1';
export const DESKTOP_BACKUP_MAX_BYTES = 16 * 1024 * 1024;
export const DESKTOP_MAX_ORDERS = 5_000;
export const DESKTOP_MAX_INVOICES = 5_000;
export const DESKTOP_MAX_LINES_PER_RECORD = 200;
const DESKTOP_MAX_QTY = 1_000_000;
const DECIMAL_12_2_MAX = new Prisma.Decimal('9999999999.99');
const ZERO = new Prisma.Decimal(0);
const MAX_ENVELOPE_FIELD_B64_LEN = 64;
const CREDENTIAL_SCAN_MAX_DEPTH = 16;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Exact match for PostgreSQL CHECK `orders_channel_format`. */
const CHANNEL_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CREDENTIAL_KEY_RE =
  /^(gib|efaturam|marketplaces|credentials|secrets|password|apiKey|apiSecret|token|accessToken|refreshToken)$/i;

export type DesktopBackupErrorCode =
  | 'INVALID_BACKUP_FORMAT'
  | 'INVALID_BACKUP_PASSWORD'
  | 'BACKUP_TOO_LARGE'
  | 'DESKTOP_INVOICE_IN_FLIGHT'
  | 'BACKUP_LIMIT_EXCEEDED';

export class DesktopBackupError extends Error {
  constructor(
    readonly code: DesktopBackupErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DesktopBackupError';
  }
}

export interface DesktopBackupEnvelope {
  format: string;
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

export interface DesktopOrderLine {
  name: string;
  sku: string;
  quantity: number;
  unitPriceGross: string;
  vatRate: string;
  lineTotal: string;
}

export interface DesktopOrder {
  desktopId: string;
  channel: string;
  externalOrderNo: string;
  orderedAt: Date;
  currency: string;
  subtotal: string;
  discountTotal: string;
  shippingTotal: string;
  total: string;
  lines: DesktopOrderLine[];
}

export interface DesktopInvoice {
  desktopId: string;
  desktopOrderId: string | null;
  channel: string;
  externalOrderNo: string;
  ettn: string;
  profile: 'EARSIVFATURA' | 'TICARIFATURA';
  kind: 'efatura' | 'earsiv';
  status: 'sent' | 'cancelled' | 'draft';
  providerInvoiceId: string | null;
  currency: string;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  note: string | null;
  sentAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
}

export interface DesktopSnapshot {
  app: 'FaturaKes';
  version: 1;
  exportedAt: string;
  companyHint: {
    name: string;
    taxNumber: string;
  };
  defaultVatRate: number;
  orders: DesktopOrder[];
  invoices: DesktopInvoice[];
  /** Key names stripped because credentials are never migrated from desktop. */
  strippedCredentialKeys: string[];
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, 32, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function cleanStr(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, max);
}

function clampMoney(v: unknown): Prisma.Decimal {
  const d = round2(v);
  if (d.isNegative()) return ZERO;
  if (d.gt(DECIMAL_12_2_MAX)) return DECIMAL_12_2_MAX;
  return d;
}

export function normalizeChannel(raw: unknown): string {
  const s = cleanStr(raw, 50)
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  if (s.length >= 2 && CHANNEL_RE.test(s)) return s;
  return 'manual';
}

function normalizeCurrency(raw: unknown): string {
  const s = cleanStr(raw, 3).toUpperCase();
  return /^[A-Z]{3}$/.test(s) ? s : 'TRY';
}

function deterministicUuid(companyScope: string, seed: string): string {
  const h = createHash('sha256').update(`fkc04-desktop:${companyScope}:${seed}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function parseIsoDate(
  raw: unknown,
  fallbackDate: unknown,
  fallbackTime: unknown,
  exportedAtFallback: Date,
): Date {
  if (typeof raw === 'string' && raw.trim()) {
    const d = new Date(raw.trim());
    if (!Number.isNaN(d.getTime())) return d;
  }
  const datePart = cleanStr(fallbackDate, 20);
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const timePart = cleanStr(fallbackTime, 10);
    const hhmm = /^\d{2}:\d{2}(:\d{2})?$/.test(timePart)
      ? timePart.length === 5
        ? `${timePart}:00`
        : timePart
      : '12:00:00';
    const d = new Date(`${datePart}T${hhmm}+03:00`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return exportedAtFallback;
}

function collectCredentialKeys(
  obj: unknown,
  prefix = '',
  depth = 0,
  out = new Set<string>(),
): string[] {
  if (depth >= CREDENTIAL_SCAN_MAX_DEPTH) return [...out].sort();
  const rec = asRecord(obj);
  if (!rec) return [...out].sort();
  for (const [key, val] of Object.entries(rec)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (CREDENTIAL_KEY_RE.test(key)) {
      out.add(full);
    } else if (asRecord(val)) {
      collectCredentialKeys(val, full, depth + 1, out);
    }
  }
  return [...out].sort();
}

/**
 * Asynchronously decrypts a desktop `FaturaKes-backup-v1` envelope using the exact
 * algorithm from desktop FaturaKes `lib/backup.js` (scrypt N=16384/r=8/p=1 + AES-256-GCM + AAD).
 */
export async function openDesktopBackup(
  envelope: unknown,
  password: string,
  companyScope = 'default',
): Promise<DesktopSnapshot> {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw new DesktopBackupError('INVALID_BACKUP_PASSWORD', 'Yedek parolası 12-256 karakter olmalı.');
  }
  const env = asRecord(envelope);
  if (!env || env.format !== DESKTOP_BACKUP_FORMAT || typeof env.data !== 'string') {
    throw new DesktopBackupError('INVALID_BACKUP_FORMAT', 'Geçersiz FaturaKes yedek zarfı.');
  }
  const maxEncodedLen = Math.ceil((DESKTOP_BACKUP_MAX_BYTES * 4) / 3) + 4;
  if (env.data.length > maxEncodedLen) {
    throw new DesktopBackupError('BACKUP_TOO_LARGE', 'Yedek dosyası 16 MB sınırını aşıyor.');
  }
  if (
    typeof env.salt !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.tag !== 'string' ||
    env.salt.length > MAX_ENVELOPE_FIELD_B64_LEN ||
    env.iv.length > MAX_ENVELOPE_FIELD_B64_LEN ||
    env.tag.length > MAX_ENVELOPE_FIELD_B64_LEN
  ) {
    throw new DesktopBackupError('INVALID_BACKUP_FORMAT', 'Yedek şifreleme alanları geçersiz.');
  }

  let plain: Buffer;
  try {
    const salt = Buffer.from(env.salt, 'base64');
    const iv = Buffer.from(env.iv, 'base64');
    const tag = Buffer.from(env.tag, 'base64');
    if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
      throw new Error('invalid_iv_salt_tag');
    }
    const key = await scryptAsync(password, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(DESKTOP_BACKUP_FORMAT));
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(Buffer.from(env.data, 'base64')), decipher.final()]);
  } catch {
    throw new DesktopBackupError(
      'INVALID_BACKUP_PASSWORD',
      'Yedek açılamadı. Parolayı veya dosya bütünlüğünü kontrol edin.',
    );
  }

  if (plain.length > DESKTOP_BACKUP_MAX_BYTES) {
    throw new DesktopBackupError('BACKUP_TOO_LARGE', 'Çözülmüş yedek boyutu 16 MB sınırını aşıyor.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(plain.toString('utf8'));
  } catch {
    throw new DesktopBackupError('INVALID_BACKUP_FORMAT', 'Yedek içeriği geçerli JSON değil.');
  }
  return parseDesktopSnapshot(parsed, companyScope);
}

/**
 * Validates and sanitizes an unencrypted FaturaKes v1 snapshot object.
 * Strips all credential keys and customer PII before returning.
 */
export function parseDesktopSnapshot(raw: unknown, companyScope = 'default'): DesktopSnapshot {
  const snap = asRecord(raw);
  if (
    !snap ||
    snap.app !== 'FaturaKes' ||
    snap.version !== 1 ||
    !Array.isArray(snap.orders) ||
    !Array.isArray(snap.invoices)
  ) {
    throw new DesktopBackupError('INVALID_BACKUP_FORMAT', 'Geçersiz FaturaKes yedek biçimi.');
  }

  if (snap.orders.length > DESKTOP_MAX_ORDERS || snap.invoices.length > DESKTOP_MAX_INVOICES) {
    throw new DesktopBackupError(
      'BACKUP_LIMIT_EXCEEDED',
      `Yedek en fazla ${DESKTOP_MAX_ORDERS} sipariş ve ${DESKTOP_MAX_INVOICES} fatura içerebilir.`,
    );
  }

  const exportedAtStr = cleanStr(snap.exportedAt, 50);
  const exportedAtDate = (() => {
    if (exportedAtStr) {
      const d = new Date(exportedAtStr);
      if (!Number.isNaN(d.getTime())) return d;
    }
    return new Date();
  })();

  const settings = asRecord(snap.settings);
  const strippedCredentialKeys = collectCredentialKeys(settings);
  const company = asRecord(settings?.company);
  const invoiceCfg = asRecord(settings?.invoice);
  const defaultVatRate = Number(normalizeVatRate(invoiceCfg?.vatRate, 20));
  const defaultCurrency = normalizeCurrency(invoiceCfg?.currency);

  const seenOrderIds = new Set<string>();
  const orders: DesktopOrder[] = [];
  const ordersByDesktopId = new Map<string, DesktopOrder>();

  for (const row of snap.orders) {
    const o = asRecord(row);
    const desktopId = cleanStr(o?.id, 100);
    if (!o || !desktopId || seenOrderIds.has(desktopId)) {
      throw new DesktopBackupError(
        'INVALID_BACKUP_FORMAT',
        'Yedekte eksik veya tekrar eden sipariş kimliği var.',
      );
    }
    seenOrderIds.add(desktopId);

    const channel = normalizeChannel(o.marketplace);
    const externalOrderNo = cleanStr(o.orderNumber, 100) || `FK-${desktopId}`.slice(0, 100);
    const rawLines = Array.isArray(o.lines) ? o.lines : [];
    if (rawLines.length > DESKTOP_MAX_LINES_PER_RECORD) {
      throw new DesktopBackupError(
        'BACKUP_LIMIT_EXCEEDED',
        `Sipariş (${desktopId}) en fazla ${DESKTOP_MAX_LINES_PER_RECORD} satır içerebilir.`,
      );
    }

    const lines: DesktopOrderLine[] = [];
    let subtotalDec = ZERO;
    for (const rl of rawLines) {
      const l = asRecord(rl);
      if (!l) continue;
      const rawQty = Number(l.quantity);
      const qty =
        Number.isFinite(rawQty) && rawQty >= 1
          ? Math.min(DESKTOP_MAX_QTY, Math.trunc(rawQty))
          : 1;
      const unitGross = clampMoney(l.unitPriceGross);
      const vat = normalizeVatRate(l.vatRate, defaultVatRate);
      const lineTotal = clampMoney(unitGross.mul(qty));
      subtotalDec = clampMoney(subtotalDec.plus(lineTotal));
      lines.push({
        name: cleanStr(l.name, 300) || 'Ürün',
        sku: cleanStr(l.sku, 100) || 'FK-ITEM',
        quantity: qty,
        unitPriceGross: unitGross.toFixed(2),
        vatRate: vat.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
      });
    }

    const shippingGross = clampMoney(o.shippingGross);
    const discountGross = clampMoney(o.discountGross);
    const computedTotal =
      Number.isFinite(Number(o.totalGross)) && Number(o.totalGross) >= 0
        ? clampMoney(o.totalGross)
        : clampMoney(subtotalDec.minus(discountGross).plus(shippingGross));

    const parsedOrder: DesktopOrder = {
      desktopId,
      channel,
      externalOrderNo,
      orderedAt: parseIsoDate(o.createdAt, o.date, o.time, exportedAtDate),
      currency: defaultCurrency,
      subtotal: subtotalDec.toFixed(2),
      discountTotal: discountGross.toFixed(2),
      shippingTotal: shippingGross.toFixed(2),
      total: computedTotal.toFixed(2),
      lines,
    };
    orders.push(parsedOrder);
    ordersByDesktopId.set(desktopId, parsedOrder);
  }

  const seenInvoiceIds = new Set<string>();
  const invoices: DesktopInvoice[] = [];

  for (const row of snap.invoices) {
    const inv = asRecord(row);
    const desktopId = cleanStr(inv?.id, 100);
    if (!inv || !desktopId || seenInvoiceIds.has(desktopId)) {
      throw new DesktopBackupError(
        'INVALID_BACKUP_FORMAT',
        'Yedekte eksik veya tekrar eden fatura kimliği var.',
      );
    }
    seenInvoiceIds.add(desktopId);

    const issueRec = asRecord(inv.issue);
    const issueState = cleanStr(issueRec?.state, 30).toLowerCase();
    if (issueState === 'sending' || issueState === 'unknown') {
      throw new DesktopBackupError(
        'DESKTOP_INVOICE_IN_FLIGHT',
        `Gönderimi süren veya sonucu belirsiz fatura (${desktopId}) taşınamaz; önce masaüstünde sonuçlandırın.`,
      );
    }

    const rawStatus = cleanStr(inv.status, 30).toLowerCase();
    let status: 'sent' | 'cancelled' | 'draft';
    if (rawStatus === 'cancelled' || rawStatus === 'canceled') status = 'cancelled';
    else if (rawStatus === 'sent' || rawStatus === 'issued' || issueState === 'sent') status = 'sent';
    else status = 'draft';

    const rawUuid = cleanStr(inv.uuid, 64);
    const ettn = UUID_RE.test(rawUuid)
      ? rawUuid.toLowerCase()
      : deterministicUuid(companyScope, desktopId);

    const rawProfile = cleanStr(inv.profile, 30).toUpperCase();
    const profile: 'EARSIVFATURA' | 'TICARIFATURA' =
      rawProfile === 'TICARIFATURA' ? 'TICARIFATURA' : 'EARSIVFATURA';

    const customerRec = asRecord(inv.customer);
    const buyerTaxDigits = cleanStr(customerRec?.taxId, 20).replace(/\D/g, '');
    const kind: 'efatura' | 'earsiv' =
      inv.eFatura === true || (inv.eFatura !== false && buyerTaxDigits.length === 10)
        ? 'efatura'
        : 'earsiv';

    const desktopOrderId = cleanStr(inv.orderId, 100) || null;
    const linkedOrder = desktopOrderId ? ordersByDesktopId.get(desktopOrderId) : undefined;
    const channel = linkedOrder?.channel ?? normalizeChannel(inv.marketplace);
    const externalOrderNo =
      linkedOrder?.externalOrderNo ??
      (cleanStr(inv.orderNumber, 100) || `FK-INV-${desktopId}`.slice(0, 100));

    const rawInvLines = Array.isArray(inv.lines) ? inv.lines : [];
    if (rawInvLines.length > DESKTOP_MAX_LINES_PER_RECORD) {
      throw new DesktopBackupError(
        'BACKUP_LIMIT_EXCEEDED',
        `Fatura (${desktopId}) en fazla ${DESKTOP_MAX_LINES_PER_RECORD} satır içerebilir.`,
      );
    }

    const computed = computeInvoiceLines({
      lines: rawInvLines.map((l) => {
        const rec = asRecord(l) ?? {};
        const rawQty = Number(rec.quantity);
        const safeQty = Number.isFinite(rawQty)
          ? Math.max(0, Math.min(DESKTOP_MAX_QTY, rawQty))
          : 0;
        return {
          name: cleanStr(rec.name, 300) || 'Ürün',
          sku: cleanStr(rec.sku, 100),
          quantity: safeQty,
          unitPriceGross: clampMoney(rec.unitPriceGross ?? rec.lineGross ?? 0).toFixed(2),
          vatRate: rec.vatRate as number | string | undefined,
        };
      }),
      shippingGross: clampMoney(inv.shippingGross).toFixed(2),
      discountGross: clampMoney(inv.discountGross).toFixed(2),
      defaultVatRate,
      allowEmpty: true,
    });

    const totalsRec = asRecord(inv.totals);
    const totals: InvoiceTotals = (() => {
      if (computed.lines.length > 0) {
        const net = clampMoney(computed.totals.net);
        const vat = clampMoney(computed.totals.vat);
        const gross = clampMoney(net.plus(vat));
        const discount = clampMoney(computed.totals.discount);
        return {
          net: net.toFixed(2),
          vat: vat.toFixed(2),
          gross: gross.toFixed(2),
          discount: discount.toFixed(2),
        };
      }
      const net = clampMoney(totalsRec?.net ?? 0);
      const vat = clampMoney(totalsRec?.vat ?? 0);
      const gross = clampMoney(net.plus(vat));
      const discount = clampMoney(totalsRec?.discount ?? 0);
      return {
        net: net.toFixed(2),
        vat: vat.toFixed(2),
        gross: gross.toFixed(2),
        discount: discount.toFixed(2),
      };
    })();

    const providerInvoiceId =
      cleanStr(inv.providerInvoiceNo, 100) ||
      cleanStr(inv.providerInvoiceId, 100) ||
      cleanStr(issueRec?.providerInvoiceNo, 100) ||
      null;

    invoices.push({
      desktopId,
      desktopOrderId,
      channel,
      externalOrderNo,
      ettn,
      profile,
      kind,
      status,
      providerInvoiceId,
      currency: defaultCurrency,
      lines: computed.lines,
      totals,
      note: cleanStr(inv.note, 500) || null,
      sentAt:
        status === 'sent' || status === 'cancelled'
          ? parseIsoDate(inv.sentAt, inv.date, inv.time, exportedAtDate)
          : null,
      cancelledAt:
        status === 'cancelled'
          ? parseIsoDate(inv.cancelledAt ?? inv.updatedAt, inv.date, inv.time, exportedAtDate)
          : null,
      cancelReason:
        status === 'cancelled'
          ? cleanStr(inv.cancelReason, 300) || 'Masaüstü yedeğinden iptal kaydı'
          : null,
    });
  }

  return {
    app: 'FaturaKes',
    version: 1,
    exportedAt: exportedAtStr,
    companyHint: {
      name: cleanStr(company?.name, 250),
      taxNumber: cleanStr(company?.taxId, 20).replace(/\D/g, '').slice(0, 11),
    },
    defaultVatRate,
    orders,
    invoices,
    strippedCredentialKeys,
  };
}
