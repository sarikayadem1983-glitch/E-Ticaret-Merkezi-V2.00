import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_BYTES } from './ad-spend-csv.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ImportAdSpendDto {
  @IsString()
  @MaxLength(MAX_BYTES)
  csv!: string;

  /** Default true: nothing is written unless dryRun is explicitly false. */
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value !== false && value !== 'false',
  )
  @IsBoolean()
  dryRun: boolean = true;
}

export class ListAdSpendQuery {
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
  @Matches(DAY)
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @Matches(DAY)
  @IsISO8601({ strict: true })
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  channel?: string;

  @IsOptional()
  @IsUUID()
  campaign_id?: string;
}
