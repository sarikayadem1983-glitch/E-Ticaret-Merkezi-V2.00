import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  LEDGER_CATEGORIES,
  LEDGER_TYPES,
  MAX_AMOUNT,
  type LedgerCategory,
  type LedgerType,
} from './ledger-rules.js';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;

export class CreateLedgerEntryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  description!: string;

  @IsIn(LEDGER_TYPES)
  type!: LedgerType;

  @IsOptional()
  @IsIn(LEDGER_CATEGORIES)
  category?: LedgerCategory;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_AMOUNT)
  amount!: number;

  /** Optional order number the line refers to (free text). */
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(60)
  orderRef?: string;

  /** Defaults to today. */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  entryDate?: Date;
}
