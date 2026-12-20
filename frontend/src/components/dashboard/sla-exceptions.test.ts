import { describe, expect, it } from 'vitest';
import { EXCEPTION_LABEL, timeLeft } from './sla-exceptions';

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
    expect(timeLeft(null, NOW)).toBe('—');
  });
});

describe('EXCEPTION_LABEL', () => {
  it('has a Turkish label for every exception type the backend sends', () => {
    expect(Object.keys(EXCEPTION_LABEL).sort()).toEqual([
      'LOSS_ORDER',
      'MISSING_ADDRESS',
      'SLA_CRITICAL',
      'STOCK_CONFLICT',
    ]);
  });
});
