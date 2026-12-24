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
  Put,
  Query,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import {
  CreateCategoryCommissionDto,
  CreateCostProfileDto,
  EffectiveCostProfileQuery,
  ListCategoryCommissionsQuery,
  ListCostProfilesQuery,
  ListListingOverridesQuery,
  ProductProfitQuery,
  ProfitReportQuery,
  UpdateCategoryCommissionDto,
  UpdateCostProfileDto,
  UpsertListingOverrideDto,
} from './profit.dto.js';
import { ProfitService } from './profit.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller('profit')
export class ProfitController {
  constructor(private readonly profit: ProfitService) {}

  // ---- Cost Profiles ----

  @Get('cost-profiles')
  @RequirePermissions('products:read')
  listProfiles(
    @CurrentUser() user: AuthUser,
    @Query() query: ListCostProfilesQuery,
  ) {
    return this.profit.listProfiles(user, query);
  }

  @Get('cost-profiles/effective')
  @RequirePermissions('products:read')
  getEffectiveProfile(
    @CurrentUser() user: AuthUser,
    @Query() query: EffectiveCostProfileQuery,
  ) {
    return this.profit.getEffectiveProfile(user, query);
  }

  @Post('cost-profiles')
  @RequirePermissions('products:write')
  createProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCostProfileDto,
  ) {
    return this.profit.createProfile(user, dto);
  }

  @Patch('cost-profiles/:id')
  @RequirePermissions('products:write')
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateCostProfileDto,
  ) {
    return this.profit.updateProfile(user, id, dto);
  }

  @Delete('cost-profiles/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('products:write')
  deleteProfile(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.profit.deleteProfile(user, id);
  }

  // ---- Category Commissions ----

  @Get('category-commissions')
  @RequirePermissions('products:read')
  listCommissions(@Query() query: ListCategoryCommissionsQuery) {
    return this.profit.listCommissions(query);
  }

  @Post('category-commissions')
  @RequirePermissions('products:write', 'companies:all')
  createCommission(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCategoryCommissionDto,
  ) {
    return this.profit.createCommission(user, dto);
  }

  @Patch('category-commissions/:id')
  @RequirePermissions('products:write', 'companies:all')
  updateCommission(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateCategoryCommissionDto,
  ) {
    return this.profit.updateCommission(user, id, dto);
  }

  @Delete('category-commissions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('products:write', 'companies:all')
  deleteCommission(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    return this.profit.deleteCommission(user, id);
  }

  // ---- Listing Cost Overrides ----

  @Get('listing-overrides')
  @RequirePermissions('products:read')
  listOverrides(
    @CurrentUser() user: AuthUser,
    @Query() query: ListListingOverridesQuery,
  ) {
    return this.profit.listOverrides(user, query);
  }

  @Put('listing-overrides')
  @RequirePermissions('products:write')
  upsertOverride(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpsertListingOverrideDto,
  ) {
    return this.profit.upsertOverride(user, dto);
  }

  @Delete('listing-overrides/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('products:write')
  deleteOverride(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.profit.deleteOverride(user, id);
  }

  // ---- PRF-02: Profit Calculations & Report ----

  @Get('products/:variantId')
  @RequirePermissions('products:write')
  productProfit(
    @CurrentUser() user: AuthUser,
    @Param('variantId', uuid) variantId: string,
    @Query() query: ProductProfitQuery,
  ) {
    return this.profit.calculateProductProfit(user, variantId, query);
  }

  @Get('orders/:orderId')
  @RequirePermissions('orders:read', 'products:write')
  orderProfit(
    @CurrentUser() user: AuthUser,
    @Param('orderId', uuid) orderId: string,
  ) {
    return this.profit.calculateOrderProfitById(user, orderId);
  }

  /** PH2-03: stores net profit, margin and exception of the order (needs orders:read + products:write). */
  @Post('orders/:orderId/economics')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:read', 'products:write')
  recalculateEconomics(
    @CurrentUser() user: AuthUser,
    @Param('orderId', uuid) orderId: string,
  ) {
    return this.profit.recalculateEconomics(user, orderId);
  }

  /** Net profit for up to 50 least recently updated orders without it (orders:read + products:write). */
  @Post('economics/backfill')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:read', 'products:write')
  backfillEconomics(@CurrentUser() user: AuthUser) {
    return this.profit.backfillEconomics(user);
  }

  @Get('report')
  @RequirePermissions('orders:read', 'products:write')
  profitReport(
    @CurrentUser() user: AuthUser,
    @Query() query: ProfitReportQuery,
  ) {
    return this.profit.getProfitReport(user, query);
  }
}
