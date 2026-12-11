import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { CarriersService } from './carriers.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

class TrackQuery {
  @IsUUID('4')
  carrierAccountId!: string;
}

@Controller()
export class CarriersController {
  constructor(private readonly carriers: CarriersService) {}

  @Get('carriers')
  @RequirePermissions('orders:read')
  definitions() {
    return this.carriers.definitions();
  }

  @Get('companies/:companyId/carrier-accounts')
  @RequirePermissions('orders:read')
  accounts(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
  ) {
    return this.carriers.accounts(user, companyId);
  }

  @Get('orders/:id/shipment-tracking')
  @RequirePermissions('orders:read')
  track(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Query() q: TrackQuery,
  ) {
    return this.carriers.trackOrder(user, id, q.carrierAccountId);
  }
}
