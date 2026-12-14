import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AnyProduct,
  type AuthUser,
  CurrentUser,
  Products,
  Public,
  RequirePermissions,
} from '../auth/decorators.js';
import {
  CreateCheckoutDto,
  PortalCheckoutDto,
  TestPaymentDto,
} from './billing.dto.js';
import { BillingService } from './billing.service.js';
import { PortalBillingService } from './portal-billing.service.js';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

/**
 * SUB-03: Subscription checkout, lifecycle management, and signed payment webhooks.
 * Shared across PazarVision and FaturaKes Cloud.
 */
@Products('pazarvision', 'faturakes')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly portals: PortalBillingService,
  ) {}

  @Get('subscription')
  @RequirePermissions('users:manage')
  getSubscription() {
    return this.billing.getSubscription();
  }

  @Post('checkout')
  @RequirePermissions('users:manage')
  createCheckout(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCheckoutDto,
  ) {
    return this.billing.createCheckout(user, dto);
  }

  @Post('subscription/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:manage')
  cancelSubscription() {
    return this.billing.cancelAtPeriodEnd();
  }

  @AnyProduct()
  @Get('portals')
  @RequirePermissions('users:manage')
  getPortals() {
    return this.portals.list();
  }

  @AnyProduct()
  @Post('portals/checkout')
  @RequirePermissions('users:manage')
  buyPortals(@CurrentUser() user: AuthUser, @Body() dto: PortalCheckoutDto) {
    return this.portals.checkout(user, dto);
  }

  @AnyProduct()
  @Post('portals/test-payment')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:manage')
  testPayment(@Body() dto: TestPaymentDto) {
    return this.portals.completeTestPayment(dto.sessionId);
  }

  /**
   * Public provider webhook endpoint: authenticated strictly via cryptographic signature
   * over `rawBody` inside `BillingService.handleWebhook`.
   */
  @Public()
  @Post('webhooks/:provider')
  @HttpCode(HttpStatus.OK)
  handleWebhook(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest,
  ) {
    const rawBody = req.rawBody;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        code: 'WEBHOOK_INVALID',
        message: 'Ham webhook gövdesi eksik',
      });
    }
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      headers[k] = Array.isArray(v) ? v[0] : v;
    }
    return this.billing.handleWebhook(provider, rawBody, headers);
  }
}
