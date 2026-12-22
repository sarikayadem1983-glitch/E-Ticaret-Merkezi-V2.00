import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { CreateRuleEngineRuleDto } from './rule-engine.dto.js';
import { READ, RuleEngineService, WRITE } from './rule-engine.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** PH2: no-code rules (IF conditions THEN actions). `simulate` is declared before `:id`. */
@Controller('rules')
export class RuleEngineController {
  constructor(private readonly rules: RuleEngineService) {}

  @Get()
  @RequirePermissions(READ)
  list() {
    return this.rules.list();
  }

  @Post('simulate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(READ)
  simulate(@CurrentUser() user: AuthUser) {
    return this.rules.simulate(user);
  }

  @Post('apply')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  apply(@CurrentUser() user: AuthUser) {
    return this.rules.apply(user);
  }

  @Post()
  @RequirePermissions(WRITE)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRuleEngineRuleDto) {
    return this.rules.create(user, dto);
  }

  @Patch(':id/toggle')
  @RequirePermissions(WRITE)
  toggle(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.rules.toggle(user, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(WRITE)
  async remove(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    await this.rules.remove(user, id);
  }
}
