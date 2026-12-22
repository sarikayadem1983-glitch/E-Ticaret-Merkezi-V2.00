/**
 * AI Mağaza & Buybox: Faz 2'de gerçek API'ye bağlanacak.
 * Şimdilik bellek içi MOCK veri; ekranlar yalnız bu fonksiyonları çağırır, böylece
 * Faz 2'de yalnız bu dosya değişir.
 */

export type BuyboxStatus = "Kazanan" | "Kaybedildi" | "Riskli";
export interface BuyboxRow {
  sku: string;
  name: string;
  status: BuyboxStatus;
  our: number;
  comp: number;
  min: number;
  max: number;
  guard: boolean;
}
export interface StoreHealth {
  score: number;
  benchmarkDelta: number;
  seoImage: number;
  slaRate: number;
  avgShipHours: number;
  returnRate: number;
}

export const BUYBOX_KEY = ["storefront", "buybox"] as const;

let buybox: BuyboxRow[] = [
  {
    sku: "SKU-4021",
    name: "Kablosuz ANC Kulaklık Pro",
    status: "Kaybedildi",
    our: 1850,
    comp: 1835,
    min: 1750,
    max: 2100,
    guard: true,
  },
  {
    sku: "SKU-1042",
    name: "Alüminyum Laptop Standı",
    status: "Kazanan",
    our: 740,
    comp: 765,
    min: 690,
    max: 850,
    guard: true,
  },
  {
    sku: "SKU-2290",
    name: "Mekanik Oyuncu Klavyesi RGB",
    status: "Riskli",
    our: 2490,
    comp: 2490,
    min: 2300,
    max: 2790,
    guard: false,
  },
];

export async function fetchStoreHealth(): Promise<StoreHealth> {
  return {
    score: 92,
    benchmarkDelta: 14,
    seoImage: 96,
    slaRate: 98.4,
    avgShipHours: 4.2,
    returnRate: 3.1,
  };
}
export async function fetchBuybox(): Promise<BuyboxRow[]> {
  return buybox.map((r) => ({ ...r }));
}
export async function toggleBuyboxGuard(sku: string): Promise<void> {
  buybox = buybox.map((r) => (r.sku === sku ? { ...r, guard: !r.guard } : r));
}
