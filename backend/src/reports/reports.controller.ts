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
  Res,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { IsIn, IsOptional } from 'class-validator';
import { BulkLimit } from '../rate-limit/bulk-limit.guard.js';
import { buildPdfBuffer, buildXlsxBuffer } from './report-export.engine.js';
import {
  CreateReportScheduleDto,
  EXPORT_FORMATS,
  type ExportFormat,
} from './report-schedules.dto.js';
import { ReportSchedulesService } from './report-schedules.service.js';
import {
  AnalyticsReportQuery,
  READ,
  ReportsService,
  SalesReportQuery,
  STOCK_READ,
  StockReportQuery,
  RestockQuery,
} from './reports.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

class SalesExportQuery extends SalesReportQuery {
  @IsOptional()
  @IsIn(EXPORT_FORMATS)
  format?: ExportFormat;
}

class StockExportQuery extends StockReportQuery {
  @IsOptional()
  @IsIn(EXPORT_FORMATS)
  format?: ExportFormat;
}

function parseExportFormat(raw?: string): ExportFormat {
  const fmt = (raw ?? 'xlsx').toLowerCase();
  if (!EXPORT_FORMATS.includes(fmt as ExportFormat)) {
    throw new UnprocessableEntityException({
      code: 'INVALID_EXPORT_FORMAT',
      message: 'Desteklenen dışa aktarma biçimleri: xlsx, pdf',
    });
  }
  return fmt as ExportFormat;
}

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly schedules: ReportSchedulesService,
  ) {}

  @Get('sales')
  @RequirePermissions(READ)
  sales(@CurrentUser() user: AuthUser, @Query() q: SalesReportQuery) {
    return this.reports.sales(user, q);
  }

  @Get('analytics')
  @RequirePermissions(READ)
  analytics(@CurrentUser() user: AuthUser, @Query() q: AnalyticsReportQuery) {
    return this.reports.analytics(user, q);
  }

  @Get('sales/export')
  @BulkLimit('export')
  @RequirePermissions(READ)
  async exportSales(
    @CurrentUser() user: AuthUser,
    @Query() q: SalesExportQuery,
    @Res() res: Response,
  ) {
    const format = parseExportFormat(q.format);
    const report = await this.reports.sales(user, q);
    const table = {
      title: 'Satış Raporu',
      subtitle: `${report.meta.from} - ${report.meta.to} (${report.meta.groupBy})`,
      headers: [
        'Anahtar',
        'Etiket',
        'Para Birimi',
        'Sipariş',
        'Adet',
        'Ciro',
        'İade',
      ],
      rows: report.data.map((r) => [
        r.key,
        r.label,
        r.currency,
        r.orders,
        r.quantity,
        r.revenue,
        r.returned,
      ]),
    };

    const buffer =
      format === 'pdf' ? buildPdfBuffer(table) : buildXlsxBuffer(table);
    const contentType =
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="satis-raporu-${report.meta.from}.${format}"`,
    );
    res.send(buffer);
  }

  @Get('stock')
  @RequirePermissions(STOCK_READ)
  stock(@CurrentUser() user: AuthUser, @Query() q: StockReportQuery) {
    return this.reports.stock(user, q);
  }

  @Get('restock')
  @RequirePermissions(STOCK_READ)
  restock(@CurrentUser() user: AuthUser, @Query() q: RestockQuery) {
    return this.reports.restock(user, q);
  }

  @Get('stock/export')
  @BulkLimit('export')
  @RequirePermissions(STOCK_READ)
  async exportStock(
    @CurrentUser() user: AuthUser,
    @Query() q: StockExportQuery,
    @Res() res: Response,
  ) {
    const format = parseExportFormat(q.format);
    const report = await this.reports.stock(user, q);
    const table = {
      title: 'Stok Raporu',
      subtitle: `Son ${q.days ?? 30} gün`,
      headers: ['SKU', 'Ürün', 'Mevcut', 'Satılabilir', 'Satılan'],
      rows: report.data.map((r) => [
        r.sku,
        r.name,
        r.onHand,
        r.available,
        r.soldUnits,
      ]),
    };

    const buffer =
      format === 'pdf' ? buildPdfBuffer(table) : buildXlsxBuffer(table);
    const contentType =
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="stok-raporu.${format}"`,
    );
    res.send(buffer);
  }

  @Post('schedules')
  @RequirePermissions(READ)
  createSchedule(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateReportScheduleDto,
  ) {
    return this.schedules.create(user, dto);
  }

  @Get('schedules')
  @RequirePermissions(READ)
  listSchedules(@CurrentUser() user: AuthUser) {
    return this.schedules.list(user);
  }

  @Post('schedules/:id/deactivate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(READ)
  deactivateSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    return this.schedules.deactivate(user, id);
  }

  @Post('schedules/:id/send-now')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(READ)
  sendScheduleNow(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    return this.schedules.sendNow(user, id);
  }
}
