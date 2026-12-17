import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AD_SPEND_COLUMN_LABEL, AD_SPEND_MAX_BYTES, adSpendTemplate } from './ad-spend';

const backend = readFileSync(join(__dirname, '../../../backend/src/ad-spend/ad-spend-csv.ts'), 'utf8');

describe('ad spend import (CMP-02)', () => {
  it('keeps columns and labels identical to the backend', () => {
    for (const [key, label] of Object.entries(AD_SPEND_COLUMN_LABEL)) {
      expect(backend).toContain(`key: '${key}', label: '${label}'`);
    }
    expect(backend.match(/key: '/g)).toHaveLength(Object.keys(AD_SPEND_COLUMN_LABEL).length);
  });

  it('keeps the size limit identical to the backend', () => {
    expect(backend).toContain('MAX_BYTES = 95_000');
    expect(AD_SPEND_MAX_BYTES).toBe(95_000);
  });

  it('builds a template with a BOM and the column header', () => {
    expect(adSpendTemplate().startsWith('\uFEFFtarih;kanal;kampanya;sku;barkod;harcama;para_birimi\r\n')).toBe(true);
  });
});
