import { COLUMNS, MAX_ROWS, parseAdSpend } from './ad-spend-csv.js';

const HEADER = 'tarih;kanal;kampanya;sku;barkod;harcama;para_birimi';
const file = (...lines: string[]) => [HEADER, ...lines].join('\r\n');

describe('ad spend CSV (CMP-02)', () => {
  it('has the documented columns', () => {
    expect(COLUMNS.map((c) => c.key).join(';')).toBe(HEADER);
  });

  it('normalises date, channel, amount and currency', () => {
    const result = parseAdSpend(
      file(
        '2026-12-01;Trendyol;Flaş;;;1.234,50;',
        '02.12.2026;trendyol;;SKU-1;;0;usd',
        '2026-12-03;n11;;;869;12.5;EUR',
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.total).toBe(3);
    expect(result.rows).toEqual([
      {
        row: 2,
        date: '2026-12-01',
        channel: 'trendyol',
        campaign: 'Flaş',
        sku: null,
        barcode: null,
        amount: '1234.50',
        currency: 'TRY',
      },
      {
        row: 3,
        date: '2026-12-02',
        channel: 'trendyol',
        campaign: null,
        sku: 'SKU-1',
        barcode: null,
        amount: '0',
        currency: 'USD',
      },
      {
        row: 4,
        date: '2026-12-03',
        channel: 'n11',
        campaign: null,
        sku: null,
        barcode: '869',
        amount: '12.5',
        currency: 'EUR',
      },
    ]);
  });

  it.each([
    ['2026-02-30;trendyol;;A;;1;', 'tarih'],
    ['dün;trendyol;;A;;1;', 'tarih'],
    [';trendyol;;A;;1;', 'tarih'],
    ['2026-12-01;Tren dyol;;A;;1;', 'kanal'],
    ['2026-12-01;;;A;;1;', 'kanal'],
    ['2026-12-01;trendyol;;A;;;', 'harcama'],
    ['2026-12-01;trendyol;;A;;1.234;', 'harcama'],
    ['2026-12-01;trendyol;;A;;abc;', 'harcama'],
    ['2026-12-01;trendyol;;A;;1;GBP', 'para_birimi'],
    ['2026-12-01;trendyol;;;;1;', null],
  ])('rejects %s', (line, column) => {
    const result = parseAdSpend(file(line));
    expect(result.rows).toEqual([]);
    expect(result.errors).toEqual([
      expect.objectContaining({ row: 2, column }),
    ]);
  });

  it.each(['=1+1', '+A', '-5', '@SUM(A1)', '\tx'])(
    'rejects the formula-like cell %j (CSV injection)',
    (cell) => {
      const result = parseAdSpend(
        file(`2026-12-01;trendyol;"${cell}";A;;1;`),
      );
      expect(result.rows).toEqual([]);
      expect(result.errors).toEqual([
        expect.objectContaining({ row: 2, column: 'kampanya' }),
      ]);
    },
  );

  it('requires the date, channel and amount columns', () => {
    const result = parseAdSpend('sku\r\nA');
    expect(result.errors.map((e) => e.column)).toEqual([
      'tarih',
      'kanal',
      'harcama',
    ]);
  });

  it('requires a campaign, SKU or barcode column', () => {
    const result = parseAdSpend(
      'tarih;kanal;harcama\r\n2026-12-01;trendyol;1',
    );
    expect(result.errors).toEqual([
      expect.objectContaining({ row: 1, column: null }),
    ]);
  });

  it('rejects unknown columns and empty files', () => {
    expect(parseAdSpend(`${HEADER};tiklama\r\n`).errors).toHaveLength(1);
    expect(parseAdSpend('').errors).toHaveLength(1);
    expect(parseAdSpend(HEADER).errors).toHaveLength(1);
  });

  it('bounds the number of rows', () => {
    const lines = Array.from(
      { length: MAX_ROWS + 1 },
      () => '2026-12-01;trendyol;;A;;1;',
    );
    const result = parseAdSpend(file(...lines));
    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.total).toBe(MAX_ROWS + 1);
  });
});
