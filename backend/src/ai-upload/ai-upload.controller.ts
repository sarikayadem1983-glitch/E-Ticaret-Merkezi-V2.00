import {
  Body,
  Controller,
  Get,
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
import {
  ApplySuggestionDto,
  BulkEnrichDto,
  GenerateSuggestionDto,
  ListSuggestionsQuery,
  UsageQuery,
} from './ai-upload.dto.js';
import { AiUploadService } from './ai-upload.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller()
export class AiUploadController {
  constructor(private readonly aiUpload: AiUploadService) {}

  @Post('companies/:companyId/ai-upload/suggestions')
  @RequirePermissions('products:write')
  generate(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: GenerateSuggestionDto,
  ) {
    return this.aiUpload.generate(user, companyId, dto);
  }

  @Post('companies/:companyId/ai-upload/bulk-enrich')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  bulkEnrich(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: BulkEnrichDto,
  ) {
    return this.aiUpload.bulkEnrich(user, companyId, dto);
  }

  @Get('companies/:companyId/ai-upload/suggestions')
  @RequirePermissions('products:read')
  list(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() query: ListSuggestionsQuery,
  ) {
    return this.aiUpload.list(user, companyId, query);
  }

  @Get('ai-upload/usage')
  @RequirePermissions('products:read')
  usage(@Query() query: UsageQuery) {
    return this.aiUpload.getUsage(query.period);
  }

  @Post('ai-upload/suggestions/:id/apply')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  apply(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ApplySuggestionDto,
  ) {
    return this.aiUpload.apply(user, id, dto);
  }

  @Post('ai-upload/suggestions/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('products:write')
  reject(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.aiUpload.reject(user, id);
  }
}
