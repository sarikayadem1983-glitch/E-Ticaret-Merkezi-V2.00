import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { GetCustomerQuery, ListCustomersQuery } from './customers.dto.js';
import {
  CUSTOMERS_PII,
  CUSTOMERS_READ,
  CustomersService,
} from './customers.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** CRM-01: masked customer views; personal data only with customers:pii (audited). */
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(CUSTOMERS_READ)
  list(@CurrentUser() user: AuthUser, @Query() q: ListCustomersQuery) {
    return this.customers.list(user, q);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(CUSTOMERS_READ)
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Query() q: GetCustomerQuery,
  ) {
    return this.customers.get(user, id, q.reveal);
  }

  @Post(':id/anonymize')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(CUSTOMERS_PII)
  anonymize(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.customers.anonymize(user, id);
  }
}
