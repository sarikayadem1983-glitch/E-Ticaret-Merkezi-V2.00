import { describe, expect, it } from 'vitest';
import { EXCEPTION_LABEL, exceptionBadge, timeLeft } from './order-exceptions';

const NOW = new Date('2026-12-20T12:00:00Z').getTime();
const at = (m: number) => new Date(NOW + m * 60_000).toISOString();

describe('timeLeft', () => {
  it('formats minutes and hours left', () => {
    expect(timeLeft(at(35), NOW)).toBe('35 dk');
    expect(timeLeft(at(130), NOW)).toBe('2 sa 10 dk');
  });
  it('marks late orders and handles a missing deadline', () => {
    expect(timeLeft(at(-45), NOW)).toBe('45 dk gecikti');
    expect(timeLeft(at(-90), NOW)).toBe('1 sa 30 dk gecikti');
    expect(timeLeft(at(-47 * 60), NOW)).toBe('47 sa 0 dk gecikti');
    expect(timeLeft(at(-388 * 60 - 42), NOW)).toBe('16 gün gecikti');
    expect(timeLeft(null, NOW)).toBe('—');
  });
});

describe('EXCEPTION_LABEL', () => {
  it('has a Turkish label for every exception type the backend sends', () => {
    expect(Object.keys(EXCEPTION_LABEL).sort()).toEqual([
      'LOSS_ORDER',
      'MISSING_ADDRESS',
      'RULE_FLAG',
      'SLA_CRITICAL',
      'STOCK_CONFLICT',
    ]);
    expect(EXCEPTION_LABEL.RULE_FLAG.text).toBe('Kural uyarısı');
  });

  it('handles unknown or prototype exception keys safely without crashing', () => {
    expect(exceptionBadge('RULE_FLAG')).toEqual(EXCEPTION_LABEL.RULE_FLAG);
    expect(exceptionBadge('FUTURE_TYPE')).toEqual({
      text: 'FUTURE_TYPE',
      tone: 'bg-slate-100 text-slate-700',
    });
    expect(exceptionBadge('constructor')).toEqual({
      text: 'constructor',
      tone: 'bg-slate-100 text-slate-700',
    });
    expect(exceptionBadge('')).toEqual({
      text: 'Uyarı',
      tone: 'bg-slate-100 text-slate-700',
    });
  });
});
