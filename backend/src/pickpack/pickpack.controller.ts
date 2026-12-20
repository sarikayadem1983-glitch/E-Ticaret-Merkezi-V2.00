import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { PickPackService, READ, WRITE } from './pickpack.service.js';

export class QueueQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 30;
}

export class ScanDto {
  @IsUUID()
  orderId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  barcode!: string;
}

@Controller('pickpack')
export class PickPackController {
  constructor(private readonly pickpack: PickPackService) {}

  @Get('queue')
  @RequirePermissions(READ)
  queue(@CurrentUser() user: AuthUser, @Query() q: QueueQuery) {
    return this.pickpack.queue(user, q);
  }

  @Post('scan')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  scan(@CurrentUser() user: AuthUser, @Body() dto: ScanDto) {
    return this.pickpack.scan(user, dto);
  }
}
