import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  CAMPAIGN_STATUSES,
  DISCOUNT_TYPES,
  type CampaignStatus,
  type DiscountType,
} from './campaign-price.engine.js';

const CHANNEL_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export class CreateCampaignDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_RE, {
    message: 'Kanal adı yalnızca küçük harf, rakam ve tire içerebilir',
  })
  channel!: string;

  @IsIn(DISCOUNT_TYPES)
  discountType!: DiscountType;

  @IsNumberString()
  discountValue!: string;

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  endsAt!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  variantIds!: string[];
}

export class ListCampaignsQuery {
  @IsOptional()
  @IsIn(CAMPAIGN_STATUSES)
  status?: CampaignStatus;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(CHANNEL_RE)
  channel?: string;
}

export class ReconcileCampaignsDto {
  /** Optional ISO timestamp override for deterministic testing; defaults to now. */
  @IsOptional()
  @IsDateString()
  asOf?: string;
}
