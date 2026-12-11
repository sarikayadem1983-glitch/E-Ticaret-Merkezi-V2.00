import { describe, expect, it } from 'vitest';
import {
  buildPdfBuffer,
  buildXlsxBuffer,
  sanitizeSpreadsheetCell,
} from './report-export.engine.js';

describe('report-export.engine (RPT-03)', () => {
  it('neutralizes spreadsheet formula injection', () => {
    expect(sanitizeSpreadsheetCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('@cmd')).toBe("'@cmd");
    expect(sanitizeSpreadsheetCell('Normal')).toBe('Normal');
  });

  it('builds a valid OpenXML .xlsx ZIP buffer', () => {
    const buf = buildXlsxBuffer({
      title: 'Satış Raporu',
      subtitle: '2026-12-01 / 2026-12-10',
      headers: ['Kanal', 'Sipariş', 'Ciro'],
      rows: [
        ['Trendyol', 12, '4500.00'],
        ['=MALICIOUS()', 1, '10.00'],
      ],
    });
    // PK\x03\x04 ZIP magic bytes
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
    expect(buf[2]).toBe(0x03);
    expect(buf[3]).toBe(0x04);
    expect(buf.length).toBeGreaterThan(200);
  });

  it('builds a valid PDF 1.4 buffer with header, xref, and EOF', () => {
    const buf = buildPdfBuffer({
      title: 'Stok Raporu',
      headers: ['SKU', 'Stok'],
      rows: [['SKU-1', 25]],
    });
    const text = buf.toString('utf8');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('xref');
    expect(text.trim().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('Stok Raporu');
  });
});
