import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  AMOUNT_PATTERN,
  CHANNEL_PATTERN,
  CURRENCIES,
  DESI_PATTERN,
  PCT_PATTERN,
} from '../catalog/pricing.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Validates when the key is present (rejects explicit `null` on non-nullable fields). */
const IfDefined = () => ValidateIf((_, v) => v !== undefined);

const AMOUNT_MSG =
  'Tutar en çok 2 ondalık basamaklı ve noktalı olmalı (ör. 199.90)';
const DESI_MSG =
  'Desi 0 ile 999999.99 arasında, en çok 2 ondalık basamaklı olmalı (ör. 30.00)';
const PCT_MSG =
  'Oran 0 ile 100 arasında, en çok 2 ondalık basamaklı olmalı (ör. 15.50)';
const CHANNEL_MSG = 'Geçersiz kanal kodu';

export class ShippingBracketDto {
  @IsString()
  @Matches(DESI_PATTERN, { message: DESI_MSG })
  maxDesi: string;

  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  amount: string;
}

export class ListCostProfilesQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel?: string;
}

export class EffectiveCostProfileQuery {
  @IsUUID()
  company_id: string;

  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel: string;

  @IsOptional()
  @IsDateString()
  as_of?: string;
}

export class CreateCostProfileDto {
  @IsUUID()
  companyId: string;

  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel: string;

  @IfDefined()
  @IsIn(CURRENCIES)
  currency?: string;

  @IfDefined()
  @IsDateString()
  validFrom?: string;

  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  commissionPct: string;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  paymentCommissionPct?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  transactionFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  lowAmountThreshold?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  lowAmountSurcharge?: string;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  returnRatePct?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  returnShippingFee?: string | null;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  penaltyRatePct?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  penaltyFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  packagingFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  storageFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  adShare?: string;

  @IfDefined()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ShippingBracketDto)
  shippingBrackets?: ShippingBracketDto[];
}

export class UpdateCostProfileDto {
  @IfDefined()
  @IsIn(CURRENCIES)
  currency?: string;

  @IfDefined()
  @IsDateString()
  validFrom?: string;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  commissionPct?: string;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  paymentCommissionPct?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  transactionFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  lowAmountThreshold?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  lowAmountSurcharge?: string;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  returnRatePct?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  returnShippingFee?: string | null;

  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  penaltyRatePct?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  penaltyFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  packagingFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  storageFee?: string;

  @IfDefined()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  adShare?: string;

  @IfDefined()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ShippingBracketDto)
  shippingBrackets?: ShippingBracketDto[];
}

export class ListCategoryCommissionsQuery {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel?: string;

  @IsOptional()
  @IsUUID()
  category_id?: string;
}

export class CreateCategoryCommissionDto {
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel: string;

  @IsUUID()
  categoryId: string;

  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  rate: string;

  @IfDefined()
  @IsDateString()
  validFrom?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsDateString()
  validTo?: string | null;
}

export class UpdateCategoryCommissionDto {
  @IfDefined()
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  rate?: string;

  @IfDefined()
  @IsDateString()
  validFrom?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsDateString()
  validTo?: string | null;
}

export class ListListingOverridesQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @IsUUID()
  variant_id?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel?: string;
}

export class UpsertListingOverrideDto {
  @IsUUID()
  variantId: string;

  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel: string;

  @IfDefined()
  @IsIn(CURRENCIES)
  currency?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  commissionPct?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(PCT_PATTERN, { message: PCT_MSG })
  paymentCommissionPct?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  transactionFee?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  shipping?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  lowAmountSurcharge?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  expectedReturn?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  expectedPenalty?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  packaging?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  storage?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  adShare?: string | null;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class ProductProfitQuery {
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel: string;

  @IsOptional()
  @IsDateString()
  as_of?: string;

  @IsOptional()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MSG })
  sale_price?: string;
}

export class ProfitReportQuery {
  @Matches(DAY_PATTERN, { message: 'Tarih YYYY-AA-GG biçiminde olmalı' })
  from: string;

  @Matches(DAY_PATTERN, { message: 'Tarih YYYY-AA-GG biçiminde olmalı' })
  to: string;

  @IsOptional()
  @IsIn(['day', 'channel', 'product'])
  group_by: 'day' | 'channel' | 'product' = 'product';

  @IsOptional()
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: CHANNEL_MSG })
  channel?: string;
}
