/**
 * Ad spend CSV (CMP-02): parser and row validation. Pure functions; the service adds the
 * checks that need the database (campaign and variant lookup). One row = one day, channel,
 * campaign and/or variant. .xlsx files are turned into this CSV in the browser.
 */
import { isFormula, parseAmount, parseCsv } from '../imports/product-csv.js';

export const COLUMNS = [
  { key: 'tarih', label: 'Tarih (zorunlu): YYYY-AA-GG veya GG.AA.YYYY' },
  { key: 'kanal', label: 'Kanal (zorunlu), ör. trendyol' },
  { key: 'kampanya', label: 'Kampanya adı (Kampanyalar ekranındaki)' },
  { key: 'sku', label: 'Ürün SKU' },
  { key: 'barkod', label: 'Ürün barkodu' },
  { key: 'harcama', label: 'Harcama tutarı (zorunlu), ör. 199,90' },
  { key: 'para_birimi', label: 'Para birimi: TRY, USD, EUR (boşsa TRY)' },
] as const;

export type ColumnKey = (typeof COLUMNS)[number]['key'];
export const MAX_ROWS = 1000;
/** Under the global 100 KB JSON body limit (BODY_LIMIT), which is not raised for imports. */
export const MAX_BYTES = 95_000;
const CURRENCIES = ['TRY', 'USD', 'EUR'];
const CHANNEL_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface RowError {
  /** 1-based line in the file (header = 1). */
  row: number;
  column: ColumnKey | null;
  message: string;
}

export interface ParsedAdSpend {
  row: number;
  /** YYYY-MM-DD */
  date: string;
  channel: string;
  campaign: string | null;
  sku: string | null;
  barcode: string | null;
  amount: string;
  currency: string;
}

/** "2026-12-01" or "01.12.2026" → "2026-12-01"; null when not a real date. */
export function parseDate(input: string): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(input);
  const tr = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(input);
  if (!iso && !tr) return null;
  const text = tr ? `${tr[3]}-${tr[2]}-${tr[1]}` : input;
  const date = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  // Round trip: 30 February must not turn into 2 March.
  return date.toISOString().slice(0, 10) === text && text >= '2000-01-01'
    ? text
    : null;
}

export function parseAdSpend(input: string): {
  rows: ParsedAdSpend[];
  errors: RowError[];
  total: number;
} {
  const fail = (errors: RowError[], total: number) => ({
    rows: [],
    errors,
    total,
  });
  const fileError = (message: string, total = 0) =>
    fail([{ row: 1, column: null, message }], total);

  const all = parseCsv(input);
  if (all.length === 0) return fileError('Dosya boş');
  const header = all[0].map((h) => h.trim().toLowerCase());
  const data = all.slice(1);
  const index = new Map<ColumnKey, number>();
  for (const c of COLUMNS) {
    const i = header.indexOf(c.key);
    if (i >= 0) index.set(c.key, i);
  }

  const errors: RowError[] = [];
  for (const required of ['tarih', 'kanal', 'harcama'] as const) {
    if (!index.has(required)) {
      errors.push({
        row: 1,
        column: required,
        message: `"${required}" kolonu yok; şablonu kullanın`,
      });
    }
  }
  if (!index.has('kampanya') && !index.has('sku') && !index.has('barkod')) {
    errors.push({
      row: 1,
      column: null,
      message: '"kampanya", "sku" veya "barkod" kolonlarından biri gerekli',
    });
  }
  const unknown = header.filter((h) => h && !COLUMNS.some((c) => c.key === h));
  if (unknown.length) {
    errors.push({
      row: 1,
      column: null,
      message: `Bilinmeyen kolon: ${unknown.join(', ')}`,
    });
  }
  if (errors.length) return fail(errors, data.length);
  if (data.length === 0) return fileError('Dosyada veri satırı yok');
  if (data.length > MAX_ROWS) {
    return fileError(
      `En çok ${MAX_ROWS} satır içe aktarılabilir (dosyada ${data.length})`,
      data.length,
    );
  }

  const rows: ParsedAdSpend[] = [];
  data.forEach((cells, i) => {
    const row = i + 2;
    const raw = (k: ColumnKey) =>
      index.has(k) ? (cells[index.get(k)!] ?? '') : '';
    const get = (k: ColumnKey) => raw(k).trim();
    // One error per row: the first problem found.
    const err = (column: ColumnKey | null, message: string): void => {
      errors.push({ row, column, message });
    };

    const formula = COLUMNS.find((c) => isFormula(raw(c.key)));
    if (formula) {
      return err(
        formula.key,
        'Hücre formül olarak yorumlanabilir (=, +, -, @ ile başlıyor); güvenlik için reddedildi',
      );
    }
    const date = parseDate(get('tarih'));
    if (!date) return err('tarih', 'Tarih geçersiz (ör. 2026-12-01)');
    const channel = get('kanal').toLowerCase();
    if (channel.length > 50 || !CHANNEL_RE.test(channel)) {
      return err('kanal', 'Kanal yalnızca harf, rakam ve tire içerebilir');
    }
    const campaign = get('kampanya') || null;
    const sku = get('sku') || null;
    const barcode = get('barkod') || null;
    if (!campaign && !sku && !barcode) {
      return err(null, 'Kampanya, SKU veya barkoddan biri dolu olmalı');
    }
    if (campaign && campaign.length > 150)
      return err('kampanya', 'Kampanya adı en çok 150 karakter');
    if (sku && sku.length > 100) return err('sku', 'SKU en çok 100 karakter');
    if (barcode && barcode.length > 50)
      return err('barkod', 'Barkod en çok 50 karakter');
    const amount = parseAmount(get('harcama'));
    if (amount === null) {
      return err(
        'harcama',
        'Tutar geçersiz (ör. 199,90; en çok 2 ondalık, eksi olamaz)',
      );
    }
    const currency = (get('para_birimi') || 'TRY').toUpperCase();
    if (!CURRENCIES.includes(currency)) {
      return err('para_birimi', 'Para birimi TRY, USD veya EUR olmalı');
    }
    rows.push({
      row,
      date,
      channel,
      campaign,
      sku,
      barcode,
      amount,
      currency,
    });
  });

  return { rows, errors, total: data.length };
}
