import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { money } from '../catalog/pricing.js';
import { ProductsService } from '../catalog/products.service.js';
import { ReservationsRepository } from '../inventory/inventory.repository.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type { CustomerPii } from '../customers/customer-pii.js';
import { CustomersService } from '../customers/customers.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  carrierCode,
  isTrendyolCarrierCode,
  type TrendyolCarrierCode,
} from '../channels/trendyol-carriers.js';
import { canTransition, type OrderStatus } from './order-status.js';
import type {
  AutoLinkOrderItemsDto,
  ChangeStatusDto,
  CreateOrderDto,
  LinkOrderItemDto,
  ListOrdersQuery,
} from './orders.dto.js';
import {
  detectException,
  shipByDeadline,
  slaRadar,
  sortExceptions,
  type ExceptionType,
} from '../ops-engines/order-economics.js';

export const READ = 'orders:read';
export const WRITE = 'orders:write';
const MODULE = 'orders';
const ENTITY = 'Order';
export const MANUAL_CHANNEL = 'manual';
/** Statuses before shipping: stock can still be reserved. */
const RESERVABLE = new Set<OrderStatus>([
  'awaiting',
  'created',
  'picking',
  'invoiced',
  'unpacked',
  'repack',
]);
/** Statuses that cannot transition to shipped, so linking variants never triggers stock movements. */
const LATE_LINKABLE: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'delivered',
  'returned',
  'cancelled',
  'unsupplied',
]);
/** Auto-link: lines read per batch, batches per call and links per call. */
const AUTO_LINK_BATCH = 1000;
const AUTO_LINK_MAX_BATCHES = 20;
const AUTO_LINK_MAX_LINKS = 1000;

const effectiveSlaDeadline = (
  slaDeadline: Date | null,
  orderedAt: Date | null | undefined,
): Date | null => slaDeadline ?? (orderedAt ? shipByDeadline(orderedAt) : null);

const normalizeLinkCode = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const isPlaceholderSku = (sku: string): boolean =>
  sku.toLowerCase() === 'merchantsku';

const notFound = () =>
  new NotFoundException({ code: 'NOT_FOUND', message: 'Sipariş bulunamadı' });

const ORDER_FIELDS = {
  id: true,
  companyId: true,
  channel: true,
  channelAccountId: true,
  externalOrderNo: true,
  status: true,
  currency: true,
  subtotal: true,
  discountTotal: true,
  channelDiscountTotal: true,
  shippingTotal: true,
  total: true,
  orderedAt: true,
  cargoProvider: true,
  trackingNo: true,
  trackingUrl: true,
  customerId: true,
  // PH2: stored economics and exception; null until the profit engine has run for the order.
  netProfit: true,
  profitMargin: true,
  exceptionType: true,
  slaDeadline: true,
  invoiceHoldAt: true,
  invoiceHoldNote: true,
  suggestedCarrier: true,
  suggestedCarrierNote: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof ORDER_FIELDS }>;

const DETAIL_FIELDS = {
  ...ORDER_FIELDS,
  items: {
    select: {
      id: true,
      variantId: true,
      externalLineId: true,
      sku: true,
      barcode: true,
      name: true,
      quantity: true,
      unitPrice: true,
      discount: true,
      vatRate: true,
      lineTotal: true,
    },
    // Lines of one order share created_at: SKU makes the order stable.
    orderBy: [{ createdAt: 'asc' }, { sku: 'asc' }],
  },
  statusHistory: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      source: true,
      changedBy: true,
      changedAt: true,
    },
    orderBy: { changedAt: 'asc' },
  },
} satisfies Prisma.OrderSelect;

type DetailRow = Prisma.OrderGetPayload<{ select: typeof DETAIL_FIELDS }>;

/** API shape: amounts as fixed 2-digit strings, never JSON numbers. */
const view = (o: OrderRow) => ({
  ...o,
  subtotal: money(o.subtotal),
  discountTotal: money(o.discountTotal),
  channelDiscountTotal: money(o.channelDiscountTotal),
  shippingTotal: money(o.shippingTotal),
  total: money(o.total),
  netProfit: o.netProfit === null ? null : money(o.netProfit),
  profitMargin: o.profitMargin === null ? null : money(o.profitMargin),
});

const detail = (o: DetailRow) => ({
  ...view(o),
  items: o.items.map((i) => ({
    ...i,
    unitPrice: money(i.unitPrice),
    discount: money(i.discount),
    vatRate: i.vatRate === null ? null : money(i.vatRate),
    lineTotal: money(i.lineTotal),
  })),
  statusHistory: o.statusHistory,
});

const D = (v: string | Prisma.Decimal) => new Prisma.Decimal(v);
const MAX_AMOUNT = D('9999999999.99');

/**
 * Orders (ORD-02). Access follows the member's role in the order's company, read
 * from the database: no role → 404, a role without the permission → 403. Status
 * changes follow the table in order-status.ts; marketplace orders change status
 * only through their channel (INT-TY-03), never by hand here.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly products: ProductsService,
    private readonly reservations: ReservationsRepository,
    private readonly inventory: InventoryService,
    private readonly customers: CustomersService,
  ) {}

  /**
   * `except` is for other modules' services (FKC-02 e-invoice pending list): order ids
   * to leave out and statuses to skip, applied before paging so pages stay full.
   */
  async list(
    user: AuthUser,
    q: ListOrdersQuery,
    except: { ids?: string[]; statuses?: OrderStatus[] } = {},
    opts: { activeCompaniesOnly?: boolean } = {},
  ) {
    const scope = await this.access.companyScope(user, READ);
    let companyIds: string[] | undefined;
    if (scope === null) {
      companyIds = q.company_id ? [q.company_id] : undefined;
    } else {
      companyIds = q.company_id
        ? scope.filter((id) => id === q.company_id)
        : scope;
    }
    const where: Prisma.OrderWhereInput = {
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
      ...(q.customer_id ? { customerId: q.customer_id } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(except.statuses?.length && !q.status
        ? { status: { notIn: except.statuses } }
        : {}),
      ...(except.statuses?.length &&
      q.status &&
      except.statuses.includes(q.status)
        ? { id: { in: [] } }
        : {}),
      ...(except.ids?.length ? { NOT: { id: { in: except.ids } } } : {}),
      ...(q.channel ? { channel: q.channel } : {}),
      ...(q.search ? { externalOrderNo: { startsWith: q.search } } : {}),
      // Istanbul calendar days, both ends inclusive.
      ...(q.date_from || q.date_to
        ? {
            orderedAt: {
              ...(q.date_from
                ? { gte: new Date(`${q.date_from}T00:00:00+03:00`) }
                : {}),
              ...(q.date_to
                ? {
                    lt: new Date(
                      new Date(`${q.date_to}T00:00:00+03:00`).getTime() +
                        86_400_000,
                    ),
                  }
                : {}),
            },
          }
        : {}),
      // Orders of passive companies stay in the DB but are not listed.
      ...(opts.activeCompaniesOnly ? { company: { isActive: true } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        select: ORDER_FIELDS,
        orderBy: [{ orderedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.per_page,
        take: q.per_page,
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      data: rows.map(view),
      meta: { page: q.page, per_page: q.per_page, total },
    };
  }

  /** The member's role in the company; a missing company role reads as a missing order. */
  private async assertPermission(
    user: AuthUser,
    companyId: string,
    permission: string,
  ) {
    try {
      await this.access.assertCompanyPermission(user, companyId, permission);
    } catch (error) {
      if (error instanceof NotFoundException) throw notFound();
      throw error;
    }
  }

  async get(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id },
      select: DETAIL_FIELDS,
    });
    if (!order) throw notFound();
    await this.assertPermission(user, order.companyId, READ);
    // True when every line with a known variant already holds (or used) a reservation.
    const lines = order.items.filter((i) => i.variantId !== null);
    const covered = await this.reservations.coveredLines(
      this.prisma,
      lines.map((i) => i.id),
    );
    const stockReserved = lines.length > 0 && covered.size === lines.length;
    return { data: { ...detail(order), stockReserved } };
  }

  /**
   * SHP-02: what the label endpoint of the order's channel needs. Same access
   * as reading the order (404 / 403). Other modules get these fields only here.
   */
  async cargoLabelTarget(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id },
      select: {
        id: true,
        companyId: true,
        channel: true,
        channelAccountId: true,
        externalOrderNo: true,
        trackingNo: true,
      },
    });
    if (!order) throw notFound();
    await this.assertPermission(user, order.companyId, READ);
    return order;
  }

  /**
   * SHP-04: data for our own printable cargo label. Needs orders:read on the
   * order's company and customers:pii (the customer's name, phone and address
   * are personal data; the read is audited by CustomersService). Nothing here
   * is stored or logged.
   */
  async shippingLabel(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id },
      select: {
        companyId: true,
        channel: true,
        cargoProvider: true,
        trackingNo: true,
        externalOrderNo: true,
        customerId: true,
        items: {
          select: { name: true, quantity: true },
          orderBy: [{ createdAt: 'asc' }, { sku: 'asc' }],
        },
      },
    });
    if (!order) throw notFound();
    await this.assertPermission(user, order.companyId, READ);
    if (!order.trackingNo) {
      throw new UnprocessableEntityException({
        code: 'CARGO_TRACKING_MISSING',
        message:
          'Siparişin kargo takip numarası henüz yok; siparişleri yeniden çekin',
      });
    }
    const missingAddress = () =>
      new UnprocessableEntityException({
        code: 'SHIPPING_ADDRESS_MISSING',
        message: 'Siparişin teslimat adresi yok veya silinmiş',
      });
    if (!order.customerId) throw missingAddress();
    const ship = await this.customers.shippingForLabel(
      user,
      order.customerId,
      id,
    );
    if (!ship) throw missingAddress();
    const companyName =
      (await this.companies.namesByIds([order.companyId])).get(
        order.companyId,
      ) ?? '';
    return {
      data: {
        channel: order.channel,
        cargoProvider: order.cargoProvider,
        trackingNo: order.trackingNo,
        externalOrderNo: order.externalOrderNo,
        companyName,
        customer: { name: ship.name, phone: ship.phone },
        address: {
          text: ship.address,
          district: ship.district,
          city: ship.city,
        },
        items: order.items,
      },
    };
  }

  /**
   * INT-TY-03c: what a channel package-status write needs (status, lines with
   * the marketplace line ids). Needs orders:write on the order's company
   * (404 / 403 as elsewhere). Other modules get these fields only here.
   */
  async channelStatusTarget(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id },
      select: {
        id: true,
        companyId: true,
        channel: true,
        channelAccountId: true,
        externalOrderNo: true,
        status: true,
        items: {
          select: { id: true, externalLineId: true, quantity: true },
          orderBy: [{ createdAt: 'asc' }, { sku: 'asc' }],
        },
      },
    });
    if (!order) throw notFound();
    await this.assertPermission(user, order.companyId, WRITE);
    return order;
  }

  /**
   * INT-TY-03c: audit row for a status sent to the marketplace. The local
   * status is not changed here: it follows the next channel pull.
   */
  async recordChannelStatusWrite(
    order: { id: string; status: string },
    sent: {
      status: string;
      invoiceNumber?: string;
      reasonId?: number;
      outcome?: 'sent' | 'unknown';
      [key: string]: unknown;
    },
  ): Promise<void> {
    await this.audit.record({
      action: 'UPDATE',
      module: MODULE,
      entityType: ENTITY,
      entityId: order.id,
      before: { status: order.status },
      after: { status: order.status, channelStatusSent: sent },
    });
  }

  /**
   * What a channel cargo-provider write needs (channel, package ref, status,
   * current cargoProvider and any carrier suggestion). Needs orders:write on
   * the order's company (404 / 403 as elsewhere). Other modules get these fields only here.
   */
  async channelCarrierTarget(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id },
      select: {
        id: true,
        companyId: true,
        channel: true,
        channelAccountId: true,
        externalOrderNo: true,
        status: true,
        cargoProvider: true,
        trackingNo: true,
        suggestedCarrier: true,
        suggestedCarrierNote: true,
      },
    });
    if (!order) throw notFound();
    await this.assertPermission(user, order.companyId, WRITE);
    return order;
  }

  /**
   * Audit row of a cargo provider change sent to the marketplace. `sent` also clears the
   * suggestion; `unknown` (no clear answer) keeps it. Local cargoProvider and trackingNo are
   * not changed here: they arrive with the next channel pull.
   */
  async recordChannelCarrierWrite(
    order: {
      id: string;
      cargoProvider: string | null;
      suggestedCarrier: string | null;
      suggestedCarrierNote: string | null;
    },
    carrier: TrendyolCarrierCode,
    outcome: 'sent' | 'unknown',
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const cleared =
        outcome === 'sent' &&
        (
          await tx.order.updateMany({
            where: { id: order.id, suggestedCarrier: { not: null } },
            data: { suggestedCarrier: null, suggestedCarrierNote: null },
          })
        ).count === 1;
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          before: {
            cargoProvider: order.cargoProvider,
            ...(cleared
              ? {
                  suggestedCarrier: order.suggestedCarrier,
                  suggestedCarrierNote: order.suggestedCarrierNote,
                }
              : {}),
          },
          after: {
            cargoProvider: order.cargoProvider,
            channelCarrierSent: { carrier, outcome },
            ...(cleared
              ? { suggestedCarrier: null, suggestedCarrierNote: null }
              : {}),
          },
        },
        tx,
      );
    });
  }

  /** A suggestion is over once the carrier is the suggested one or can no longer be changed. */
  private async dropSettledSuggestion(
    tx: PrismaTx,
    orderId: string,
    status: OrderStatus,
    cargoProvider: string | null | undefined,
  ) {
    const changeable = status === 'created' || status === 'picking';
    const code = carrierCode(cargoProvider);
    if (changeable && code === null) return;
    await tx.order.updateMany({
      where: {
        id: orderId,
        suggestedCarrier: changeable ? code : { not: null },
      },
      data: { suggestedCarrier: null, suggestedCarrierNote: null },
    });
  }

  /** Manual order: items are snapshots of the company's own active variants. */
  async create(user: AuthUser, dto: CreateOrderDto) {
    await this.assertPermission(user, dto.companyId, WRITE);
    // Tenant-wide roles pass the role check for any id: an unknown company is still 404.
    if (
      !(await this.companies.namesByIds([dto.companyId])).has(dto.companyId)
    ) {
      throw notFound();
    }
    const variantIds = [...new Set(dto.items.map((i) => i.variantId))];
    if (variantIds.length !== dto.items.length) {
      throw new UnprocessableEntityException({
        code: 'ORDER_ITEM_DUPLICATE',
        message: 'Aynı varyant siparişte iki kez yer alıyor; adedi artırın',
      });
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const [active] = await this.companies.activeByIds([dto.companyId], tx);
      if (!active) {
        throw new ConflictException({
          code: 'COMPANY_INACTIVE',
          message: 'Firma pasif; sipariş oluşturulamaz',
        });
      }
      const variants = await this.products.variantsForOrder(
        dto.companyId,
        variantIds,
        tx,
      );
      const byId = new Map(variants.map((v) => [v.id, v]));
      const missing = variantIds.filter((v) => !byId.has(v));
      if (missing.length) {
        throw new UnprocessableEntityException({
          code: 'VARIANT_NOT_FOUND',
          message: 'Varyant bulunamadı veya bu firmaya ait değil',
          errors: missing.map((v) => ({ field: 'items', message: v })),
        });
      }
      const lines = dto.items.map((i, index) => {
        const v = byId.get(i.variantId)!;
        const gross = D(i.unitPrice).times(i.quantity);
        const discount = D(i.discount ?? '0');
        if (discount.greaterThan(gross)) {
          throw new UnprocessableEntityException({
            code: 'VALIDATION_ERROR',
            message: 'Satır indirimi satır tutarını aşıyor',
            errors: [
              { field: `items.${index}.discount`, message: 'çok büyük' },
            ],
          });
        }
        return {
          variantId: v.id,
          sku: v.sku,
          name: v.name,
          quantity: i.quantity,
          unitPrice: D(i.unitPrice),
          discount,
          vatRate: v.vatRate,
          lineTotal: gross.minus(discount),
        };
      });
      const subtotal = lines.reduce((s, l) => s.plus(l.lineTotal), D('0'));
      const discountTotal = D(dto.discountTotal ?? '0');
      const shippingTotal = D(dto.shippingTotal ?? '0');
      const total = subtotal.minus(discountTotal).plus(shippingTotal);
      if (total.isNegative()) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_ERROR',
          message: 'Sipariş indirimi tutarı aşıyor',
          errors: [{ field: 'discountTotal', message: 'çok büyük' }],
        });
      }
      if (subtotal.greaterThan(MAX_AMOUNT) || total.greaterThan(MAX_AMOUNT)) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_ERROR',
          message: 'Sipariş tutarı çok büyük',
        });
      }
      const customerId = dto.customer
        ? await this.customers.createManual(tx, {
            companyId: dto.companyId,
            pii: manualPii(dto.customer),
          })
        : null;
      const orderedAt = dto.orderedAt ? new Date(dto.orderedAt) : new Date();
      const order = await tx.order.create({
        data: {
          tenantId: TenantContext.requireTenantId(),
          companyId: dto.companyId,
          customerId,
          channel: MANUAL_CHANNEL,
          status: 'created',
          currency: dto.currency,
          subtotal,
          discountTotal,
          shippingTotal,
          total,
          orderedAt,
          slaDeadline: shipByDeadline(orderedAt),
          items: {
            // tenant_id, company_id and order_id come from the parent order (composite FK).
            create: lines,
          },
          statusHistory: {
            create: {
              toStatus: 'created',
              source: 'user',
              changedBy: user.sub,
            },
          },
        },
        select: { id: true },
      });
      if (dto.reserveStock) {
        await this.reserveNewOrder(tx, user, order.id, dto.companyId);
      }
      const created = await tx.order.findFirstOrThrow({
        where: { id: order.id },
        select: DETAIL_FIELDS,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          after: detail(created),
        },
        tx,
      );
      return order.id;
    });
    return this.get(user, id);
  }

  /**
   * Reserves stock for every matched line (INV-02) in one warehouse (default: the company's
   * default warehouse). All lines or none: any shortage rolls the whole request back.
   * Local stock only: nothing is sent to a marketplace.
   */
  /** ORD-04: the new order takes its stock at once, or is not created at all. */
  private async reserveNewOrder(
    tx: PrismaTx,
    user: AuthUser,
    orderId: string,
    companyId: string,
  ) {
    // A company without any warehouse does not keep stock.
    if (!(await this.inventory.usesStock(companyId, tx))) return;
    await this.assertPermission(user, companyId, 'inventory:write');
    const target = await this.inventory.defaultWarehouse(companyId, tx);
    if (!target) {
      throw new ConflictException({
        code: 'WAREHOUSE_REQUIRED',
        message: 'Firmanın varsayılan deposu yok; stok ayrılamadı',
      });
    }
    for (const item of await this.matchedLines(tx, orderId)) {
      await this.reservations.reserve(tx, item.id, target, item.quantity);
    }
  }

  async reserve(user: AuthUser, id: string, warehouseId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id },
        select: ORDER_FIELDS,
      });
      if (!order) throw notFound();
      await this.assertPermission(user, order.companyId, 'inventory:write');
      // Locks the order row and proves its status is still the one read: a concurrent
      // ship/cancel either waits for us or has already changed the status (→ 409 here).
      await this.lockStatus(tx, order);
      if (!RESERVABLE.has(order.status as OrderStatus)) {
        throw new ConflictException({
          code: 'ORDER_NOT_RESERVABLE',
          message: 'Bu durumdaki siparişe stok ayrılamaz',
        });
      }
      const target =
        warehouseId ??
        (await this.inventory.defaultWarehouse(order.companyId, tx));
      if (!target) {
        throw new ConflictException({
          code: 'WAREHOUSE_REQUIRED',
          message: 'Firmanın varsayılan deposu yok; depo seçin',
        });
      }
      const items = await this.matchedLines(tx, order.id);
      for (const item of items) {
        await this.reservations.reserve(tx, item.id, target, item.quantity);
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          after: { reservedInWarehouse: target, lines: items.length },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Row lock on the order, only if its status is still `order.status`. */
  private async lockStatus(
    tx: PrismaTx,
    order: Pick<OrderRow, 'id' | 'status'>,
  ) {
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: order.status },
      data: { updatedAt: new Date() },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: 'CONCURRENT_UPDATE',
        message: 'Sipariş başka bir işlemle değişti; yeniden deneyin',
      });
    }
  }

  /**
   * Lines linked to a variant, in variant order: every transaction locks stock rows in the
   * same order, so two multi-line orders cannot deadlock on each other.
   */
  private matchedLines(tx: PrismaTx, orderId: string) {
    return tx.orderItem.findMany({
      where: { orderId, variantId: { not: null } },
      select: { id: true, quantity: true, variantId: true },
      orderBy: [{ variantId: 'asc' }, { id: 'asc' }],
    });
  }

  async changeStatus(user: AuthUser, id: string, dto: ChangeStatusDto) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id },
        select: ORDER_FIELDS,
      });
      if (!order) throw notFound();
      await this.assertPermission(user, order.companyId, WRITE);
      if (order.channel !== MANUAL_CHANNEL) {
        throw new ConflictException({
          code: 'CHANNEL_MANAGED',
          message:
            'Pazaryeri siparişinin durumu pazaryerinden gelir; buradan değiştirilemez',
        });
      }
      await this.transition(tx, order, dto.status, {
        source: 'user',
        changedBy: user.sub,
      });
    });
    return this.get(user, id);
  }

  /**
   * The only way a status changes: checks the table, updates only if the status is
   * still the one we read (concurrent change → 409), writes history and audit.
   * INT-TY-03 calls this with source 'channel' inside its own transaction.
   */
  async transition(
    tx: PrismaTx,
    order: Pick<OrderRow, 'id' | 'status' | 'companyId'>,
    to: OrderStatus,
    by: {
      source: 'user' | 'channel' | 'system';
      changedBy?: string;
      syncJobId?: string;
    },
  ) {
    const from = order.status as OrderStatus;
    if (!canTransition(from, to)) {
      throw new ConflictException({
        code: 'ORDER_TRANSITION_INVALID',
        message: `Sipariş durumu ${from} → ${to} olarak değiştirilemez`,
      });
    }
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: from },
      data: { status: to },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: 'CONCURRENT_UPDATE',
        message: 'Sipariş başka bir işlemle değişti; yeniden deneyin',
      });
    }
    // Stock follows the status (INV-02). Shipping lowers stock for every matched line: lines
    // without a reservation are reserved first in the default warehouse, so an order never
    // ships without its stock (shortage → 409, nothing changes). Cancelling releases.
    // Returns ('returned') do not restock automatically: goods are inspected first and put
    // back with a 'return' movement (SHP-01 / INT-TY-03).
    if (to === 'shipped' || to === 'cancelled' || to === 'unsupplied') {
      const items = await this.matchedLines(tx, order.id);
      if (to === 'shipped') {
        const covered = await this.reservations.coveredLines(
          tx,
          items.map((i) => i.id),
        );
        const missing = items.filter((i) => !covered.has(i.id));
        // A company without any warehouse does not keep stock: shipping does not touch it.
        if (
          missing.length > 0 &&
          (await this.inventory.usesStock(order.companyId, tx))
        ) {
          const target = await this.inventory.defaultWarehouse(
            order.companyId,
            tx,
          );
          if (!target) {
            throw new ConflictException({
              code: 'WAREHOUSE_REQUIRED',
              message:
                'Stok ayrılmamış ve firmanın varsayılan deposu yok; önce stok ayırın',
            });
          }
          for (const item of missing) {
            await this.reservations.reserve(tx, item.id, target, item.quantity);
          }
        }
        for (const item of items) {
          await this.reservations.consume(tx, item.id, by.changedBy ?? null);
        }
      } else {
        for (const item of items) await this.reservations.release(tx, item.id);
      }
    }
    await tx.orderStatusHistory.create({
      data: {
        tenantId: TenantContext.requireTenantId(),
        orderId: order.id,
        fromStatus: from,
        toStatus: to,
        source: by.source,
        changedBy: by.changedBy ?? null,
        syncJobId: by.syncJobId ?? null,
      },
    });
    await this.audit.record(
      {
        action: 'UPDATE',
        module: MODULE,
        entityType: ENTITY,
        entityId: order.id,
        before: { status: from },
        after: { status: to },
      },
      tx,
    );
  }

  /**
   * INT-TY-03: imports or updates one marketplace package as a local order. `claim` and
   * `link` are the sync engine's external-ref calls; they run in the SAME transaction, so a
   * failed import or a refused status change leaves the ref untouched and the next run
   * retries it. Lines are matched to variants by `variantIdsByBarcode` (the channel's
   * variant refs). Status changes go through `transition` (stock follows the status).
   * Unmatched lines of already imported closed orders (`LATE_LINKABLE`) are linked by
   * external line id once their variant exists, without touching stock.
   *
   * Stock: an order first seen BEFORE shipping is reserved in the default warehouse
   * afterwards, in its own transaction (a shortage or failure only leaves it unreserved). An order
   * first seen already shipped or later does not touch stock: the channel's stock read
   * (INT-TY-02a) already reflects it.
   */
  async applyChannelPackage(
    pkg: ChannelPackage,
    deps: {
      claim: (tx: PrismaTx) => Promise<{
        decision: string;
        refId: string;
        localId: string | null;
        needsImport: boolean;
      }>;
      link: (refId: string, localId: string, tx: PrismaTx) => Promise<void>;
      variantIdsByBarcode: Map<string, string>;
      syncJobId: string;
      onLinesLinked?: (count: number) => void;
    },
  ): Promise<ChannelApplyResult> {
    let reserveId: string | null = null;
    let localId = null as string | null;
    let outcome: { result: ChannelApplyResult; linkedCount: number };
    try {
      outcome = await this.prisma.$transaction(
        async (
          tx,
        ): Promise<{ result: ChannelApplyResult; linkedCount: number }> => {
          const claim = await deps.claim(tx);
          if (claim.needsImport) {
            const id = await this.createChannelOrder(tx, pkg, deps);
            await deps.link(claim.refId, id, tx);
            if (RESERVABLE.has(pkg.status)) reserveId = id;
            return { result: 'created', linkedCount: 0 };
          }
          if (claim.localId === null) {
            return { result: 'unchanged', linkedCount: 0 };
          }
          localId = claim.localId;
          if (claim.decision !== 'updated') {
            const barcodeCandidates = this.barcodeBackfillCandidates(pkg);
            if (barcodeCandidates.length > 0) {
              await this.backfillLineBarcodes(
                tx,
                claim.localId,
                barcodeCandidates,
              );
            }
            if (
              this.linkableLines(pkg, deps.variantIdsByBarcode).length === 0
            ) {
              return { result: 'unchanged', linkedCount: 0 };
            }
            const order = await tx.order.findFirst({
              where: { id: claim.localId },
              select: { id: true, status: true, companyId: true },
            });
            if (!order || !LATE_LINKABLE.has(order.status as OrderStatus)) {
              return { result: 'unchanged', linkedCount: 0 };
            }
            const linkedCount = await this.linkLateLines(
              tx,
              order,
              pkg,
              deps.variantIdsByBarcode,
            );
            return { result: 'unchanged', linkedCount };
          }
          const order = await tx.order.findFirst({
            where: { id: claim.localId },
            select: { id: true, status: true, companyId: true },
          });
          if (!order) return { result: 'unchanged', linkedCount: 0 };
          // A package that lost its cargo data keeps the last known tracking.
          if (pkg.cargo) {
            await tx.order.update({
              where: { id: order.id },
              data: cargoData(pkg),
            });
          }
          let result: ChannelApplyResult = 'updated';
          let finalStatus = order.status as OrderStatus;
          if (order.status !== pkg.status) {
            if (!canTransition(order.status as OrderStatus, pkg.status)) {
              throw new ChannelTransitionRefused('invalid');
            }
            try {
              await this.transition(tx, order, pkg.status, {
                source: 'channel',
                syncJobId: deps.syncJobId,
              });
            } catch (error) {
              if (error instanceof ConflictException) {
                throw new ChannelTransitionRefused('conflict');
              }
              throw error;
            }
            result = 'status_changed';
            finalStatus = pkg.status;
          }
          await this.dropSettledSuggestion(
            tx,
            order.id,
            finalStatus,
            pkg.cargo?.provider,
          );
          const barcodeCandidates = this.barcodeBackfillCandidates(pkg);
          if (barcodeCandidates.length > 0) {
            await this.backfillLineBarcodes(tx, order.id, barcodeCandidates);
          }
          const linkedCount = LATE_LINKABLE.has(finalStatus)
            ? await this.linkLateLines(tx, order, pkg, deps.variantIdsByBarcode)
            : 0;
          return { result, linkedCount };
        },
      );
    } catch (error) {
      if (error instanceof ChannelTransitionRefused) {
        // The refusal rolled everything back, but the order can still be packed here (e.g. locally
        // `picking`, still `created` on the channel): it needs its barcodes.
        const refusedId = localId;
        const candidates = this.barcodeBackfillCandidates(pkg);
        if (refusedId !== null && candidates.length > 0) {
          await this.prisma.$transaction((tx) =>
            this.backfillLineBarcodes(tx, refusedId, candidates),
          );
        }
        return 'status_refused';
      }
      throw error;
    }
    if (outcome.linkedCount > 0) deps.onLinesLinked?.(outcome.linkedCount);
    if (reserveId) {
      const ok = await this.reserveForChannel(reserveId);
      if (!ok) return 'created_unreserved';
    }
    return outcome.result;
  }

  private barcodeBackfillCandidates(
    pkg: ChannelPackage,
  ): { externalLineId: string; barcode: string }[] {
    const out: { externalLineId: string; barcode: string }[] = [];
    const seen = new Set<string>();
    for (const line of pkg.lines) {
      if (
        !line.externalLineId ||
        !line.externalLineId.trim() ||
        seen.has(line.externalLineId)
      ) {
        continue;
      }
      const barcode = normalizeProductBarcode(line.productBarcode);
      if (barcode) {
        seen.add(line.externalLineId);
        out.push({ externalLineId: line.externalLineId, barcode });
      }
    }
    return out;
  }

  /**
   * Backfills missing physical barcodes on previously imported order lines.
   * Reads missing lines first so orders whose barcodes are already filled issue zero writes.
   * Never modifies status, variant links, stock or reservations.
   */
  private async backfillLineBarcodes(
    tx: PrismaTx,
    orderId: string,
    candidates: { externalLineId: string; barcode: string }[],
  ): Promise<number> {
    if (candidates.length === 0) return 0;
    const missing = await tx.orderItem.findMany({
      where: {
        orderId,
        barcode: null,
        externalLineId: { in: candidates.map((c) => c.externalLineId) },
      },
      select: { externalLineId: true },
    });
    if (missing.length === 0) return 0;
    const missingIds = new Set(
      missing.flatMap((m) => (m.externalLineId ? [m.externalLineId] : [])),
    );
    let total = 0;
    for (const { externalLineId, barcode } of candidates) {
      if (!missingIds.has(externalLineId)) continue;
      const { count } = await tx.orderItem.updateMany({
        where: { orderId, externalLineId, barcode: null },
        data: { barcode },
      });
      total += count;
    }
    return total;
  }

  private linkableLines(
    pkg: ChannelPackage,
    variantIdsByBarcode: Map<string, string>,
  ): { externalLineId: string; variantId: string }[] {
    const out: { externalLineId: string; variantId: string }[] = [];
    for (const line of pkg.lines) {
      if (
        !line.externalLineId ||
        !line.externalLineId.trim() ||
        !line.barcode
      ) {
        continue;
      }
      const variantId = variantIdsByBarcode.get(line.barcode);
      if (variantId) {
        out.push({ externalLineId: line.externalLineId, variantId });
      }
    }
    return out;
  }

  /**
   * Links previously unmatched order lines to variants created later.
   * Called only for `LATE_LINKABLE` statuses so linking never touches stock.
   */
  private async linkLateLines(
    tx: PrismaTx,
    order: { id: string; companyId: string },
    pkg: ChannelPackage,
    variantIdsByBarcode: Map<string, string>,
  ): Promise<number> {
    const candidates = this.linkableLines(pkg, variantIdsByBarcode);
    if (candidates.length === 0) return 0;
    let total = 0;
    for (const { externalLineId, variantId } of candidates) {
      const { count } = await tx.orderItem.updateMany({
        where: { orderId: order.id, externalLineId, variantId: null },
        data: { variantId },
      });
      total += count;
    }
    if (total > 0) {
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          after: { linkedLines: total },
        },
        tx,
      );
    }
    return total;
  }

  /**
   * INT-TY-03b: one accepted marketplace claim item (= one returned unit). The claim
   * (external ref 'claim_item'), the restock and the link run in one transaction, so a
   * claim item restocks at most once. An order or line not imported yet is left
   * unclaimed and retried on the next run.
   */
  async applyChannelReturn(
    ret: {
      channelAccountId: string;
      orderNumber: string;
      orderLineId: string;
    },
    deps: {
      claim: (tx: PrismaTx) => Promise<{ refId: string; needsImport: boolean }>;
      link: (refId: string, localId: string, tx: PrismaTx) => Promise<void>;
    },
  ): Promise<ChannelReturnResult> {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.orderItem.findFirst({
        where: {
          externalLineId: ret.orderLineId,
          order: {
            channelAccountId: ret.channelAccountId,
            externalOrderNo: { startsWith: `${ret.orderNumber}/` },
          },
        },
        select: { id: true },
      });
      if (!item) return 'order_missing';
      const claim = await deps.claim(tx);
      if (!claim.needsImport) return 'unchanged';
      const n = await this.reservations.restock(tx, item.id, 1, null);
      await deps.link(claim.refId, item.id, tx);
      return n > 0 ? 'restocked' : 'not_stocked';
    });
  }

  /** Reserves matched lines in the default warehouse; false when it could not. */
  private async reserveForChannel(orderId: string): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where: { id: orderId },
          select: { id: true, status: true, companyId: true },
        });
        if (!order || !RESERVABLE.has(order.status as OrderStatus)) {
          return true;
        }
        if (!(await this.inventory.usesStock(order.companyId, tx))) return true;
        const target = await this.inventory.defaultWarehouse(
          order.companyId,
          tx,
        );
        if (!target) return false;
        await this.lockStatus(tx, order);
        const items = await this.matchedLines(tx, order.id);
        const covered = await this.reservations.coveredLines(
          tx,
          items.map((i) => i.id),
        );
        for (const item of items) {
          if (covered.has(item.id)) continue;
          await this.reservations.reserve(tx, item.id, target, item.quantity);
        }
        return true;
      });
    } catch (error) {
      // The order is already committed and a retry would see it as unchanged: any
      // failure is reported as unreserved instead of being lost with the sync job.
      if (!(error instanceof HttpException)) {
        this.logger.warn(
          `Channel order ${orderId} left unreserved: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return false;
    }
  }

  /** PH2-03: statuses in which the parcel has not left the seller yet. */
  private static readonly UNSHIPPED = [
    'awaiting',
    'created',
    'picking',
    'invoiced',
    'unpacked',
    'repack',
  ];

  private async scopedCompanyFilter(
    user: AuthUser,
    companyId?: string,
    permission: string = READ,
  ) {
    const scope = await this.access.companyScope(user, permission);
    if (scope === null) return companyId ? { companyId } : {};
    return {
      companyId: {
        in: companyId ? scope.filter((id) => id === companyId) : scope,
      },
    };
  }

  /** PH2-03: unshipped orders by time left to their ship-by deadline (1h, 4h, 8h, overdue). */
  async slaRadar(user: AuthUser, companyId?: string) {
    const baseWhere: Prisma.OrderWhereInput = {
      ...(await this.scopedCompanyFilter(user, companyId)),
      status: { in: OrdersService.UNSHIPPED },
    };
    const rows = await this.prisma.order.findMany({
      where: baseWhere,
      select: { slaDeadline: true, orderedAt: true, status: true },
      orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
      take: 10_000,
    });
    let noDeadline = 0;
    const withEffective = rows.map((r) => {
      const deadline = effectiveSlaDeadline(r.slaDeadline, r.orderedAt);
      if (deadline === null) noDeadline += 1;
      return {
        slaDeadline: deadline,
        shipped: false,
        cancelled: false,
      };
    });
    return {
      data: {
        ...slaRadar(withEffective, new Date()),
        noDeadline,
      },
    };
  }

  /** PH2-03: the exception queue, most urgent first. */
  async listExceptions(
    user: AuthUser,
    q: { company_id?: string; page: number; per_page: number },
  ) {
    const now = new Date();
    const slaCutoff = new Date(now.getTime() + 3_600_000);
    // shipByDeadline(orderedAt) is always >= orderedAt + 24h (Sunday only pushes it later),
    // so NULL-deadline unshipped orders can breach slaCutoff only if ordered before slaCutoff - 24h.
    const nullSlaOrderedBefore = new Date(slaCutoff.getTime() - 86_400_000);
    const companyFilter = await this.scopedCompanyFilter(user, q.company_id);
    const select = {
      id: true,
      companyId: true,
      channel: true,
      externalOrderNo: true,
      status: true,
      currency: true,
      total: true,
      orderedAt: true,
      slaDeadline: true,
      netProfit: true,
      profitMargin: true,
      exceptionType: true,
      exceptionNote: true,
    } satisfies Prisma.OrderSelect;
    const [slaCandidates, flaggedCandidates] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          ...companyFilter,
          status: { in: OrdersService.UNSHIPPED },
          OR: [
            { slaDeadline: { lt: slaCutoff } },
            {
              slaDeadline: null,
              orderedAt: { lt: nullSlaOrderedBefore },
            },
          ],
        },
        select,
        orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
        take: 500,
      }),
      this.prisma.order.findMany({
        where: {
          ...companyFilter,
          exceptionType: { not: null },
          status: {
            notIn: ['cancelled', 'unsupplied', 'delivered', 'returned'],
          },
        },
        select,
        orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
        take: 500,
      }),
    ]);
    const byId = new Map(slaCandidates.map((r) => [r.id, r]));
    for (const r of flaggedCandidates) {
      if (!byId.has(r.id)) byId.set(r.id, r);
    }
    const rows = [...byId.values()];
    const sorted = sortExceptions(
      rows.flatMap((r) => {
        const netProfit = r.netProfit?.toFixed(2) ?? null;
        const effectiveDeadline = effectiveSlaDeadline(
          r.slaDeadline,
          r.orderedAt,
        );
        const resolved = this.resolveException(
          {
            status: r.status,
            slaDeadline: effectiveDeadline,
            netProfit,
            exceptionType: r.exceptionType,
            exceptionNote: r.exceptionNote,
          },
          now,
        );
        if (!resolved.type) return [];
        return [
          {
            ...r,
            slaDeadline: effectiveDeadline,
            exceptionType: resolved.type,
            exceptionNote: resolved.note,
            netProfit,
            profitMargin: r.profitMargin?.toFixed(2) ?? null,
            total: r.total.toFixed(2),
          },
        ];
      }),
    );
    const start = (q.page - 1) * q.per_page;
    return {
      data: sorted.slice(start, start + q.per_page),
      meta: { page: q.page, per_page: q.per_page, total: sorted.length },
    };
  }

  /**
   * PH2: units sold per variant over the last `days` days (cancelled and unsupplied orders do
   * not count), for the sales-velocity forecast. Read only, scoped to the tenant by the client.
   */
  async soldUnitsByVariant(variantIds: string[], days: number) {
    if (variantIds.length === 0) return new Map<string, number>();
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.prisma.orderItem.groupBy({
      by: ['variantId'],
      where: {
        variantId: { in: variantIds },
        order: {
          orderedAt: { gte: since },
          status: { notIn: ['cancelled', 'unsupplied'] },
        },
      },
      _sum: { quantity: true },
    });
    return new Map(
      rows.flatMap((r) =>
        r.variantId ? [[r.variantId, r._sum.quantity ?? 0] as const] : [],
      ),
    );
  }

  /** PH2: the order lines the packing desk needs (no customer data). */
  private static readonly PACK_SELECT = {
    id: true,
    companyId: true,
    channel: true,
    externalOrderNo: true,
    status: true,
    packStatus: true,
    slaDeadline: true,
    items: {
      select: {
        sku: true,
        barcode: true,
        name: true,
        quantity: true,
        variantId: true,
      },
      orderBy: { createdAt: 'asc' },
    },
  } as const;

  /** PH2: unshipped, not yet packed orders; most urgent ship-by first. */
  async packingQueue(
    user: AuthUser,
    q: { company_id?: string; limit: number },
  ) {
    const limit = Math.min(Math.max(q.limit, 1), 100);
    const rows = await this.prisma.order.findMany({
      where: {
        ...(await this.scopedCompanyFilter(user, q.company_id)),
        status: { in: OrdersService.UNSHIPPED },
        packStatus: { not: 'PACKED' },
      },
      select: { ...OrdersService.PACK_SELECT, orderedAt: true },
      orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return rows
      .map(({ orderedAt, ...r }) => ({
        ...r,
        orderedAt,
        slaDeadline: effectiveSlaDeadline(r.slaDeadline, orderedAt),
      }))
      .sort((a, b) => {
        const da = a.slaDeadline?.getTime() ?? Infinity;
        const db = b.slaDeadline?.getTime() ?? Infinity;
        if (da !== db) return da - db;
        const oa = a.orderedAt?.getTime() ?? Infinity;
        const ob = b.orderedAt?.getTime() ?? Infinity;
        if (oa !== ob) return oa - ob;
        return a.id.localeCompare(b.id);
      })
      .slice(0, limit)
      .map(({ orderedAt: _orderedAt, ...r }) => r);
  }

  /** PH2: one packable order for a member who may write orders of its company. */
  async packableOrder(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id },
      select: OrdersService.PACK_SELECT,
    });
    if (!order) throw notFound();
    await this.assertPermission(user, order.companyId, WRITE);
    if (order.packStatus === 'PACKED') {
      throw new ConflictException({
        code: 'ALREADY_PACKED',
        message: 'Bu sipariş zaten paketlendi',
      });
    }
    if (!OrdersService.UNSHIPPED.includes(order.status as OrderStatus)) {
      throw new ConflictException({
        code: 'ORDER_NOT_PACKABLE',
        message: 'Bu siparişin paketlenme aşaması geçti',
      });
    }
    return order;
  }

  /**
   * PH2: queues orders for the packing desk (PENDING -> IN_QUEUE). Only local state changes:
   * nothing is sent to a marketplace, carrier or e-invoice provider. Orders of a company the
   * member cannot write, shipped or already queued/packed orders are reported as skipped.
   */
  async sendToPack(user: AuthUser, ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = await this.prisma.order.findMany({
      where: { id: { in: unique } },
      select: { id: true, companyId: true, status: true, packStatus: true },
    });
    const writable = new Map<string, boolean>();
    for (const companyId of new Set(rows.map((r) => r.companyId))) {
      try {
        await this.assertPermission(user, companyId, WRITE);
        writable.set(companyId, true);
      } catch (error) {
        if (
          error instanceof NotFoundException ||
          error instanceof ForbiddenException
        ) {
          writable.set(companyId, false);
        } else throw error;
      }
    }
    const queueable = rows
      .filter(
        (r) =>
          writable.get(r.companyId) === true &&
          r.packStatus === 'PENDING' &&
          OrdersService.UNSHIPPED.includes(r.status),
      )
      .map((r) => r.id);
    if (queueable.length > 0) {
      await this.prisma.order.updateMany({
        where: { id: { in: queueable }, packStatus: 'PENDING' },
        data: { packStatus: 'IN_QUEUE' },
      });
    }
    return {
      queued: queueable.length,
      skipped: unique.length - queueable.length,
    };
  }

  /** PH2: moves the pack status of an order; `tx` joins the caller's transaction. */
  async setPackStatus(
    id: string,
    status: 'PACKING' | 'PACKED',
    tx?: PrismaTx,
  ): Promise<void> {
    const client = (tx ?? this.prisma) as PrismaTx;
    await client.order.updateMany({
      where: { id },
      data: { packStatus: status },
    });
  }

  /**
   * PH2: the latest orders as rule-engine facts (scoped to companies where the member holds
   * `permission`, default `orders:read`).
   */
  async recentForRules(
    user: AuthUser,
    take: number,
    permission: string = READ,
    opts: { unshippedOnly?: boolean } = {},
  ) {
    const rows = await this.prisma.order.findMany({
      where: {
        ...(await this.scopedCompanyFilter(user, undefined, permission)),
        ...(opts.unshippedOnly
          ? { status: { in: OrdersService.UNSHIPPED } }
          : {}),
      },
      select: {
        id: true,
        companyId: true,
        status: true,
        exceptionType: true,
        invoiceHoldAt: true,
        suggestedCarrier: true,
        cargoProvider: true,
        channel: true,
        externalOrderNo: true,
        total: true,
        netProfit: true,
        profitMargin: true,
        customerId: true,
        orderedAt: true,
        items: {
          select: { variantId: true, quantity: true },
        },
      },
      orderBy: [{ orderedAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(take, 1), 100),
    });
    const variantIds = [
      ...new Set(
        rows.flatMap((r) =>
          (r.items ?? []).flatMap((i) => (i.variantId ? [i.variantId] : [])),
        ),
      ),
    ];
    const desiByVariant =
      variantIds.length > 0
        ? await this.products.variantDesis(variantIds)
        : new Map<string, string | null>();
    const orderDesi = (
      items: { variantId: string | null; quantity: number }[] | undefined,
    ): number | null => {
      if (!items || items.length === 0) return null;
      let sum = D('0');
      for (const item of items) {
        if (!item.variantId) return null;
        const vDesi = desiByVariant.get(item.variantId);
        if (vDesi === undefined || vDesi === null) return null;
        sum = sum.plus(D(vDesi).times(item.quantity));
      }
      return Number(sum.toFixed(2));
    };
    const TWO_HOURS = 2 * 3_600_000;
    return rows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      status: r.status,
      exceptionType: r.exceptionType as ExceptionType | null,
      invoiceHoldAt: r.invoiceHoldAt,
      suggestedCarrier: r.suggestedCarrier,
      cargoProvider: r.cargoProvider,
      invoiced: r.status === 'invoiced',
      unshipped: OrdersService.UNSHIPPED.includes(r.status),
      label: r.externalOrderNo ?? r.id.slice(0, 8),
      facts: {
        channel: r.channel,
        order_total: Number(r.total.toFixed(2)),
        net_profit:
          r.netProfit === null ? null : Number(r.netProfit.toFixed(2)),
        profit_margin:
          r.profitMargin === null ? null : Number(r.profitMargin.toFixed(2)),
        same_customer_orders_2h: r.customerId
          ? rows.filter(
              (o) =>
                o.customerId === r.customerId &&
                Math.abs(o.orderedAt.getTime() - r.orderedAt.getTime()) <=
                  TWO_HOURS,
            ).length
          : null,
        desi: orderDesi(r.items),
      },
    }));
  }

  /**
   * Rule engine: atomically flags an unshipped order that has no exception yet.
   * Conditional updateMany ensures a concurrent exception or shipment is never overwritten.
   */
  async flagByRule(
    orderId: string,
    note: string,
    tx?: PrismaTx,
  ): Promise<boolean> {
    const client = (tx ?? this.prisma) as PrismaTx;
    const { count } = await client.order.updateMany({
      where: {
        id: orderId,
        exceptionType: null,
        status: { in: OrdersService.UNSHIPPED },
      },
      data: {
        exceptionType: 'RULE_FLAG',
        // By code point: a split emoji is not valid text for PostgreSQL.
        exceptionNote: Array.from(note).slice(0, 500).join(''),
      },
    });
    return count === 1;
  }

  /**
   * Rule engine: clears a RULE_FLAG exception on an order. Requires `orders:write` on the
   * order's company; missing orders or orders carrying any other exception type return 404.
   */
  async clearRuleFlag(user: AuthUser, orderId: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        select: {
          id: true,
          companyId: true,
          exceptionType: true,
          exceptionNote: true,
        },
      });
      if (!order) throw notFound();
      await this.assertPermission(user, order.companyId, WRITE);
      if (order.exceptionType !== 'RULE_FLAG') {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kaldırılacak kural uyarısı bulunamadı',
        });
      }
      const { count } = await tx.order.updateMany({
        where: { id: order.id, exceptionType: 'RULE_FLAG' },
        data: { exceptionType: null, exceptionNote: null },
      });
      if (count !== 1) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kaldırılacak kural uyarısı bulunamadı',
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          before: {
            exceptionType: order.exceptionType,
            exceptionNote: order.exceptionNote,
          },
          after: {
            exceptionType: null,
            exceptionNote: null,
          },
        },
        tx,
      );
    });
    return { data: { id: orderId, cleared: true } };
  }

  /**
   * Rule engine: atomically places a local invoice hold on an unshipped, uninvoiced order
   * that is not already held. Conditional updateMany avoids overwriting an existing hold.
   */
  async holdInvoiceByRule(
    orderId: string,
    note: string,
    at: Date,
    tx?: PrismaTx,
  ): Promise<boolean> {
    const client = (tx ?? this.prisma) as PrismaTx;
    const { count } = await client.order.updateMany({
      where: {
        id: orderId,
        invoiceHoldAt: null,
        status: {
          in: OrdersService.UNSHIPPED.filter((s) => s !== 'invoiced'),
        },
      },
      data: {
        invoiceHoldAt: at,
        // By code point: a split emoji is not valid text for PostgreSQL.
        invoiceHoldNote: Array.from(note).slice(0, 500).join(''),
      },
    });
    return count === 1;
  }

  /**
   * Issuing a sales invoice: locks the order row until the caller's transaction ends and tells
   * whether the invoice may go out (false = the order is held). A hold placed in parallel waits
   * for that transaction, so it sees the invoice as `sending`; one committed first is seen here.
   */
  async lockUnheldForInvoice(orderId: string, tx: PrismaTx): Promise<boolean> {
    const { count } = await tx.order.updateMany({
      where: { id: orderId, invoiceHoldAt: null },
      data: { updatedAt: new Date() },
    });
    return count === 1;
  }

  /**
   * Rule engine: releases a local invoice hold on an order. Requires `orders:write` on the
   * order's company; missing orders or orders without an active hold return 404.
   */
  async releaseInvoiceHold(user: AuthUser, orderId: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        select: {
          id: true,
          companyId: true,
          invoiceHoldAt: true,
          invoiceHoldNote: true,
        },
      });
      if (!order) throw notFound();
      await this.assertPermission(user, order.companyId, WRITE);
      if (order.invoiceHoldAt === null) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kaldırılacak fatura durdurması bulunamadı',
        });
      }
      const { count } = await tx.order.updateMany({
        where: { id: order.id, invoiceHoldAt: { not: null } },
        data: { invoiceHoldAt: null, invoiceHoldNote: null },
      });
      if (count !== 1) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kaldırılacak fatura durdurması bulunamadı',
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          before: {
            invoiceHoldAt: order.invoiceHoldAt,
            invoiceHoldNote: order.invoiceHoldNote,
          },
          after: {
            invoiceHoldAt: null,
            invoiceHoldNote: null,
          },
        },
        tx,
      );
    });
    return { data: { id: orderId, released: true } };
  }

  /**
   * Rule engine: atomically records a suggested Trendyol carrier on a created or picking
   * Trendyol order that does not already carry a suggestion. Does not call Trendyol.
   */
  async suggestCarrierByRule(
    orderId: string,
    code: TrendyolCarrierCode,
    note: string,
    tx?: PrismaTx,
  ): Promise<boolean> {
    if (!isTrendyolCarrierCode(code)) return false;
    const client = (tx ?? this.prisma) as PrismaTx;
    const { count } = await client.order.updateMany({
      where: {
        id: orderId,
        suggestedCarrier: null,
        channel: 'trendyol',
        status: { in: ['created', 'picking'] },
      },
      data: {
        suggestedCarrier: code,
        // By code point: a split emoji is not valid text for PostgreSQL.
        suggestedCarrierNote: Array.from(note).slice(0, 500).join(''),
      },
    });
    return count === 1;
  }

  /**
   * Rule engine: clears a suggested carrier on an order. Requires `orders:write` on the
   * order's company; missing orders or orders without a suggestion return 404.
   */
  async clearSuggestedCarrier(user: AuthUser, orderId: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        select: {
          id: true,
          companyId: true,
          suggestedCarrier: true,
          suggestedCarrierNote: true,
        },
      });
      if (!order) throw notFound();
      await this.assertPermission(user, order.companyId, WRITE);
      if (order.suggestedCarrier === null) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kaldırılacak kargo önerisi bulunamadı',
        });
      }
      const { count } = await tx.order.updateMany({
        where: { id: order.id, suggestedCarrier: { not: null } },
        data: { suggestedCarrier: null, suggestedCarrierNote: null },
      });
      if (count !== 1) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Kaldırılacak kargo önerisi bulunamadı',
        });
      }
      await this.audit.record(
        {
          action: 'UPDATE',
          module: MODULE,
          entityType: ENTITY,
          entityId: order.id,
          before: {
            suggestedCarrier: order.suggestedCarrier,
            suggestedCarrierNote: order.suggestedCarrierNote,
          },
          after: {
            suggestedCarrier: null,
            suggestedCarrierNote: null,
          },
        },
        tx,
      );
    });
    return { data: { id: orderId, cleared: true } };
  }

  /**
   * Orders of the member's companies whose net profit is still null (cancelled and unsupplied
   * orders never enter profit). Ordered by least recently updated: each attempt updates the row,
   * so orders with missing costs move to the back and do not block others. `remaining` counts all.
   */
  async idsMissingEconomics(
    user: AuthUser,
    limit: number,
  ): Promise<{ ids: string[]; remaining: number }> {
    const where = {
      ...(await this.scopedCompanyFilter(user)),
      netProfit: null,
      status: { notIn: ['cancelled', 'unsupplied'] },
    };
    const [rows, remaining] = await Promise.all([
      this.prisma.order.findMany({
        where,
        select: { id: true },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: Math.min(Math.max(limit, 1), 100),
      }),
      this.prisma.order.count({ where }),
    ]);
    return { ids: rows.map((r) => r.id), remaining };
  }

  /** Resolves the active exception at `now`, keeping sticky manual flags. */
  private resolveException(
    order: {
      status: string;
      slaDeadline: Date | null;
      netProfit: string | null;
      exceptionType: string | null;
      exceptionNote?: string | null;
    },
    now: Date,
  ): { keep: boolean; type: ExceptionType | null; note: string | null } {
    const found = detectException(
      {
        netProfit: order.netProfit,
        slaDeadline: order.slaDeadline,
        shipped: !OrdersService.UNSHIPPED.includes(order.status),
        cancelled:
          order.status === 'cancelled' || order.status === 'unsupplied',
        // Address text is encrypted customer data; completeness is not judged here.
        addressComplete: null,
      },
      now,
    );
    // A manually flagged STOCK_CONFLICT or MISSING_ADDRESS stays until its own flow clears it.
    // A RULE_FLAG stays when economics detects no more urgent exception, and yields to SLA/loss.
    const keep =
      order.exceptionType === 'STOCK_CONFLICT' ||
      order.exceptionType === 'MISSING_ADDRESS' ||
      (order.exceptionType === 'RULE_FLAG' && !found);
    if (keep) {
      return {
        keep: true,
        type: order.exceptionType as ExceptionType,
        note: order.exceptionNote ?? null,
      };
    }
    return {
      keep: false,
      type: found?.type ?? null,
      note: found?.note ?? null,
    };
  }

  /**
   * Shared race-safe link implementation for both manual link and auto-link.
   * Validates linkable status and company variant, conditionally updates the
   * item only while variantId is NULL, resets stored profit so the existing
   * recalculation mechanism picks the order up, and records an audit entry.
   * Never reserves stock.
   */
  private async linkOrderItemTx(
    tx: PrismaTx,
    order: {
      id: string;
      companyId: string;
      status: string;
      netProfit: Prisma.Decimal | null;
      exceptionType: string | null;
    },
    itemId: string,
    variantId: string,
  ): Promise<void> {
    // An order that can still ship would deduct local stock for the linked line (the channel's
    // stock read already counts that sale) or be refused when stock is short.
    if (!LATE_LINKABLE.has(order.status as OrderStatus)) {
      throw new ConflictException({
        code: 'ORDER_NOT_LINKABLE',
        message:
          'Yalnız teslim edilmiş, iade veya iptal siparişin kalemi ürüne bağlanabilir',
      });
    }
    const item = await tx.orderItem.findFirst({
      where: { id: itemId, orderId: order.id },
      select: { id: true, variantId: true },
    });
    if (!item) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Sipariş kalemi bulunamadı',
      });
    }
    if (item.variantId !== null) {
      throw new ConflictException({
        code: 'ORDER_ITEM_ALREADY_LINKED',
        message: 'Bu sipariş kalemi zaten bir varyanta bağlı',
      });
    }
    const [variant] = await this.products.variantsForOrder(
      order.companyId,
      [variantId],
      tx,
    );
    if (!variant) {
      throw new NotFoundException({
        code: 'VARIANT_NOT_FOUND',
        message: 'Varyant bulunamadı veya bu firmaya ait değil',
      });
    }
    const { count: orderLocked } = await tx.order.updateMany({
      where: { id: order.id, status: order.status },
      data: {
        netProfit: null,
        profitMargin: null,
        ...(order.exceptionType === 'LOSS_ORDER'
          ? { exceptionType: null, exceptionNote: null }
          : {}),
      },
    });
    if (orderLocked !== 1) {
      throw new ConflictException({
        code: 'CONCURRENT_UPDATE',
        message: 'Sipariş başka bir işlemle değişti; yeniden deneyin',
      });
    }
    const { count } = await tx.orderItem.updateMany({
      where: { id: item.id, orderId: order.id, variantId: null },
      data: { variantId: variant.id },
    });
    if (count !== 1) {
      throw new ConflictException({
        code: 'ORDER_ITEM_ALREADY_LINKED',
        message: 'Bu sipariş kalemi zaten bir varyanta bağlı',
      });
    }
    await this.audit.record(
      {
        action: 'UPDATE',
        module: MODULE,
        entityType: ENTITY,
        entityId: order.id,
        before: {
          itemId: item.id,
          variantId: null,
          ...(order.netProfit !== null
            ? { netProfit: money(order.netProfit) }
            : {}),
        },
        after: {
          itemId: item.id,
          variantId: variant.id,
          ...(order.netProfit !== null ? { netProfit: null } : {}),
        },
      },
      tx,
    );
  }

  /** Links one unlinked order item to an active variant of the same company (never reserves stock). */
  async linkItem(
    user: AuthUser,
    orderId: string,
    itemId: string,
    dto: LinkOrderItemDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        select: {
          id: true,
          companyId: true,
          status: true,
          netProfit: true,
          exceptionType: true,
        },
      });
      if (!order) throw notFound();
      await this.assertPermission(user, order.companyId, WRITE);
      await this.linkOrderItemTx(tx, order, itemId, dto.variantId);
    });
    return this.get(user, orderId);
  }

  /**
   * Links up to 1000 unlinked items of closed orders of a company to active variants of
   * the same company by exact barcode or unique SKU (skipping ambiguous matches
   * and the "merchantSku" placeholder). Uses `linkOrderItemTx` when not dry_run.
   */
  async autoLinkItems(user: AuthUser, dto: AutoLinkOrderItemsDto) {
    await this.assertPermission(user, dto.company_id, WRITE);
    if (
      !(await this.companies.namesByIds([dto.company_id])).has(dto.company_id)
    ) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Firma bulunamadı',
      });
    }
    const dryRun = dto.dry_run ?? true;
    let matched = 0;
    let linked = 0;
    let ambiguous = 0;
    let unmatched = 0;
    let truncated = false;
    let lastId: string | null = null;

    // Reads on past lines that match nothing, so old unmatched lines never hide newer ones.
    scan: for (let batch = 0; ; batch += 1) {
      if (batch === AUTO_LINK_MAX_BATCHES) {
        truncated = true;
        break;
      }
      const items: {
        id: string;
        orderId: string;
        sku: string;
        barcode: string | null;
      }[] = await this.prisma.orderItem.findMany({
        where: {
          companyId: dto.company_id,
          variantId: null,
          order: { status: { in: [...LATE_LINKABLE] } },
          ...(lastId === null ? {} : { id: { gt: lastId } }),
        },
        select: { id: true, orderId: true, sku: true, barcode: true },
        orderBy: { id: 'asc' },
        take: AUTO_LINK_BATCH,
      });
      if (items.length === 0) break;
      lastId = items[items.length - 1].id;
      const barcodes = new Set<string>();
      const skus = new Set<string>();
      for (const item of items) {
        const bc = normalizeLinkCode(item.barcode);
        if (bc && !isPlaceholderSku(bc)) barcodes.add(bc);
        const sku = normalizeLinkCode(item.sku);
        if (sku && !isPlaceholderSku(sku)) skus.add(sku);
      }
      const variants = await this.products.matchVariantsForChannel(
        dto.company_id,
        [...barcodes],
        [...skus],
      );
      const byBarcode = new Map<string, Set<string>>();
      const bySku = new Map<string, Set<string>>();
      for (const v of variants) {
        if (v.barcode) {
          const set = byBarcode.get(v.barcode) ?? new Set<string>();
          set.add(v.id);
          byBarcode.set(v.barcode, set);
        }
        const key = v.sku.toLowerCase();
        const set = bySku.get(key) ?? new Set<string>();
        set.add(v.id);
        bySku.set(key, set);
      }
      for (const item of items) {
        const candidates = new Set<string>();
        const bc = normalizeLinkCode(item.barcode);
        if (bc && !isPlaceholderSku(bc)) {
          for (const id of byBarcode.get(bc) ?? []) candidates.add(id);
        }
        const sku = normalizeLinkCode(item.sku);
        if (sku && !isPlaceholderSku(sku)) {
          for (const id of bySku.get(sku.toLowerCase()) ?? [])
            candidates.add(id);
        }
        if (candidates.size === 0) {
          unmatched += 1;
          continue;
        }
        if (candidates.size > 1) {
          ambiguous += 1;
          continue;
        }
        if (matched >= AUTO_LINK_MAX_LINKS) {
          truncated = true;
          break scan;
        }
        matched += 1;
        if (dryRun) continue;
        const [variantId] = candidates;
        try {
          await this.prisma.$transaction(async (tx) => {
            const order = await tx.order.findFirst({
              where: { id: item.orderId, companyId: dto.company_id },
              select: {
                id: true,
                companyId: true,
                status: true,
                netProfit: true,
                exceptionType: true,
              },
            });
            if (!order) throw notFound();
            await this.linkOrderItemTx(tx, order, item.id, variantId);
          });
          linked += 1;
        } catch (error) {
          if (
            error instanceof ConflictException ||
            error instanceof NotFoundException
          ) {
            continue;
          }
          throw error;
        }
      }
      if (items.length < AUTO_LINK_BATCH) break;
    }
    return { data: { matched, linked, ambiguous, unmatched, truncated } };
  }

  /**
   * PH2-03: stores the calculated economics and the detected exception of one order. Called by
   * trusted services only (ProfitService); it never changes status, stock or the channel.
   */
  async setEconomics(
    orderId: string,
    data: { netProfit: string | null; profitMargin: string | null; now?: Date },
  ): Promise<{ exceptionType: ExceptionType | null }> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId },
      select: {
        status: true,
        slaDeadline: true,
        orderedAt: true,
        exceptionType: true,
      },
    });
    if (!order) return { exceptionType: null };
    const resolved = this.resolveException(
      {
        status: order.status,
        slaDeadline: effectiveSlaDeadline(order.slaDeadline, order.orderedAt),
        netProfit: data.netProfit,
        exceptionType: order.exceptionType,
      },
      data.now ?? new Date(),
    );
    await this.prisma.order.update({
      where: { id: orderId },
      data: {
        netProfit: data.netProfit,
        profitMargin: data.profitMargin,
        // Nothing before and nothing found: leave the column alone, so a flag that another
        // request set after the read above is not wiped.
        ...(resolved.keep ||
        (resolved.type === null && order.exceptionType === null)
          ? {}
          : {
              exceptionType: resolved.type,
              exceptionNote: resolved.note,
            }),
      },
    });
    return { exceptionType: resolved.type };
  }

  /** PRF-02: read-only order + items + approved returns for profit calculation. */
  async findOrderForProfit(orderId: string) {
    const row = await this.prisma.order.findFirst({
      where: { id: orderId },
      select: {
        id: true,
        companyId: true,
        channel: true,
        status: true,
        currency: true,
        subtotal: true,
        discountTotal: true,
        shippingTotal: true,
        total: true,
        orderedAt: true,
        items: {
          select: {
            id: true,
            variantId: true,
            sku: true,
            name: true,
            quantity: true,
            unitPrice: true,
            discount: true,
            lineTotal: true,
          },
          orderBy: [{ createdAt: 'asc' }, { sku: 'asc' }],
        },
        returns: {
          where: { status: 'approved' },
          select: {
            id: true,
            items: { select: { orderItemId: true, quantity: true } },
          },
        },
      },
    });
    if (!row) return null;
    return {
      ...row,
      subtotal: row.subtotal.toFixed(2),
      discountTotal: row.discountTotal.toFixed(2),
      shippingTotal: row.shippingTotal.toFixed(2),
      total: row.total.toFixed(2),
      items: row.items.map((i) => ({
        ...i,
        unitPrice: i.unitPrice.toFixed(2),
        discount: i.discount.toFixed(2),
        lineTotal: i.lineTotal.toFixed(2),
      })),
    };
  }

  /** PRF-02: read-only orders in a date range for profitability reports (takes limit + 1). */
  async findOrdersForProfitReport(filter: {
    companyIds?: string[];
    channel?: string;
    from: Date;
    toExclusive: Date;
    limit: number;
  }) {
    // In pages: loading the items of ~16k orders at once exceeds PostgreSQL's parameter limit.
    const page = (after: string | undefined, take: number) =>
      this.prisma.order.findMany({
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        where: {
          orderedAt: { gte: filter.from, lt: filter.toExclusive },
          ...(filter.companyIds
            ? { companyId: { in: filter.companyIds } }
            : {}),
          ...(filter.channel ? { channel: filter.channel } : {}),
        },
        select: {
          id: true,
          companyId: true,
          channel: true,
          status: true,
          currency: true,
          subtotal: true,
          discountTotal: true,
          shippingTotal: true,
          total: true,
          orderedAt: true,
          items: {
            select: {
              id: true,
              variantId: true,
              sku: true,
              name: true,
              quantity: true,
              unitPrice: true,
              discount: true,
              lineTotal: true,
            },
            orderBy: [{ createdAt: 'asc' }, { sku: 'asc' }],
          },
          returns: {
            where: { status: 'approved' },
            select: {
              id: true,
              items: { select: { orderItemId: true, quantity: true } },
            },
          },
        },
        orderBy: [{ orderedAt: 'asc' }, { id: 'asc' }],
        take,
      });
    const rows: Awaited<ReturnType<typeof page>> = [];
    for (;;) {
      const take = Math.min(5000, filter.limit + 1 - rows.length);
      const batch = await page(rows.at(-1)?.id, take);
      rows.push(...batch);
      if (batch.length < take || rows.length > filter.limit) break;
    }
    return rows.map((row) => ({
      ...row,
      subtotal: row.subtotal.toFixed(2),
      discountTotal: row.discountTotal.toFixed(2),
      shippingTotal: row.shippingTotal.toFixed(2),
      total: row.total.toFixed(2),
      items: row.items.map((i) => ({
        ...i,
        unitPrice: i.unitPrice.toFixed(2),
        discount: i.discount.toFixed(2),
        lineTotal: i.lineTotal.toFixed(2),
      })),
    }));
  }

  private async createChannelOrder(
    tx: PrismaTx,
    pkg: ChannelPackage,
    deps: { variantIdsByBarcode: Map<string, string>; syncJobId: string },
  ): Promise<string> {
    const customerId = pkg.customer
      ? await this.customers.upsertFromChannel(tx, {
          companyId: pkg.companyId,
          channel: pkg.channel,
          channelAccountId: pkg.channelAccountId,
          ...pkg.customer,
        })
      : null;
    const order = await tx.order.create({
      data: {
        tenantId: TenantContext.requireTenantId(),
        companyId: pkg.companyId,
        customerId,
        channel: pkg.channel,
        channelAccountId: pkg.channelAccountId,
        externalOrderNo: pkg.externalOrderNo,
        status: pkg.status,
        currency: pkg.currency,
        subtotal: D(pkg.subtotal),
        discountTotal: D(pkg.discountTotal),
        channelDiscountTotal: D(pkg.channelDiscountTotal),
        shippingTotal: D('0'),
        total: D(pkg.total),
        orderedAt: pkg.orderedAt,
        slaDeadline: shipByDeadline(pkg.orderedAt),
        ...cargoData(pkg),
        items: {
          create: pkg.lines.map((l) => ({
            variantId: l.barcode
              ? (deps.variantIdsByBarcode.get(l.barcode) ?? null)
              : null,
            externalLineId: l.externalLineId,
            sku: l.sku,
            barcode: normalizeProductBarcode(l.productBarcode),
            name: l.name,
            quantity: l.quantity,
            unitPrice: D(l.unitPrice),
            discount: D(l.discount),
            vatRate: l.vatRate === null ? null : D(l.vatRate),
            lineTotal: D(l.lineTotal),
          })),
        },
        statusHistory: {
          create: {
            toStatus: pkg.status,
            source: 'channel',
            syncJobId: deps.syncJobId,
          },
        },
      },
      select: { id: true },
    });
    const created = await tx.order.findFirstOrThrow({
      where: { id: order.id },
      select: DETAIL_FIELDS,
    });
    await this.audit.record(
      {
        action: 'CREATE',
        module: MODULE,
        entityType: ENTITY,
        entityId: order.id,
        after: detail(created),
      },
      tx,
    );
    return order.id;
  }
}

class ChannelTransitionRefused extends Error {
  constructor(readonly reason: 'invalid' | 'conflict') {
    super(reason);
  }
}

/** restocked: +1 return movement; not_stocked: line never consumed stock (recorded, no movement). */
export type ChannelReturnResult =
  'restocked' | 'not_stocked' | 'unchanged' | 'order_missing';

export type ChannelApplyResult =
  | 'created'
  | 'created_unreserved'
  | 'updated'
  | 'status_changed'
  | 'status_refused'
  | 'unchanged';

/** One marketplace package, already validated by the channel adapter. Amounts are 2-digit strings. */
/** Cargo columns from a channel package; nothing when the channel does not report cargo. */
function cargoData(pkg: ChannelPackage) {
  if (pkg.cargo === undefined) return {};
  return {
    cargoProvider: pkg.cargo?.provider ?? null,
    trackingNo: pkg.cargo?.trackingNo ?? null,
    trackingUrl: pkg.cargo?.trackingUrl ?? null,
  };
}

/** Normalizes a physical product barcode for order_items.barcode (trim, empty -> null, 100 chars). */
function normalizeProductBarcode(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replaceAll('\0', '').trim();
  if (trimmed === '') return null;
  const capped = Array.from(trimmed).slice(0, 100).join('').trim();
  return capped === '' ? null : capped;
}

export interface ChannelPackage {
  companyId: string;
  channel: string;
  channelAccountId: string;
  externalOrderNo: string;
  status: OrderStatus;
  currency: string;
  subtotal: string;
  discountTotal: string;
  channelDiscountTotal: string;
  total: string;
  orderedAt: Date;
  lines: {
    externalLineId: string;
    barcode: string | null;
    /** Physical product barcode reported by the channel (distinct from the matching key `barcode`). */
    productBarcode?: string | null;
    sku: string;
    name: string;
    quantity: number;
    unitPrice: string;
    discount: string;
    vatRate: string | null;
    lineTotal: string;
  }[];
  /** SHP-02: undefined = channel does not report cargo; null = not assigned yet. */
  cargo?: {
    provider: string | null;
    trackingNo: string;
    trackingUrl: string | null;
  } | null;
  /** CRM-01: undefined/null = no customer reported. Personal data: never log. */
  customer?: {
    externalCustomerId: string;
    city: string | null;
    district: string | null;
    pii: CustomerPii;
  } | null;
}

/** The caller's data as the customer record keeps it. */
function manualPii(c: NonNullable<CreateOrderDto['customer']>): CustomerPii {
  return {
    firstName: c.firstName,
    lastName: c.lastName ?? null,
    email: c.email ?? null,
    phone: c.phone,
    shipping: {
      fullName: [c.firstName, c.lastName].filter(Boolean).join(' '),
      address: c.address ?? null,
      city: c.city ?? null,
      district: c.district ?? null,
      postalCode: null,
      phone: c.phone,
    },
    invoice: null,
  };
}
