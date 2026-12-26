/**
 * Otomasyon Kuralları: gerçek API (`/api/v1/rules`) istemcisi. Sunucu doğrular; buradaki
 * seçenekler yalnız hazır koşul/aksiyon şablonlarını JSON'a çevirir.
 */
import { bff } from '@/lib/api';

export type Operator = '<' | '<=' | '>' | '>=' | '==' | '!=';
export interface Condition {
  field: string;
  operator: Operator;
  value: number | string | boolean;
}
export interface Action {
  type: string;
  [key: string]: unknown;
}
export type RuleCategory = 'ORDER' | 'SHIPPING' | 'CATALOG' | 'FINANCE';

export interface Rule {
  id: string;
  name: string;
  category: RuleCategory;
  isActive: boolean;
  priority: number;
  conditions: Condition[];
  actions: Action[];
  isSystem: boolean;
}

export interface SimulationResult {
  rules: number;
  orders: number;
  lines: {
    entityId: string;
    entityLabel: string;
    ruleName: string;
    action: string;
  }[];
  note: string;
}

export interface ApplyResult {
  rules: number;
  orders: number;
  flagged: number;
  alreadyFlagged: number;
  skippedByLog: number;
  held: number;
  carriersSuggested: number;
  priceSuggestions: number;
  titleSuffixAdded: number;
  titleSuffixRemoved: number;
  unsupportedActions: number;
}

export const RULES_KEY = ['rule-engine', 'rules'] as const;

export const fetchRules = () =>
  bff<{ data: Rule[] }>('rules').then((r) => r.data);
export const toggleRule = (id: string) =>
  bff<{ data: Rule }>(`rules/${id}/toggle`, { method: 'PATCH' }).then(
    (r) => r.data,
  );
export const deleteRule = (id: string) =>
  bff<void>(`rules/${id}`, { method: 'DELETE' });
export const simulateRules = () =>
  bff<{ data: SimulationResult }>('rules/simulate', { method: 'POST' }).then(
    (r) => r.data,
  );
export const applyRules = () =>
  bff<{ data: ApplyResult }>('rules/apply', { method: 'POST' }).then(
    (r) => r.data,
  );
export const createRule = (body: {
  name: string;
  category: RuleCategory;
  conditions: Condition[];
  actions: Action[];
}) =>
  bff<{ data: Rule }>('rules', { method: 'POST', body }).then((r) => r.data);

/** Hazır şablonlar: "yeni kural" penceresindeki seçenekler. */
export const CONDITION_PRESETS: Record<
  string,
  { label: string; category: RuleCategory; condition: Condition }
> = {
  loss: {
    label: 'Net kâr marjı < %0 (zararına satış)',
    category: 'FINANCE',
    condition: { field: 'profit_margin', operator: '<', value: 0 },
  },
  lowMargin: {
    label: 'Net kâr marjı < %10',
    category: 'FINANCE',
    condition: { field: 'profit_margin', operator: '<', value: 10 },
  },
  sameCustomer: {
    label: 'Aynı müşteriden 2 saatte 2+ sipariş',
    category: 'SHIPPING',
    condition: { field: 'same_customer_orders_2h', operator: '>=', value: 2 },
  },
};

export const ACTION_PRESETS: Record<string, { label: string; action: Action }> =
  {
    hold: { label: 'Faturayı durdur', action: { type: 'HOLD_INVOICE' } },
    flag: {
      label: 'İstisna kuyruğuna al',
      action: { type: 'FLAG_EXCEPTION', note: 'Kural tetiklendi' },
    },
  };

const OP_TEXT: Record<Operator, string> = {
  '<': '<',
  '<=': '≤',
  '>': '>',
  '>=': '≥',
  '==': '=',
  '!=': '≠',
};
const FIELD_TEXT: Record<string, string> = {
  profit_margin: 'Net kâr marjı (%)',
  net_profit: 'Net kâr',
  order_total: 'Sipariş tutarı',
  same_customer_orders_2h: 'Aynı müşteri, 2 saatte sipariş',
  desi: 'Desi',
  atp_stock: 'Satılabilir stok',
  channel: 'Kanal',
};

export const describeCondition = (c: Condition) =>
  `${FIELD_TEXT[c.field] ?? c.field} ${OP_TEXT[c.operator]} ${String(c.value)}`;

export const isSupportedAction = (a: Pick<Action, 'type'>): boolean =>
  a.type === 'FLAG_EXCEPTION' ||
  a.type === 'HOLD_INVOICE' ||
  a.type === 'SET_CARRIER' ||
  a.type === 'RAISE_PRICE_PERCENT' ||
  a.type === 'ADD_TITLE_SUFFIX';

export function applyResultMessage(r: ApplyResult): string {
  return `${r.rules} kural, ${r.orders} sipariş: ${r.flagged} işaretlendi, ${r.held} fatura durduruldu, ${r.carriersSuggested} kargo önerisi, ${r.priceSuggestions} fiyat önerisi, ${r.titleSuffixAdded} başlık eki eklendi, ${r.titleSuffixRemoved} kaldırıldı, ${r.alreadyFlagged} zaten işaretli, ${r.skippedByLog} atlandı, ${r.unsupportedActions} desteklenmeyen aksiyon.`;
}

export function describeAction(a: Action): string {
  switch (a.type) {
    case 'HOLD_INVOICE':
      return 'Faturayı durdur';
    case 'FLAG_EXCEPTION':
      return `İstisna kuyruğuna al${typeof a.note === 'string' ? `: ${a.note}` : ''}`;
    case 'SET_CARRIER':
      return `Kargo öner: ${String(a.carrier)}`;
    case 'RAISE_PRICE_PERCENT':
      return `Fiyatı %${String(a.value)} artır`;
    case 'ADD_TITLE_SUFFIX':
      return `Başlığa "${String(a.value)}" ekle`;
    default:
      return a.type;
  }
}
