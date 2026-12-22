import { Controller, Get, Query } from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { ListChannelBuyboxQuery } from './channel-buybox.dto.js';
import { ChannelBuyboxService, READ } from './channel-buybox.service.js';

@Controller('channel-buybox')
export class ChannelBuyboxController {
  constructor(private readonly buybox: ChannelBuyboxService) {}

  @Get()
  @RequirePermissions(READ)
  list(@CurrentUser() user: AuthUser, @Query() query: ListChannelBuyboxQuery) {
    return this.buybox.list(user, query);
  }
}
