/** AIE-02 first slice: deterministic advice over existing, authorised read APIs. */
import { z } from "zod";
import { ApiError, bff } from "./api";

export interface AssistantIdentity {
  tenantId: string;
  userId: string;
  companyId: string;
  permissions: string[];
}
export const assistantKey = (i: AssistantIdentity) =>
  [
    "ai-assistant",
    i.tenantId,
    i.userId,
    i.companyId,
    [...i.permissions].sort().join(","),
  ] as const;
const uuid = z.uuid();
const count = z.number().int().nonnegative();
const companySchema = z.object({
  data: z.object({ id: uuid, legalName: z.string(), isActive: z.boolean() }),
});
const stockSchema = z
  .object({
    data: z
      .array(
        z.object({
          companyId: uuid,
          variantId: z.string(),
          name: z.string(),
          sku: z.string(),
          available: z.number().finite().nonnegative(),
          outOfStock: z.boolean(),
        }),
      )
      .max(20_000),
    meta: z.object({
      days: z.literal(30),
      totals: z.object({
        variants: count,
        outOfStock: count,
        missingCost: count,
      }),
    }),
  })
  .superRefine((r, ctx) => {
    if (
      r.meta.totals.variants !== r.data.length ||
      r.meta.totals.outOfStock !== r.data.filter((x) => x.outOfStock).length ||
      r.meta.totals.missingCost > r.data.length ||
      r.data.some((x) => x.outOfStock !== (x.available === 0)) ||
      new Set(r.data.map((x) => x.variantId)).size !== r.data.length
    )
      ctx.addIssue({ code: "custom", message: "Inconsistent stock report" });
  });
const importsSchema = z
  .object({
    data: z
      .array(
        z.object({
          id: z.string(),
          companyId: uuid,
          status: z.enum(["queued", "running", "succeeded", "failed"]),
          errorCount: count,
        }),
      )
      .max(20),
  })
  .refine(
    (r) => new Set(r.data.map((x) => x.id)).size === r.data.length,
    "Duplicate import identifiers",
  );
type SourceState = "ready" | "forbidden" | "error";
type Source<T> =
  { state: "ready"; data: T } | { state: Exclude<SourceState, "ready"> };
export interface AdviceCard {
  id: "stock" | "cost" | "imports";
  category: string;
  title: string;
  description: string;
  evidence: string[];
  nextStep: string;
  href: "/reports/stock" | "/products";
  priority: "high" | "medium";
}
export interface AssistantSnapshot {
  company: { id: string; name: string };
  readAt: string;
  sources: { stock: { state: SourceState }; imports: { state: SourceState } };
  cards: AdviceCard[];
}
export type ReadJson = (path: string) => Promise<unknown>;

async function source<T>(read: () => Promise<T>): Promise<Source<T>> {
  try {
    return { state: "ready", data: await read() };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    return {
      state:
        e instanceof ApiError && [403, 404].includes(e.status)
          ? "forbidden"
          : "error",
    };
  }
}
export async function loadAssistant(
  companyId: string,
  read: ReadJson = (path) => bff<unknown>(path),
): Promise<AssistantSnapshot> {
  uuid.parse(companyId);
  const company = companySchema.parse(
    await read(`companies/${companyId}`),
  ).data;
  if (company.id !== companyId || !company.isActive)
    throw new Error("ASSISTANT_COMPANY_UNAVAILABLE");
  const query = `company_id=${encodeURIComponent(companyId)}`;
  const [stock, imports] = await Promise.all([
    source(async () => {
      const r = stockSchema.parse(await read(`reports/stock?${query}&days=30`));
      if (r.data.some((x) => x.companyId !== companyId))
        throw Error("SOURCE_SCOPE_MISMATCH");
      return r;
    }),
    source(async () => {
      const r = importsSchema.parse(
        await read(`imports/products/jobs?${query}`),
      );
      if (r.data.some((x) => x.companyId !== companyId))
        throw Error("SOURCE_SCOPE_MISMATCH");
      return r;
    }),
  ]);
  const cards: AdviceCard[] = [];
  if (stock.state === "ready") {
    const totals = stock.data.meta.totals;
    if (totals.outOfStock > 0)
      cards.push({
        id: "stock",
        category: "Stok kontrolü",
        priority: "high",
        title: `${totals.outOfStock} varyantta kullanılabilir stok yok`,
        description:
          "Satış ve depo kayıtlarını birlikte kontrol et. Asistan stoğu artırmaz veya tedarik siparişi vermez.",
        evidence: [
          `Seçili firmanın stok raporunda ${totals.outOfStock} varyant stoksuz işaretlendi.`,
          `Raporda toplam ${totals.variants} varyant var. Satış dönemi son 30 gün.`,
          `Bu tespit kesin satış kaybı veya tükenme tarihi anlamına gelmez.`,
        ],
        nextStep: "Stok raporunda depo ve ürün kayıtlarını incele.",
        href: "/reports/stock",
      });
    if (totals.missingCost > 0)
      cards.push({
        id: "cost",
        category: "Veri kalitesi",
        priority: "medium",
        title: `${totals.missingCost} varyantın alış maliyeti eksik`,
        description:
          "Kârlılık değerlendirmesinden önce doğrulanmış maliyet kaydı gerekiyor. Eksik tutar tahmin edilmez.",
        evidence: [
          `Sunucu, maliyetini görmeye yetkili olduğun varyantlarda ${totals.missingCost} eksik kayıt bildirdi.`,
          `Gizlenmiş maliyetler eksik maliyet sayılmaz.`,
          `Bu panel satış fiyatı, katkı kârı veya muhasebe net kârı hesaplamaz.`,
        ],
        nextStep:
          "Alış faturası veya tedarikçi kaydını doğrulayarak maliyet ekranını incele.",
        href: "/products",
      });
  }
  if (imports.state === "ready") {
    const failed = imports.data.data.filter(
      (x) => x.status === "failed",
    ).length;
    const withErrors = imports.data.data.filter(
      (x) => x.status !== "failed" && x.errorCount > 0,
    ).length;
    if (failed || withErrors)
      cards.push({
        id: "imports",
        category: "İçe aktarma",
        priority: "medium",
        title: `${failed + withErrors} içe aktarma kaydı kontrol bekliyor`,
        description:
          "Durmuş işler ve satır hataları ürün hazırlığını etkileyebilir. Hiçbir iş otomatik yeniden denenmez.",
        evidence: [
          `Firmanın en son ${imports.data.data.length} iş kaydı incelendi; sorgu en fazla 20 kayıt döndürür.`,
          `${failed} iş durmuş, diğer ${withErrors} işte satır hatası bulunuyor.`,
          `Bu sayı tüm geçmişin toplamı veya bugün gerçekleşen iş sayısı değildir.`,
        ],
        nextStep:
          "Ürünler ekranındaki içe aktarma geçmişini ve hata raporlarını incele.",
        href: "/products",
      });
  }
  return {
    company: { id: company.id, name: company.legalName },
    readAt: new Date().toISOString(),
    sources: {
      stock: { state: stock.state },
      imports: { state: imports.state },
    },
    cards,
  };
}
export function explain(
  snapshot: AssistantSnapshot,
  topic: "stock" | "cost" | "imports" | "safety",
): string {
  if (topic === "safety")
    return "Bu panel yalnız mevcut verileri okur. Fiyat, stok, ürün, kampanya ve fatura değiştirmez. Öneriler kurallarla hazırlanır; dış AI sağlayıcısına veri gönderilmez.";
  const state =
    topic === "imports"
      ? snapshot.sources.imports.state
      : snapshot.sources.stock.state;
  if (state !== "ready")
    return state === "forbidden"
      ? "Bu kaynağa yetkinle erişilemiyor. Veri yok veya maliyet eksik sonucu çıkaramam."
      : "Bu kaynak şu anda okunamıyor. Yenilemeyi deneyebilirsin; doğrulanmamış sonuç üretmiyorum.";
  const card = snapshot.cards.find((c) => c.id === topic);
  return card
    ? `${card.evidence.join(" ")} Sonraki adım: ${card.nextStep}`
    : "Bu okuma kapsamında bu başlıkta uyarı üretilmedi. Bu sonuç tüm mağazanın sorunsuz olduğu anlamına gelmez.";
}

const askSchema = z.object({
  data: z.object({
    answer: z.string().min(1).max(1000),
    facts_used: z.number().int().nonnegative(),
    provider: z.string(),
    model: z.string(),
  }),
});

/** AIE-02: free-form read-only question, answered by the server from the member's own stock summary. */
export async function askAssistant(question: string, companyId: string) {
  const res = await bff<unknown>("ai-assistant/ask", {
    method: "POST",
    body: { question, company_id: companyId },
  });
  return askSchema.parse(res).data;
}
