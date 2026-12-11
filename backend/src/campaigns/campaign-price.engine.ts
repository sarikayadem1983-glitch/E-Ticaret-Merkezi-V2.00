import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

export const DISCOUNT_TYPES = [
  'percentage',
  'fixed_amount',
  'fixed_price',
] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const CAMPAIGN_STATUSES = [
  'scheduled',
  'active',
  'ended',
  'cancelled',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

const ZERO = new Prisma.Decimal(0);
const MIN_PRICE = new Prisma.Decimal('0.01');
const MAX_PERCENTAGE = new Prisma.Decimal(95);
const HUNDRED = new Prisma.Decimal(100);

/**
 * Pure Decimal campaign price calculation.
 * Guarantees campaignAmount >= 0.01 and strictly less than originalAmount.
 */
export function calculateCampaignAmount(
  originalAmount: Prisma.Decimal | string | number,
  discountType: DiscountType,
  discountValue: Prisma.Decimal | string | number,
): Prisma.Decimal {
  const original = new Prisma.Decimal(originalAmount);
  const value = new Prisma.Decimal(discountValue);

  if (original.lt(MIN_PRICE)) {
    throw new UnprocessableEntityException({
      code: 'INVALID_ORIGINAL_PRICE',
      message: 'Mevcut varyant fiyatı 0.01 TL veya üzerinde olmalıdır',
    });
  }
  if (value.lte(ZERO)) {
    throw new UnprocessableEntityException({
      code: 'INVALID_DISCOUNT_VALUE',
      message: 'İndirim değeri sıfırdan büyük olmalıdır',
    });
  }

  let result: Prisma.Decimal;
  if (discountType === 'percentage') {
    if (value.gt(MAX_PERCENTAGE)) {
      throw new UnprocessableEntityException({
        code: 'DISCOUNT_PERCENTAGE_TOO_HIGH',
        message: 'Yüzde indirim en fazla %95 olabilir',
      });
    }
    const factor = HUNDRED.minus(value).div(HUNDRED);
    result = original.mul(factor).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  } else if (discountType === 'fixed_amount') {
    result = original.minus(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  } else {
    result = value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  }

  if (result.lt(MIN_PRICE)) {
    throw new UnprocessableEntityException({
      code: 'CAMPAIGN_PRICE_TOO_LOW',
      message: 'Kampanya fiyatı en az 0.01 TL olmalıdır',
    });
  }
  if (result.gte(original)) {
    throw new UnprocessableEntityException({
      code: 'CAMPAIGN_PRICE_NOT_LOWER',
      message: 'Kampanya fiyatı mevcut fiyattan düşük olmalıdır',
    });
  }

  return result;
}

/** Half-open interval overlap check: [aStart, aEnd) ∩ [bStart, bEnd) ≠ ∅. */
export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}
