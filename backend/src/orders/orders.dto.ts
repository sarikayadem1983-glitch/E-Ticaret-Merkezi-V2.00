import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  IsBoolean,
  IsEmail,
  IsObject,
  Length,
} from 'class-validator';
import { AMOUNT_PATTERN, CURRENCIES } from '../catalog/pricing.js';
import { ORDER_STATUSES, type OrderStatus } from './order-status.js';

const AMOUNT_MESSAGE =
  'Tutar en çok 2 ondalık basamaklı ve noktalı olmalı (ör. 199.90)';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** PH2-03: exception queue paging. */
export class ExceptionsQuery {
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
  @IsUUID()
  company_id?: string;
}

/** page/per_page like the other list endpoints. Query names are snake_case. */
export class ListOrdersQuery {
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
  @IsUUID()
  company_id?: string;

  /** CRM-02: one customer's order history. */
  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: OrderStatus;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  @MaxLength(50)
  channel?: string;

  /** Order date range, inclusive, Istanbul days (YYYY-MM-DD). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  date_from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  date_to?: string;

  /** Marketplace order number (prefix match). */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class OrderItemInputDto {
  @IsUUID()
  variantId: string;

  @IsInt()
  @Min(1)
  @Max(100000)
  quantity: number;

  /** VAT-inclusive unit price, decimal string (never a JSON number). */
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MESSAGE })
  unitPrice: string;

  @IsOptional()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MESSAGE })
  discount?: string;
}

/** ORD-04: who called. Personal data: stored encrypted on the customer only. */
export class ManualCustomerDto {
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  firstName: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  lastName?: string;

  @Transform(trim)
  @IsString()
  @Length(5, 30)
  phone: string;

  @IsOptional()
  @IsEmail()
  @Length(3, 254)
  email?: string;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  address?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  city?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  district?: string;
}

/** A manual order (channel "manual"). Marketplace orders come from INT-TY-03. */
export class CreateOrderDto {
  @IsUUID()
  companyId: string;

  @IsIn(CURRENCIES)
  currency: string;

  @IsOptional()
  @IsDateString({ strict: true })
  orderedAt?: string;

  @IsOptional()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MESSAGE })
  discountTotal?: string;

  @IsOptional()
  @IsString()
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_MESSAGE })
  shippingTotal?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ManualCustomerDto)
  customer?: ManualCustomerDto;

  /** Reserves every line in the default warehouse; a shortage rejects the order. */
  @IsOptional()
  @IsBoolean()
  reserveStock?: boolean;
}

export class ChangeStatusDto {
  @IsIn(ORDER_STATUSES)
  status: OrderStatus;
}

/** PH2: orders the user sends to the packing desk in one click (max 100). */
export class BulkSendToPackDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  orderIds!: string[];
}

export class LinkOrderItemDto {
  @IsUUID()
  variantId!: string;
}

export class AutoLinkOrderItemsDto {
  @IsUUID()
  company_id!: string;

  @IsOptional()
  @IsBoolean()
  dry_run?: boolean;
}
