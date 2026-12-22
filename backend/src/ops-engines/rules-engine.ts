/**
 * PH2-02: no-code rules engine core. Pure: it decides which rules match which facts and which
 * actions would run; applying actions is the caller's job, so a dry run is the same code path
 * minus the writes.
 */

export type Operator = '<' | '<=' | '>' | '>=' | '==' | '!=';

export interface Condition {
  field: string;
  operator: Operator;
  value: number | string | boolean;
}

export interface Action {
  type:
    | 'HOLD_INVOICE'
    | 'FLAG_EXCEPTION'
    | 'SET_CARRIER'
    | 'RAISE_PRICE_PERCENT'
    | 'ADD_TITLE_SUFFIX';
  [key: string]: unknown;
}

export interface EngineRule {
  id: string;
  name: string;
  category: 'ORDER' | 'SHIPPING' | 'CATALOG' | 'FINANCE';
  isActive: boolean;
  priority: number;
  /** When set, the rule only applies to entities of this company. */
  companyId?: string | null;
  conditions: Condition[];
  actions: Action[];
}

export type Facts = Record<
  string,
  number | string | boolean | null | undefined
>;

const OPS: Record<Operator, (a: never, b: never) => boolean> = {
  '<': (a: number, b: number) => a < b,
  '<=': (a: number, b: number) => a <= b,
  '>': (a: number, b: number) => a > b,
  '>=': (a: number, b: number) => a >= b,
  '==': (a: unknown, b: unknown) => a === b,
  '!=': (a: unknown, b: unknown) => a !== b,
} as never;

const ACTION_TYPES = new Set([
  'HOLD_INVOICE',
  'FLAG_EXCEPTION',
  'SET_CARRIER',
  'RAISE_PRICE_PERCENT',
  'ADD_TITLE_SUFFIX',
]);

/** A fact that is missing or null never matches: unknown data must not trigger an action. */
export function conditionMatches(c: Condition, facts: Facts): boolean {
  const actual = facts[c.field];
  if (actual === null || actual === undefined) return false;
  const numeric = c.operator !== '==' && c.operator !== '!=';
  if (numeric && (typeof actual !== 'number' || typeof c.value !== 'number'))
    return false;
  return (OPS[c.operator] as (a: unknown, b: unknown) => boolean)(
    actual,
    c.value,
  );
}

export function ruleMatches(rule: EngineRule, facts: Facts): boolean {
  return (
    rule.conditions.length > 0 &&
    rule.conditions.every((c) => conditionMatches(c, facts))
  );
}

export interface RuleHit {
  ruleId: string;
  ruleName: string;
  actions: Action[];
}

/** Active rules of the category (and company, when scoped), by priority (low number first), then name. */
export function evaluate(
  rules: EngineRule[],
  facts: Facts,
  category?: EngineRule['category'],
  companyId?: string,
): RuleHit[] {
  return rules
    .filter(
      (r) =>
        r.isActive &&
        (!category || r.category === category) &&
        (!r.companyId ||
          (companyId !== undefined && r.companyId === companyId)),
    )
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
    .filter((r) => ruleMatches(r, facts))
    .map((r) => ({ ruleId: r.id, ruleName: r.name, actions: r.actions }));
}

export function describeAction(a: Action): string {
  switch (a.type) {
    case 'HOLD_INVOICE':
      return 'Faturayı durdur';
    case 'FLAG_EXCEPTION':
      return `İstisna kuyruğuna al${typeof a.note === 'string' ? `: ${a.note}` : ''}`;
    case 'SET_CARRIER':
      return `Kargoyu ${String(a.carrier)} yap`;
    case 'RAISE_PRICE_PERCENT':
      return `Fiyatı %${String(a.value)} artır`;
    case 'ADD_TITLE_SUFFIX':
      return `Başlığa "${String(a.value)}" ekle`;
  }
}

/** Validates a rule payload from the API. Returns the first problem, or null when valid. */
export function validateRuleShape(
  conditions: unknown,
  actions: unknown,
): string | null {
  if (
    !Array.isArray(conditions) ||
    conditions.length === 0 ||
    conditions.length > 10
  )
    return 'conditions: 1-10 koşul gerekli';
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > 10)
    return 'actions: 1-10 aksiyon gerekli';
  for (const c of conditions as Partial<Condition>[]) {
    if (!c || typeof c.field !== 'string' || !/^[a-z_0-9]{1,40}$/.test(c.field))
      return 'condition.field geçersiz';
    if (!c.operator || !(c.operator in OPS))
      return 'condition.operator geçersiz';
    if (!['number', 'string', 'boolean'].includes(typeof c.value))
      return 'condition.value geçersiz';
  }
  for (const a of actions as Partial<Action>[]) {
    if (!a || typeof a.type !== 'string' || !ACTION_TYPES.has(a.type))
      return 'action.type geçersiz';
  }
  return null;
}

export interface DryRunLine {
  entityId: string;
  entityLabel: string;
  ruleId: string;
  ruleName: string;
  action: string;
}

/** Dry run over many entities: what would happen, nothing is written. */
export function simulate(
  rules: EngineRule[],
  entities: { id: string; label: string; companyId?: string; facts: Facts }[],
  category?: EngineRule['category'],
): DryRunLine[] {
  const out: DryRunLine[] = [];
  for (const e of entities) {
    for (const hit of evaluate(rules, e.facts, category, e.companyId)) {
      for (const a of hit.actions)
        out.push({
          entityId: e.id,
          entityLabel: e.label,
          ruleId: hit.ruleId,
          ruleName: hit.ruleName,
          action: describeAction(a),
        });
    }
  }
  return out;
}
