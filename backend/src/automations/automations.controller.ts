import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import {
  CreateRuleDto,
  ListRulesQuery,
  ListSuggestionsQuery,
  SetRuleActiveDto,
} from './automations.dto.js';
import { AutomationsService, READ, WRITE } from './automations.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller('automations')
export class AutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get('rules')
  @RequirePermissions(READ)
  listRules(@CurrentUser() user: AuthUser, @Query() q: ListRulesQuery) {
    return this.automations.listRules(user, q);
  }

  @Post('rules')
  @RequirePermissions(WRITE)
  createRule(@CurrentUser() user: AuthUser, @Body() dto: CreateRuleDto) {
    return this.automations.createRule(user, dto);
  }

  @Patch('rules/:id')
  @RequirePermissions(WRITE)
  setActive(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetRuleActiveDto,
  ) {
    return this.automations.setActive(user, id, dto.isActive);
  }

  @Post('rules/:id/evaluate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  evaluate(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.automations.evaluate(user, id);
  }

  @Get('suggestions')
  @RequirePermissions(READ)
  listSuggestions(
    @CurrentUser() user: AuthUser,
    @Query() q: ListSuggestionsQuery,
  ) {
    return this.automations.listSuggestions(user, q);
  }

  @Post('suggestions/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  approve(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.automations.approve(user, id);
  }

  @Post('suggestions/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  reject(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.automations.reject(user, id);
  }
}
