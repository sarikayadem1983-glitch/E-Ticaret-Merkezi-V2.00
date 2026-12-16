import {
  Body,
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
import { IsUUID } from 'class-validator';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import {
  ImportJobsService,
  StartImportJobDto,
  StartUrlImportJobDto,
} from './import-jobs.service.js';

class ListImportJobsQuery {
  @IsUUID()
  company_id: string;
}

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** IMP-02: queued product import (up to 10.000 rows), progress and error report. */
@Controller('imports/products/jobs')
export class ImportJobsController {
  constructor(private readonly jobs: ImportJobsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  start(@CurrentUser() user: AuthUser, @Body() dto: StartImportJobDto) {
    return this.jobs.start(user, dto);
  }

  @Post('from-url')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  startFromUrl(
    @CurrentUser() user: AuthUser,
    @Body() dto: StartUrlImportJobDto,
  ) {
    return this.jobs.startFromUrl(user, dto);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('products:write')
  list(@CurrentUser() user: AuthUser, @Query() q: ListImportJobsQuery) {
    return this.jobs.list(user, q.company_id);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('products:write')
  get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.jobs.get(user, id);
  }

  @Get(':id/errors')
  @RequirePermissions('products:write')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="ice-aktarma-hatalari.csv"',
  )
  errors(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.jobs.errorReport(user, id);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  retry(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.jobs.retry(user, id);
  }
}
