import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { ChannelsService } from '../channels/channels.service.js';
import { InjectPrisma, type TenantPrismaClient } from '../database/prisma.service.js';
import {
  InvoiceLinkError,
  type InvoiceLinkSender,
} from './channels/invoice-link-sender.js';
import type { SendInvoiceLinkDto } from './e-invoice.dto.js';
import { MANAGE } from './e-invoice.service.js';

export const INVOICE_LINK_SENDERS = Symbol('INVOICE_LINK_SENDERS');
export type InvoiceLinkSenderRegistry = ReadonlyMap<string, InvoiceLinkSender>;

const MODULE = 'e-invoice';

/**
 * EFT-04: Sends a sent SATIS e-invoice's HTTPS link to the order's marketplace
 * (Trendyol, Hepsiburada) using the company's encrypted channel credentials.
 */
@Injectable()
export class InvoiceLinkService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly channels: ChannelsService,
    private readonly audit: AuditService,
    @Inject(INVOICE_LINK_SENDERS) private readonly senders: InvoiceLinkSenderRegistry,
  ) {}

  async sendLink(user: AuthUser, invoiceId: string, dto: SendInvoiceLinkDto) {
    if (!(await this.access.hasTenantPermission(user.sub, MANAGE))) {
      throw new ForbiddenException('Yetki yok');
    }

    const invoice = await this.prisma.eInvoice.findFirst({
      where: { id: invoiceId },
      include: {
        order: {
          select: {
            id: true,
            companyId: true,
            channel: true,
            channelAccountId: true,
            externalOrderNo: true,
          },
        },
      },
    });
    if (!invoice) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Fatura bulunamadı' });
    }

    if (invoice.status !== 'sent' || invoice.invoiceType !== 'SATIS') {
      throw new UnprocessableEntityException({
        code: 'EINVOICE_NOT_SENT',
        message: 'Yalnızca kesilmiş satış faturalarının bağlantısı pazaryerine iletilebilir',
      });
    }

    const sender = this.senders.get(invoice.order.channel);
    if (!sender) {
      throw new UnprocessableEntityException({
        code: 'CHANNEL_LINK_UNSUPPORTED',
        message: `Bu pazaryeri kanalı (${invoice.order.channel}) için fatura linki iletimi desteklenmiyor`,
      });
    }

    if (!invoice.order.channelAccountId) {
      throw new UnprocessableEntityException({
        code: 'CHANNEL_ACCOUNT_REQUIRED',
        message: 'Siparişin bağlı olduğu pazaryeri hesabı bulunamadı',
      });
    }

    const credentials = await this.channels.credentialsFor(
      invoice.companyId,
      invoice.order.channelAccountId,
    );

    let result;
    try {
      result = await sender.send({
        invoiceLink: dto.invoiceLink,
        shipmentPackageId: dto.shipmentPackageId,
        invoiceNumber: invoice.providerInvoiceId,
        invoiceDate: invoice.sentAt ?? invoice.createdAt,
        credentials,
      });
    } catch (err) {
      if (err instanceof InvoiceLinkError) {
        if (err.code === 'LIVE_SEND_DISABLED' || err.code === 'CHANNEL_SEND_FAILED') {
          throw new ServiceUnavailableException({ code: err.code, message: err.message });
        }
        throw new UnprocessableEntityException({ code: err.code, message: err.message });
      }
      throw err;
    }

    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: 'EInvoice',
      entityId: invoice.id,
      after: {
        marketplaceLinkSent: true,
        channel: result.channel,
        shipmentPackageId: result.shipmentPackageId,
        alreadyLinked: result.alreadyLinked,
      },
    });

    return {
      data: {
        invoiceId: invoice.id,
        orderId: invoice.orderId,
        channel: result.channel,
        shipmentPackageId: result.shipmentPackageId,
        alreadyLinked: result.alreadyLinked,
      },
    };
  }
}
