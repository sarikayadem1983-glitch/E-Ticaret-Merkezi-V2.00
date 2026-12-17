/**
 * Ad spend import (CMP-02) in the UI. Column keys and labels mirror
 * backend/src/ad-spend/ad-spend-csv.ts (ad-spend.test.ts keeps them identical); the
 * backend validates every row again.
 */
export const AD_SPEND_COLUMN_LABEL = {
  tarih: 'Tarih (zorunlu): YYYY-AA-GG veya GG.AA.YYYY',
  kanal: 'Kanal (zorunlu), ör. trendyol',
  kampanya: 'Kampanya adı (Kampanyalar ekranındaki)',
  sku: 'Ürün SKU',
  barkod: 'Ürün barkodu',
  harcama: 'Harcama tutarı (zorunlu), ör. 199,90',
  para_birimi: 'Para birimi: TRY, USD, EUR (boşsa TRY)',
} as const;

/** Same limit as the backend (under the 100 KB request body limit). */
export const AD_SPEND_MAX_BYTES = 95_000;

export interface AdSpendReport {
  dryRun: boolean;
  rows: number;
  errors: { row: number; column: string | null; message: string }[];
  created: number;
  updated: number;
  unchanged: number;
}

export interface AdSpendList {
  data: {
    id: string;
    date: string;
    channel: string;
    amount: string;
    currency: string;
    campaign: { id: string; name: string } | null;
    variant: { id: string; sku: string; productName: string } | null;
  }[];
  meta: {
    page: number;
    per_page: number;
    total: number;
    totals: { currency: string; amount: string }[];
  };
}

/** UTF-8 BOM + ';' so Excel (Turkish) opens it with the right columns and characters. */
export function adSpendTemplate(): string {
  const header = Object.keys(AD_SPEND_COLUMN_LABEL).join(';');
  return (
    `\uFEFF${header}\r\n` +
    '2026-12-01;trendyol;;TS-001-S;;125,50;TRY\r\n' +
    '2026-12-01;trendyol;Yılbaşı İndirimi;;;300;TRY\r\n'
  );
}
