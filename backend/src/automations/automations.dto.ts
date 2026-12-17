import { Transform } from 'class-transformer';
import {
  IsBoolean,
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
  NotEquals,
} from 'class-validator';
import { CHANNEL_PATTERN, LIST_CHANNEL } from '../catalog/pricing.js';
import { PERCENT_PATTERN, type StockOperator } from './rule-math.js';

export const SUGGESTION_STATUSES = [
  'pending',
  'applied',
  'rejected',
  'stale',
] as const;

export class CreateRuleDto {
  @IsUUID()
  companyId!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  name!: string;

  /** A sales channel; the list price is the base and cannot be a target. */
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_PATTERN)
  @NotEquals(LIST_CHANNEL)
  channel!: string;

  @IsIn(['lte', 'gte'])
  stockOperator!: StockOperator;

  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stockThreshold!: number;

  /** Percent on the list price, -50 … 100. */
  @IsString()
  @Matches(PERCENT_PATTERN)
  percent!: string;
}

export class SetRuleActiveDto {
  @IsBoolean()
  isActive!: boolean;
}

export class ListRulesQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;
}

export class ListSuggestionsQuery extends ListRulesQuery {
  @IsOptional()
  @IsIn(SUGGESTION_STATUSES)
  status?: (typeof SUGGESTION_STATUSES)[number];
}
