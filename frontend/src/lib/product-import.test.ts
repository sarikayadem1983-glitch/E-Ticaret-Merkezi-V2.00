import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  IMPORT_ASYNC_MAX_BYTES,
  IMPORT_COLUMN_LABEL,
  IMPORT_MAX_BYTES,
  importProgress,
  importTemplate,
  needsQueue,
} from './product-import';

describe('queued import helpers (IMP-02)', () => {
  it('sends only files over the instant limit to the queue', () => {
    expect(needsQueue(IMPORT_MAX_BYTES)).toBe(false);
    expect(needsQueue(IMPORT_MAX_BYTES + 1)).toBe(true);
    expect(IMPORT_ASYNC_MAX_BYTES).toBe(1_900_000);
  });

  it('reports whole-percent progress, 0 for an empty job', () => {
    expect(importProgress({ processed: 0, total: 0 })).toBe(0);
    expect(importProgress({ processed: 1, total: 3 })).toBe(33);
    expect(importProgress({ processed: 3, total: 3 })).toBe(100);
  });
});

const backend = readFileSync(
  join(__dirname, '../../../backend/src/imports/product-csv.ts'),
  'utf8',
);

describe('product import helpers', () => {
  it('uses exactly the backend columns, in order', () => {
    const keys = [...backend.matchAll(/\{ key: '(\w+)', label:/g)].map((m) => m[1]);
    expect(Object.keys(IMPORT_COLUMN_LABEL)).toEqual(keys);
  });

  it('uses the backend size limit', () => {
    const limit = /export const MAX_BYTES = ([\d_]+);/.exec(backend)?.[1].replaceAll('_', '');
    expect(String(IMPORT_MAX_BYTES)).toBe(limit);
  });

  it('template starts with a BOM and the header', () => {
    const t = importTemplate();
    expect(t.charCodeAt(0)).toBe(0xfeff);
    expect(t.split('\r\n')[0].slice(1)).toBe(
      'urun_adi;sku;barkod;kdv_orani;liste_fiyati;para_birimi',
    );
  });
});
