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
import { AddSnapshotDto, CreateCompetitorDto } from './competitors.dto.js';
import { CompetitorsService, READ, WRITE } from './competitors.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** Manual competitor tracking: no marketplace is called, every figure is typed in by the member. */
@Controller('competitors')
export class CompetitorsController {
  constructor(private readonly competitors: CompetitorsService) {}

  @Get()
  @RequirePermissions(READ)
  list() {
    return this.competitors.list();
  }

  @Post()
  @RequirePermissions(WRITE)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCompetitorDto) {
    return this.competitors.create(user, dto);
  }

  @Post(':id/snapshots')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(WRITE)
  addSnapshot(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: AddSnapshotDto,
  ) {
    return this.competitors.addSnapshot(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(WRITE)
  async remove(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    await this.competitors.remove(user, id);
  }
}
