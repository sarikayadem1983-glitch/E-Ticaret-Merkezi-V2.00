import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { CARRIER_DEFINITIONS } from '../channels/channel-adapter.js';
import { ChannelsService } from '../channels/channels.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import {
  ArasCarrierAdapter,
  type CarrierAdapter,
  YurticiCarrierAdapter,
} from './carrier-adapter.js';

const MODULE = 'carriers';

const BASE_URL_ENV: Record<string, string> = {
  'yurtici-kargo': 'YURTICI_API_URL',
  'aras-kargo': 'ARAS_API_URL',
};

@Injectable()
export class CarriersService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly channels: ChannelsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  /** Supported carriers (no secrets). */
  definitions() {
    return {
      data: CARRIER_DEFINITIONS.map((d) => ({
        code: d.code,
        name: d.name,
        configured: Boolean(this.config.get<string>(BASE_URL_ENV[d.code])),
      })),
    };
  }

  /** Active carrier accounts of a company the member can read orders of. */
  async accounts(user: AuthUser, companyId: string) {
    await this.access.assertCompanyPermission(user, companyId, 'orders:read');
    const rows = await this.prisma.channelAccount.findMany({
      where: {
        companyId,
        isActive: true,
        deletedAt: null,
        channel: { in: CARRIER_DEFINITIONS.map((d) => d.code) },
      },
      select: { id: true, channel: true, name: true },
      orderBy: { createdAt: 'asc' },
    });
    return { data: rows };
  }

  private adapterFor(code: string): CarrierAdapter {
    const baseUrl = this.config.get<string>(BASE_URL_ENV[code] ?? '');
    if (!baseUrl) {
      throw new ServiceUnavailableException({
        code: 'CARRIER_NOT_CONFIGURED',
        message: 'Bu kargo firması için API adresi yapılandırılmamış',
      });
    }
    if (code === 'yurtici-kargo') return new YurticiCarrierAdapter(baseUrl);
    if (code === 'aras-kargo') return new ArasCarrierAdapter(baseUrl);
    throw new UnprocessableEntityException({
      code: 'UNSUPPORTED_CARRIER',
      message: 'Desteklenmeyen kargo firması',
    });
  }

  /** Read-only live tracking of an order's shipment. Fail-closed unless CARRIER_LIVE_CALLS=true. */
  async trackOrder(user: AuthUser, orderId: string, carrierAccountId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, companyId: true, trackingNo: true },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Sipariş bulunamadı',
      });
    }
    await this.access.assertCompanyPermission(
      user,
      order.companyId,
      'orders:read',
    );
    if (!order.trackingNo) {
      throw new UnprocessableEntityException({
        code: 'NO_TRACKING_NO',
        message: 'Siparişin henüz kargo takip numarası yok',
      });
    }

    const account = await this.prisma.channelAccount.findFirst({
      where: {
        id: carrierAccountId,
        companyId: order.companyId,
        isActive: true,
        deletedAt: null,
        channel: { in: CARRIER_DEFINITIONS.map((d) => d.code) },
      },
      select: { id: true, channel: true },
    });
    if (!account) {
      throw new NotFoundException({
        code: 'CARRIER_ACCOUNT_NOT_FOUND',
        message: 'Kargo hesabı bulunamadı',
      });
    }

    if (this.config.get<string>('CARRIER_LIVE_CALLS') !== 'true') {
      throw new ServiceUnavailableException({
        code: 'CARRIER_LIVE_DISABLED',
        message: 'Canlı kargo çağrıları kapalı (CARRIER_LIVE_CALLS=true gerekli)',
      });
    }

    const adapter = this.adapterFor(account.channel);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      account.id,
    );
    const tracking = await adapter.track(credentials, order.trackingNo);

    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: 'Order',
      entityId: order.id,
      actorUserId: user.sub,
      after: { carrier: account.channel, status: tracking.status },
    });

    return { data: tracking };
  }
}
