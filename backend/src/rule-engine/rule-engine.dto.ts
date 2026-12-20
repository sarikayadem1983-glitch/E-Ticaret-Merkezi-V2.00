import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const RULE_CATEGORIES = [
  'ORDER',
  'SHIPPING',
  'CATALOG',
  'FINANCE',
] as const;
export type RuleCategory = (typeof RULE_CATEGORIES)[number];

export class CreateRuleEngineRuleDto {
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  name!: string;

  @IsIn(RULE_CATEGORIES)
  category!: RuleCategory;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  priority?: number;

  /** Validated by validateRuleShape: field, operator, value. */
  conditions!: unknown;

  /** Validated by validateRuleShape: a known action type each. */
  actions!: unknown;

  @IsOptional()
  @IsUUID()
  companyId?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
