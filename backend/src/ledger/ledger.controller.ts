import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { CreateLedgerEntryDto } from './ledger.dto.js';
import { LedgerService, MANAGE } from './ledger.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** Manual income/expense lines. No accounting system is called. */
@Controller('ledger')
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  @RequirePermissions(MANAGE)
  list() {
    return this.ledger.list();
  }

  @Post()
  @RequirePermissions(MANAGE)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateLedgerEntryDto) {
    return this.ledger.create(user, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(MANAGE)
  async remove(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    await this.ledger.remove(user, id);
  }
}
