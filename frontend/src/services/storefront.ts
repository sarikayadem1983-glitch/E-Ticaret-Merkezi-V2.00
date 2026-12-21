/**
 * AI Mağaza & Buybox ve Soru-Cevap & Yorumlar: Faz 2'de gerçek API'ye bağlanacak.
 * Şimdilik bellek içi MOCK veri; ekranlar yalnız bu fonksiyonları çağırır, böylece
 * Faz 2'de yalnız bu dosya değişir.
 */
import type { MarketplaceCode } from "@/lib/marketplaces";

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
export interface QuestionRow {
  id: number;
  mp: MarketplaceCode;
  sku: string;
  q: string;
  ai: string;
  answered: boolean;
}
export type ReviewTone = "red" | "amber";
export interface NegativeReview {
  id: number;
  tone: ReviewTone;
  stars: number;
  mp: MarketplaceCode;
  mpName: string;
  sku: string;
  cause: string;
  text: string;
  actionLabel: string;
  actionDone: string;
}

export const BUYBOX_KEY = ["storefront", "buybox"] as const;
export const QA_KEY = ["storefront", "qa"] as const;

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

let questions: QuestionRow[] = [
  {
    id: 1,
    mp: "trendyol",
    sku: "SKU-4021",
    q: "iPhone 16 Pro Max ile tam uyumlu mu, kılıfla şarj eder mi?",
    ai: "Merhaba, ürünümüz iPhone 12-16 serisi tüm MagSafe uyumlu kılıflarla 15W hızlı şarj desteği sunar. Keyifli alışverişler dileriz.",
    answered: false,
  },
  {
    id: 2,
    mp: "hepsiburada",
    sku: "SKU-1042",
    q: "16 inç MacBook Pro taşır mı, sallanma yapar mı?",
    ai: "Merhaba, güçlendirilmiş alüminyum gövdesi 17 inçe kadar tüm dizüstü bilgisayarları sallanmadan güvenle taşır.",
    answered: false,
  },
];

const reviews: NegativeReview[] = [
  {
    id: 1,
    tone: "red",
    stars: 1,
    mp: "trendyol",
    mpName: "Trendyol",
    sku: "SKU-4021",
    cause: "Kargo Hasarı",
    text: "Kulaklık çalışıyor ama dış kutusu ezilmiş, hediye edecektim hoş olmadı.",
    actionLabel: "Telafi / Kupon Gönder",
    actionDone: "Müşteriye özür kuponu ve yeni kutu telafisi iletildi",
  },
  {
    id: 2,
    tone: "amber",
    stars: 2,
    mp: "hepsiburada",
    mpName: "Hepsiburada",
    sku: "SKU-1042",
    cause: "Eksik Parça",
    text: "Laptop standının alt kaydırmaz silikonlarından biri eksik çıktı.",
    actionLabel: "Yedek Parça Kargola",
    actionDone: "Yedek parça kargo kaydı otomatik oluşturuldu",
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
export async function fetchQuestions(): Promise<QuestionRow[]> {
  return questions.map((r) => ({ ...r }));
}
export async function answerQuestion(id: number): Promise<void> {
  questions = questions.map((q) =>
    q.id === id ? { ...q, answered: true } : q,
  );
}
export async function fetchNegativeReviews(): Promise<NegativeReview[]> {
  return reviews;
}
export const pendingCount = (rows: QuestionRow[]) =>
  rows.filter((q) => !q.answered).length;
