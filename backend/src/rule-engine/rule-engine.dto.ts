import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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

  /** Shape checked by validateRuleShape: field, operator, value. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  conditions!: unknown[];

  /** Shape checked by validateRuleShape: a known action type each. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  actions!: unknown[];

  @IsOptional()
  @IsUUID()
  companyId?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
