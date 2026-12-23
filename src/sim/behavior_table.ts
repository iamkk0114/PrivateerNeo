import type { BehaviorRule } from './types.ts';

export type BehaviorFacts = Record<string, number | boolean>;

function readOperand(token: string, facts: BehaviorFacts): number {
  const literal = Number(token);
  if (!Number.isNaN(literal)) return literal;
  if (!(token in facts)) throw new Error(`行為表：不認得的條件 "${token}"`);
  return Number(facts[token]);
}

/** 支援「事實名稱」或「A 比較子 B」兩種寫法，例如 player_has_cargo、greed > 0.7 */
export function evaluateCondition(condition: string, facts: BehaviorFacts): boolean {
  const m = condition.trim().match(/^(\S+)\s*(>=|<=|==|>|<)\s*(\S+)$/);
  if (!m) return readOperand(condition.trim(), facts) !== 0;
  const a = readOperand(m[1], facts);
  const b = readOperand(m[3], facts);
  switch (m[2]) {
    case '>=':
      return a >= b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '<':
      return a < b;
    default:
      return a === b;
  }
}

/** 由上往下找第一個成立的規則，回傳要做的動作與該規則（供讀取附加參數） */
export function pickBehavior(
  rules: BehaviorRule[],
  facts: BehaviorFacts,
): { action: string; rule: BehaviorRule } | null {
  for (const rule of rules) {
    if (rule.else !== undefined) return { action: rule.else, rule };
    if (rule.do !== undefined && (rule.if === undefined || evaluateCondition(rule.if, facts))) {
      return { action: rule.do, rule };
    }
  }
  return null;
}
