import { Transform, Type } from 'class-transformer';
import {
  AMOUNT_PATTERN,
  CHANNEL_PATTERN,
  CURRENCIES,
  DESI_PATTERN,
  VAT_RATES,
} from './pricing.js';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Empty strings from forms mean "not set". */
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;
export type ProductStatusValue = (typeof PRODUCT_STATUSES)[number];

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_MESSAGE =
  'Slug yalnızca küçük harf, rakam ve tek tire içerebilir (ör. erkek-giyim)';

/** page/per_page like GET /companies. Query names are snake_case. */
class PageQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  per_page: number = 20;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ListCatalogQuery extends PageQuery {}

export class CreateCategoryDto {
  @Transform(trim)
  @IsString()
  @Length(1, 150)
  name: string;

  @Transform(trim)
  @IsString()
  @MaxLength(160)
  @Matches(SLUG, { message: SLUG_MESSAGE })
  slug: string;

  /** null or omitted: a root category. */
  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

/** Omitted fields stay; `parentId: null` moves the category to the root. */
export class UpdateCategoryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 150)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  @Matches(SLUG, { message: SLUG_MESSAGE })
  slug?: string;

  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

export class BrandDto {
  @Transform(trim)
  @IsString()
  @Length(1, 150)
  name: string;
}

/** One axis value of a variant (CAT-03). */
export class VariantAttributeDto {
  @IsUUID()
  attributeId: string;

  @IsUUID()
  valueId: string;
}

const AMOUNT_MESSAGE =
  'Tutar en çok 2 ondalık basamaklı ve noktalı olmalı (ör. 199.90)';
const DESI_MESSAGE =
  'Desi 0 ile 999999.99 arasında, en çok 2 ondalık basamaklı olmalı (ör. 2.50)';

/** A price to set: amount as a decimal string, never a JSON number (CAT-05). */
export class SetPriceDto {
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MESSAGE })
  amount: string;

  @IsIn(CURRENCIES)
  currency: string;
}

export class PriceInputDto extends SetPriceDto {
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN, { message: 'Geçersiz kanal kodu' })
  channel: string;
}

export class CreateVariantDto {
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  sku: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(50)
  barcode?: string | null;

  /** Volumetric shipping weight in desi (NUMERIC(8,2)); null = 0 desi (PRF-01). */
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(DESI_PATTERN, { message: DESI_MESSAGE })
  desi?: string | null;

  /** At most one value per attribute (checked by the service: ATTRIBUTE_DUPLICATE). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => VariantAttributeDto)
  attributes?: VariantAttributeDto[];

  /** One price per channel (checked by the service: PRICE_CHANNEL_DUPLICATE). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PriceInputDto)
  prices?: PriceInputDto[];
}

export class UpdateVariantDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  sku?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(50)
  barcode?: string | null;

  /** Volumetric shipping weight in desi (NUMERIC(8,2)); null = 0 desi (PRF-01). */
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(DESI_PATTERN, { message: DESI_MESSAGE })
  desi?: string | null;

  /** At most one value per attribute (checked by the service: ATTRIBUTE_DUPLICATE). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => VariantAttributeDto)
  attributes?: VariantAttributeDto[];
}

export class CreateProductDto {
  @IsUUID()
  companyId: string;

  @Transform(trim)
  @IsString()
  @Length(1, 250)
  name: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusValue;

  /** KDV rate in percent as a string; null clears it. */
  @IsOptional()
  @IsIn(VAT_RATES)
  vatRate?: string | null;

  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @IsUUID()
  brandId?: string | null;

  /** Every product has at least one variant: the SKU always lives there. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants: CreateVariantDto[];
}

/** The company cannot change. `status: 'archived'` archives the product. */
export class UpdateProductDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 250)
  name?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusValue;

  /** KDV rate in percent as a string; null clears it. */
  @IsOptional()
  @IsIn(VAT_RATES)
  vatRate?: string | null;

  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @IsUUID()
  brandId?: string | null;
}

export class ListProductsQuery extends PageQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatusValue;

  @IsOptional()
  @IsUUID()
  category_id?: string;

  @IsOptional()
  @IsUUID()
  brand_id?: string;
}

// ---- attributes (CAT-03) ----

export class CreateAttributeDto {
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' ? v.trim() : v))
      : value,
  )
  @IsString({ each: true })
  @Length(1, 100, { each: true })
  values?: string[];
}

export class UpdateAttributeDto {
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name: string;
}

export class CreateAttributeValueDto {
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  value: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;
}

export class UpdateAttributeValueDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  value?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;
}

export class GenerateAxisDto {
  @IsUUID()
  attributeId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  valueIds: string[];
}

export class GenerateVariantsDto {
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  @Matches(/^\S+$/, { message: 'SKU öneki boşluk içeremez' })
  skuPrefix: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => GenerateAxisDto)
  axes: GenerateAxisDto[];
}
