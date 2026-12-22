import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const CHANNEL_BUYBOX_STATUSES = ['WON', 'LOST', 'UNKNOWN'] as const;

export type ChannelBuyboxStatus = (typeof CHANNEL_BUYBOX_STATUSES)[number];

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

const optionalInt = ({ value }: { value: unknown }) => {
  if (value === '' || value === null || value === undefined) return undefined;
  return Number(value);
};

export class ListChannelBuyboxQuery {
  @IsOptional()
  @Transform(optionalInt)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Transform(optionalInt)
  @IsInt()
  @Min(1)
  @Max(100)
  per_page: number = 20;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(CHANNEL_BUYBOX_STATUSES)
  status?: ChannelBuyboxStatus;
}
