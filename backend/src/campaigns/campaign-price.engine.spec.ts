import { UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  calculateCampaignAmount,
  rangesOverlap,
} from './campaign-price.engine.js';

describe('calculateCampaignAmount', () => {
  it('computes percentage discount with half-up 2-decimal rounding', () => {
    const price = calculateCampaignAmount('199.99', 'percentage', '15');
    expect(price.toFixed(2)).toBe('169.99');
  });

  it('computes fixed_amount discount', () => {
    const price = calculateCampaignAmount('250.00', 'fixed_amount', '35.50');
    expect(price.toFixed(2)).toBe('214.50');
  });

  it('computes fixed_price discount', () => {
    const price = calculateCampaignAmount('500.00', 'fixed_price', '399.90');
    expect(price.toFixed(2)).toBe('399.90');
  });

  it('rejects percentage above 95%', () => {
    expect(() =>
      calculateCampaignAmount('100.00', 'percentage', '96'),
    ).toThrow(UnprocessableEntityException);
  });

  it('rejects fixed_amount that drops price below 0.01', () => {
    expect(() =>
      calculateCampaignAmount('50.00', 'fixed_amount', '50.00'),
    ).toThrow(UnprocessableEntityException);
  });

  it('rejects fixed_price greater than or equal to original price', () => {
    expect(() =>
      calculateCampaignAmount('100.00', 'fixed_price', '100.00'),
    ).toThrow(UnprocessableEntityException);
    expect(() =>
      calculateCampaignAmount('100.00', 'fixed_price', '120.00'),
    ).toThrow(UnprocessableEntityException);
  });

  it('rejects zero or negative discount value', () => {
    expect(() =>
      calculateCampaignAmount('100.00', 'percentage', '0'),
    ).toThrow(UnprocessableEntityException);
    expect(() =>
      calculateCampaignAmount('100.00', 'fixed_amount', '-10'),
    ).toThrow(UnprocessableEntityException);
  });
});

describe('rangesOverlap', () => {
  const t = (h: number) => new Date(`2026-12-12T${String(h).padStart(2, '0')}:00:00Z`);

  it('detects overlapping intervals', () => {
    expect(rangesOverlap(t(10), t(14), t(12), t(16))).toBe(true);
    expect(rangesOverlap(t(10), t(16), t(12), t(14))).toBe(true);
  });

  it('allows back-to-back touching intervals', () => {
    expect(rangesOverlap(t(10), t(12), t(12), t(14))).toBe(false);
    expect(rangesOverlap(t(12), t(14), t(10), t(12))).toBe(false);
  });
});
