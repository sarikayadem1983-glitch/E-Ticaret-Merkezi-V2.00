import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import {
  NOTIFICATION_TYPE_KEYS,
  type NotificationType,
} from './notification-types.js';

export class ListNotificationsQuery {
  @IsOptional()
  @IsIn(['true', 'false'])
  unread?: 'true' | 'false';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsUUID('4')
  cursor?: string;
}

export class UpdatePreferenceDto {
  @IsIn(NOTIFICATION_TYPE_KEYS)
  type!: NotificationType;

  @IsBoolean()
  email!: boolean;
}
