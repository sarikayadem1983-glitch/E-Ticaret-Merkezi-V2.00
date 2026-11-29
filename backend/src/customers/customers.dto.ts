import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class ListCustomersQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  // Each row is decrypted to build its mask: smaller pages than other lists.
  @Max(50)
  per_page: number = 20;

  @IsOptional()
  @IsUUID()
  company_id?: string;

  /** Marketplace customer id prefix only: personal data is never searchable. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{1,100}$/)
  search?: string;
}

export class GetCustomerQuery {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  reveal: boolean = false;
}
