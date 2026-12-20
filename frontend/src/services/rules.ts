/**
 * Otomasyon Kuralları (Rules Engine) servis katmanı. Şimdilik sahte veri.
 * Önerilen uçlar: GET/POST /api/v1/automation-rules, PATCH /api/v1/automation-rules/:id (aktif/pasif),
 * POST /api/v1/automation-rules/simulate. Tablo: automation_rules(tenant_id, name, conditions jsonb,
 * actions jsonb, active, created_at).
 */
export type Condition =
  'loss' | 'same-customer' | 'heavy-desi' | 'critical-stock';
export type Action =
  'pause-listing' | 'merge-shipment' | 'route-cargo' | 'raise-price';

export interface Rule {
  id: string;
  name: string;
  description: string;
  condition: Condition;
  action: Action;
  active: boolean;
}

export const CONDITION_LABELS: Record<Condition, string> = {
  loss: 'Net kâr < 0 (zararına satış)',
  'same-customer': 'Aynı müşteriden 24 saatte 2+ sipariş',
  'heavy-desi': 'Desi ≥ 20',
  'critical-stock': 'Satılabilir stok ≤ 3',
};

export const ACTION_LABELS: Record<Action, string> = {
  'pause-listing': 'Satışı durdur ve uyar',
  'merge-shipment': 'Siparişleri tek pakette birleştir',
  'route-cargo': 'Ağır desi kargosuna yönlendir',
  'raise-price': 'Fiyatı %5 artır ve başlığa "Son Adetler" ekle',
};

export const STARTER_RULES: Rule[] = [
  {
    id: 'r1',
    name: 'Zararına Satış Koruması',
    description: 'Net kâr sıfırın altına düşen ürünün satışını durdurur.',
    condition: 'loss',
    action: 'pause-listing',
    active: true,
  },
  {
    id: 'r2',
    name: 'Akıllı Kargo Birleştirme',
    description: 'Aynı müşterinin yakın siparişlerini tek kolide gönderir.',
    condition: 'same-customer',
    action: 'merge-shipment',
    active: true,
  },
  {
    id: 'r3',
    name: 'Ağır Desi Kargo Yönlendirme',
    description: 'Yüksek desili siparişleri uygun kargo firmasına yönlendirir.',
    condition: 'heavy-desi',
    action: 'route-cargo',
    active: false,
  },
  {
    id: 'r4',
    name: 'Kritik Stok Fiyat & Başlık Kuralı',
    description: 'Stok azalınca fiyatı artırır ve başlığı günceller.',
    condition: 'critical-stock',
    action: 'raise-price',
    active: true,
  },
];

export interface SampleOrder {
  orderNo: string;
  netProfit: number;
  customer: string;
  desi: number;
  availableStock: number;
}

export const SAMPLE_ORDERS: SampleOrder[] = [
  {
    orderNo: 'TY-1048213',
    netProfit: -12.5,
    customer: 'Ayşe Y.',
    desi: 4,
    availableStock: 40,
  },
  {
    orderNo: 'HB-7730021',
    netProfit: 86,
    customer: 'Mehmet K.',
    desi: 24,
    availableStock: 2,
  },
  {
    orderNo: 'N11-55012',
    netProfit: 41,
    customer: 'Ayşe Y.',
    desi: 3,
    availableStock: 15,
  },
];

const MATCH: Record<
  Condition,
  (o: SampleOrder, all: SampleOrder[]) => boolean
> = {
  loss: (o) => o.netProfit < 0,
  'same-customer': (o, all) =>
    all.filter((x) => x.customer === o.customer).length >= 2,
  'heavy-desi': (o) => o.desi >= 20,
  'critical-stock': (o) => o.availableStock <= 3,
};

/** Pure dry run: no rule changes anything, it only describes what would happen. */
export function simulateRules(
  rules: Rule[],
  orders: SampleOrder[] = SAMPLE_ORDERS,
): string[] {
  const log: string[] = [];
  for (const o of orders) {
    for (const r of rules) {
      if (r.active && MATCH[r.condition](o, orders))
        log.push(
          `[${o.orderNo}] "${r.name}" tetiklendi → ${ACTION_LABELS[r.action]}`,
        );
    }
  }
  const active = rules.filter((r) => r.active).length;
  log.push(
    `Simülasyon bitti: ${active} aktif kural, ${orders.length} örnek sipariş, ${log.length} tetikleme. Gerçek veri değişmedi.`,
  );
  return log;
}

export async function fetchRules(): Promise<Rule[]> {
  return structuredClone(STARTER_RULES);
}
