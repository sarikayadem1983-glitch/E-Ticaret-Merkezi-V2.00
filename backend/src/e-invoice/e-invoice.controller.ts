import { RequireModule } from '../auth/decorators.js';
import { BulkLimit } from '../rate-limit/bulk-limit.guard.js';
import type { Response } from 'express';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  Products,
  RequirePermissions,
} from '../auth/decorators.js';
import {
  CancelEInvoiceDto,
  CreateCreditNoteDto,
  DesktopMigrationImportDto,
  DesktopMigrationPreviewDto,
  ResolveCancelDto,
  SendInvoiceLinkDto,
  CreateEInvoiceAccountDto,
  CreateEInvoiceDto,
  ExportEInvoicesQuery,
  ListEInvoicesQuery,
  ResolveEInvoiceDto,
  UpdateEInvoiceAccountDto,
} from './e-invoice.dto.js';
import { ListOrdersQuery } from '../orders/orders.dto.js';
import { DesktopMigrationService } from './desktop-migration.service.js';
import { EInvoiceService, MANAGE } from './e-invoice.service.js';
import { InvoiceLinkService } from './invoice-link.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** EFT-01: integrator accounts of a company. Credentials are write-only; responses masked. */
@Products('pazarvision', 'faturakes')
@RequireModule('efatura')
@Controller('companies/:companyId/e-invoice-accounts')
export class EInvoiceAccountsController {
  constructor(private readonly service: EInvoiceService) {}

  @Get()
  @RequirePermissions(MANAGE)
  list(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
  ) {
    return this.service.listAccounts(user, companyId);
  }

  @Post()
  @RequirePermissions(MANAGE)
  create(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: CreateEInvoiceAccountDto,
  ) {
    return this.service.createAccount(user, companyId, dto);
  }

  @Patch(':id')
  @RequirePermissions(MANAGE)
  update(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateEInvoiceAccountDto,
  ) {
    return this.service.updateAccount(user, companyId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(MANAGE)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('id', uuid) id: string,
  ) {
    return this.service.removeAccount(user, companyId, id);
  }

  @Post(':id/test-connection')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  testConnection(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('id', uuid) id: string,
  ) {
    return this.service.testConnection(user, companyId, id);
  }
}

/** EFT-02: e-invoices. */
@Products('pazarvision', 'faturakes')
@RequireModule('efatura')
@Controller()
export class EInvoicesController {
  constructor(
    private readonly service: EInvoiceService,
    private readonly desktopMigration: DesktopMigrationService,
    private readonly invoiceLink: InvoiceLinkService,
  ) {}

  /** EFT-04: send a sent SATIS invoice's HTTPS link to its marketplace (Trendyol/Hepsiburada). */
  @Post('e-invoices/:id/send-link')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  sendInvoiceLink(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SendInvoiceLinkDto,
  ) {
    return this.invoiceLink.sendLink(user, id, dto);
  }

  /** FKC-04: dry-run preview of desktop FaturaKes backup migration (no writes, no credentials). */
  @Post('companies/:companyId/e-invoices/desktop-migration/preview')
  @BulkLimit('import')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  previewDesktopMigration(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: DesktopMigrationPreviewDto,
  ) {
    return this.desktopMigration.preview(user, companyId, dto);
  }

  /** FKC-04: customer-confirmed atomic import from desktop FaturaKes backup. */
  @Post('companies/:companyId/e-invoices/desktop-migration/import')
  @BulkLimit('import')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  importDesktopMigration(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Body() dto: DesktopMigrationImportDto,
  ) {
    return this.desktopMigration.importBackup(user, companyId, dto);
  }

  @Get('companies/:companyId/e-invoices')
  @RequirePermissions(MANAGE)
  list(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() q: ListEInvoicesQuery,
  ) {
    return this.service.list(user, companyId, q);
  }

  /** EFT-05: one month's sent and cancelled invoices for the accountant (XLSX). */
  @Get('companies/:companyId/e-invoices/export')
  @BulkLimit('export')
  @RequirePermissions(MANAGE)
  async export(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() q: ExportEInvoicesQuery,
    @Res() res: Response,
  ) {
    const file = await this.service.exportMonth(user, companyId, q.month);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="faturalar-${q.month}.xlsx"`,
    );
    res.send(file);
  }

  /** FKC-02: orders of the company that have no not-cancelled invoice. */
  @Get('companies/:companyId/e-invoices/pending-orders')
  @RequirePermissions(MANAGE)
  pendingOrders(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Query() q: ListOrdersQuery,
  ) {
    return this.service.pendingOrders(user, companyId, q);
  }

  @Post('e-invoices/:id/cancel-draft')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  cancelDraft(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.service.cancelDraft(user, id);
  }

  /** EFT-03: cancel a sent invoice within legal window (e-Fatura 8d, e-Arşiv 7d). */
  @Post('e-invoices/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  cancelSent(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: CancelEInvoiceDto,
  ) {
    return this.service.cancelSent(user, id, dto);
  }

  /** EFT-03: record an unconfirmed cancellation's outcome, or a portal e-Fatura cancellation. */
  @Post('e-invoices/:id/cancel/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  resolveCancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ResolveCancelDto,
  ) {
    return this.service.resolveCancel(user, id, dto);
  }

  /** EFT-03: create a credit note (iade faturası) draft from a sent SATIS invoice. */
  @Post('e-invoices/:id/credit-note')
  @RequirePermissions(MANAGE)
  createCreditNote(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: CreateCreditNoteDto,
  ) {
    return this.service.createCreditNote(user, id, dto);
  }

  @Post('e-invoices')
  @RequirePermissions(MANAGE)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateEInvoiceDto) {
    return this.service.createDraft(user, dto);
  }

  /** Permanent PDF link of the order's sent invoice (integrator, read-only). */
  @Get('orders/:orderId/invoice-link')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(MANAGE)
  invoicePdfLink(@CurrentUser() user: AuthUser, @Param('orderId', uuid) orderId: string) {
    return this.service.pdfLinkForOrder(user, orderId);
  }

  @Get('e-invoices/:id')
  @RequirePermissions(MANAGE)
  get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.service.get(user, id);
  }

  @Post('e-invoices/:id/issue')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  issue(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return this.service.issue(user, id);
  }

  @Post('e-invoices/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ResolveEInvoiceDto,
  ) {
    return this.service.resolve(user, id, dto);
  }
}
