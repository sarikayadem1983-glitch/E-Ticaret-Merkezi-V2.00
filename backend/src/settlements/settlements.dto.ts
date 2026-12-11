import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  RECONCILIATION_STATUSES,
  type ReconciliationStatus,
} from './reconciliation.engine.js';
import {
  SETTLEMENT_CHANNELS,
  SETTLEMENT_TRANSACTION_TYPES,
  type SettlementChannel,
  type SettlementTransactionType,
} from './settlement-fetcher.js';

export class SyncSettlementsDto {
  @IsIn(SETTLEMENT_CHANNELS)
  channel!: SettlementChannel;

  @IsUUID('4')
  channelAccountId!: string;

  @IsDateString()
  startDate!: string;

  @IsDateString()
  endDate!: string;
}

export class ImportSettlementItemDto {
  @IsString()
  @MaxLength(120)
  externalSettlementId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  externalOrderNo?: string;

  @IsIn(SETTLEMENT_TRANSACTION_TYPES)
  transactionType!: SettlementTransactionType;

  @IsNumberString()
  grossAmount!: string;

  @IsOptional()
  @IsNumberString()
  commissionAmount?: string;

  @IsOptional()
  @IsNumberString()
  deductionAmount?: string;

  @IsNumberString()
  netAmount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @IsDateString()
  settledAt!: string;
}

export class ImportSettlementsDto {
  @IsIn(SETTLEMENT_CHANNELS)
  channel!: SettlementChannel;

  @IsOptional()
  @IsUUID('4')
  channelAccountId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ImportSettlementItemDto)
  items!: ImportSettlementItemDto[];
}

export class ListSettlementsQuery {
  @IsOptional()
  @IsIn(SETTLEMENT_CHANNELS)
  channel?: SettlementChannel;

  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unmatchedOnly?: boolean;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class ReconciliationQuery {
  @IsOptional()
  @IsIn(SETTLEMENT_CHANNELS)
  channel?: SettlementChannel;

  @IsOptional()
  @IsIn(RECONCILIATION_STATUSES)
  status?: ReconciliationStatus;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  onlyDiscrepancies?: boolean;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
