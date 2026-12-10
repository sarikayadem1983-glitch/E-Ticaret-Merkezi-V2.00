/**
 * Altın testler (docs/PROFIT_ENGINE.md §4): beklenen değerler eski motor `hesapla()` ile üretildi
 * (`profit.golden.json`, kaynak SHA-256 ilk 12 hanesi dosyada; veriler sahte). Eski motor float ile
 * yuvarlamadan hesaplar; V2 kalem başına ROUND_HALF_UP 2 hane kullanır. Kabul edilen fark: kalemde
 * ≤ 0,005 (yuvarlama), net kârda ≤ 12 × 0,005.
 */
import { describe, expect, it } from 'vitest';
import goldenJson from './profit.golden.json' with { type: 'json' };
import {
  calculateProfit,
  defaultCostProfile,
  ProfitInputError,
  shippingForDesi,
  type CostProfile,
  type ListingOverrides,
} from './profit-calc.js';

interface LegacyProfile {
  komisyonYuzde: number;
  odemeKomisyonuYuzde: number;
  islemBedeli: number;
  kargoBaremleri: { maxDesi: number; tl: number }[];
  dusukTutarEsigi: number;
  dusukTutarEkUcret: number;
  iadeOraniYuzde: number;
  iadeKargoBedeli: number | null;
  cezaOraniYuzde: number;
  cezaBedeli: number;
  paketlemeBedeli: number;
  depolamaBedeli: number;
  reklamPayi: number;
}
interface Case {
  name: string;
  sku: { alisFiyati: number; desi: number; kategoriId: string | null };
  listing: Record<string, unknown> & { pazaryeri: string; satisFiyati: number };
  expected: { items: number[]; netProfit: number; marginPct: number };
}
const golden = goldenJson as unknown as {
  source: { sha256_12: string };
  defaultProfile: LegacyProfile;
  profiles: Record<string, LegacyProfile>;
  categoryCommissions: Record<string, Record<string, number>>;
  cases: Case[];
};

const toProfile = (l: LegacyProfile): CostProfile => ({
  commissionPct: l.komisyonYuzde,
  paymentCommissionPct: l.odemeKomisyonuYuzde,
  transactionFee: l.islemBedeli,
  shippingBrackets: l.kargoBaremleri.map((b) => ({
    maxDesi: b.maxDesi,
    amount: b.tl,
  })),
  lowAmountThreshold: l.dusukTutarEsigi,
  lowAmountSurcharge: l.dusukTutarEkUcret,
  returnRatePct: l.iadeOraniYuzde,
  returnShippingFee: l.iadeKargoBedeli,
  penaltyRatePct: l.cezaOraniYuzde,
  penaltyFee: l.cezaBedeli,
  packagingFee: l.paketlemeBedeli,
  storageFee: l.depolamaBedeli,
  adShare: l.reklamPayi,
});

const OVERRIDE_KEYS: Record<string, keyof ListingOverrides> = {
  ozelKomisyonYuzde: 'commissionPct',
  ozelOdemeKomisyonuYuzde: 'paymentCommissionPct',
  ozelIslemBedeli: 'transactionFee',
  ozelKargoBedeli: 'shipping',
  ozelDusukTutarEkUcret: 'lowAmountSurcharge',
  ozelIadeMaliyeti: 'expectedReturn',
  ozelCezaMaliyeti: 'expectedPenalty',
  ozelPaketleme: 'packaging',
  ozelDepolama: 'storage',
  ozelReklamPayi: 'adShare',
};

function inputFor(c: Case) {
  const listing = c.listing;
  const legacy = golden.profiles[listing.pazaryeri] ?? golden.defaultProfile;
  const categories = golden.categoryCommissions[listing.pazaryeri];
  const overrides: ListingOverrides = {};
  for (const [legacyKey, key] of Object.entries(OVERRIDE_KEYS)) {
    if (legacyKey in listing)
      overrides[key] = listing[legacyKey] as string | number;
  }
  return {
    salePrice: listing.satisFiyati,
    purchaseCost: c.sku.alisFiyati,
    desi: c.sku.desi,
    profile: toProfile(legacy),
    categoryCommissionPct: c.sku.kategoriId
      ? (categories?.[c.sku.kategoriId] ?? null)
      : null,
    overrides,
  };
}

describe('calculateProfit — eski motorla altın karşılaştırma', () => {
  it('kaynak dosya ve vaka sayısı sabit', () => {
    expect(golden.source.sha256_12).toBe('f41e001aca02');
    expect(golden.cases).toHaveLength(71);
  });

  it.each(golden.cases.map((c) => [c.name, c]))('%s', (_name, c) => {
    const r = calculateProfit(inputFor(c as Case));
    const expected = (c as Case).expected;
    expect(r.items).toHaveLength(expected.items.length);
    r.items.forEach((item, i) => {
      expect(
        Math.abs(Number(item.amount) - expected.items[i]),
      ).toBeLessThanOrEqual(0.005 + 1e-9);
    });
    const sum = r.items.reduce((t, i) => t + Number(i.amount) * i.sign, 0);
    expect(Number(r.netProfit)).toBeCloseTo(sum, 6);
    expect(
      Math.abs(Number(r.netProfit) - expected.netProfit),
    ).toBeLessThanOrEqual(0.06 + 1e-9);
    expect(
      Math.abs(Number(r.marginPct) - expected.marginPct),
    ).toBeLessThanOrEqual(0.02);
  });
});

describe('calculateProfit — kurallar', () => {
  const base = {
    salePrice: '500',
    purchaseCost: '100',
    desi: '1',
    profile: defaultCostProfile(),
  };

  it('komisyon önceliği: özel → kategori → profil, kaynak etiketiyle', () => {
    const src = (extra: object) =>
      calculateProfit({ ...base, ...extra }).items.find(
        (i) => i.key === 'commission',
      );
    expect(src({})).toMatchObject({
      amount: '75.00',
      source: 'profile',
      ratePct: '15',
    });
    expect(src({ categoryCommissionPct: '17.25' })).toMatchObject({
      amount: '86.25',
      source: 'category',
    });
    expect(
      src({ categoryCommissionPct: '17.25', overrides: { commissionPct: 0 } }),
    ).toMatchObject({
      amount: '0.00',
      source: 'override',
    });
  });

  it("özel değer '' ve null devralır, 0 devralmaz", () => {
    const ship = (shipping: string | number | null) =>
      calculateProfit({ ...base, overrides: { shipping } }).items.find(
        (i) => i.key === 'shipping',
      );
    expect(ship('')).toMatchObject({ amount: '110.00', source: 'profile' });
    expect(ship(null)).toMatchObject({ amount: '110.00', source: 'profile' });
    expect(ship(0)).toMatchObject({ amount: '0.00', source: 'override' });
  });

  it('kalem ROUND_HALF_UP 2 hane, net yuvarlanmış kalemlerin toplamı', () => {
    const r = calculateProfit({
      ...base,
      salePrice: '0.10',
      purchaseCost: '0',
      overrides: { commissionPct: '5' },
    });
    expect(r.items.find((i) => i.key === 'commission')?.amount).toBe('0.01'); // 0.005 → 0.01
  });

  it('satış 0 ise marj 0.00', () => {
    expect(calculateProfit({ ...base, salePrice: 0 }).marginPct).toBe('0.00');
  });

  it('geçersiz sayı reddedilir', () => {
    expect(() => calculateProfit({ ...base, salePrice: 'abc' })).toThrow(
      ProfitInputError,
    );
    expect(() => calculateProfit({ ...base, desi: Infinity })).toThrow(
      ProfitInputError,
    );
  });

  it('kargo baremi: sırasız giriş, sınır dahil, üstünde son barem, barem yoksa 0', () => {
    const b = [
      { maxDesi: 10, amount: '104.75' },
      { maxDesi: 2, amount: '62.5' },
    ];
    expect(shippingForDesi(b, 2).toString()).toBe('62.5');
    expect(shippingForDesi(b, '2.01').toString()).toBe('104.75');
    expect(shippingForDesi(b, 80).toString()).toBe('104.75');
    expect(shippingForDesi([], 3).toString()).toBe('0');
  });
});
