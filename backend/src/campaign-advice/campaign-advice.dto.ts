import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CampaignAdviceQuery {
  /** One campaign; without it the most recent started campaigns are advised. */
  @IsOptional()
  @IsUUID()
  campaign_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit: number = 5;
}
