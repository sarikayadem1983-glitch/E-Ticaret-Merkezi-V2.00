/**
 * EFT-03: Turkish e-Belge legal cancellation windows and credit note (iade faturası) rules.
 * Pure, deterministic, Decimal-based (no I/O).
 *
 * Legal windows (Europe/Istanbul calendar days from `sentAt`):
 * - e-Fatura (`efatura`): 8 days (TTK m. 21/2 is the buyer's objection period). e-Fatura
 *   cancellation needs the buyer's consent via the portal, so the system never cancels it
 *   automatically; the user records the portal result (`/cancel/resolve`). After 8 days a
 *   credit note (`IADE`) is the expected route.
 * - e-Arşiv (`earsiv`): 7 days. After 7 days, direct cancellation is refused; a credit note
 *   (`IADE`) must be issued instead.
 */
import { Prisma } from '../../generated/prisma/client.js';
import type { InvoiceLine } from './invoice-calc.js';
import type { InvoiceKindCode } from './../providers/e-invoice-provider.js';

const D = (v: string | number) => new Prisma.Decimal(v);
const ROUND = Prisma.Decimal.ROUND_HALF_UP;
const r2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, ROUND);

export const EFATURA_CANCEL_DAYS = 8;
export const EARSIV_CANCEL_DAYS = 7;

export function cancelWindowDays(kind: InvoiceKindCode | null): number {
  return kind === 'efatura' ? EFATURA_CANCEL_DAYS : EARSIV_CANCEL_DAYS;
}

/** Calendar day index in Europe/Istanbul (UTC+3, no DST since 2016). */
function istanbulDayIndex(d: Date): number {
  return Math.floor((d.getTime() + 3 * 3600_000) / 86_400_000);
}

export interface CancelEligibility {
  allowed: boolean;
  code?:
    | 'EINVOICE_NOT_SENT'
    | 'EINVOICE_ALREADY_CANCELLED'
    | 'EINVOICE_CANCEL_WINDOW_EXPIRED';
  message?: string;
  daysElapsed?: number;
  maxDays?: number;
}

export function checkCancelEligibility(
  invoice: {
    status: string;
    kind: InvoiceKindCode | null;
    sentAt: Date | null;
    cancelledAt: Date | null;
  },
  now: Date = new Date(),
): CancelEligibility {
  if (invoice.status === 'cancelled' || invoice.cancelledAt !== null) {
    return {
      allowed: false,
      code: 'EINVOICE_ALREADY_CANCELLED',
      message: 'Fatura zaten iptal edilmiş',
    };
  }
  if (invoice.status !== 'sent' || invoice.sentAt === null) {
    return {
      allowed: false,
      code: 'EINVOICE_NOT_SENT',
      message:
        'Yalnızca kesilmiş (gönderilmiş) faturalar iptal edilebilir; taslak için taslak iptali kullanın',
    };
  }
  const maxDays = cancelWindowDays(invoice.kind);
  const daysElapsed = Math.max(
    0,
    istanbulDayIndex(now) - istanbulDayIndex(invoice.sentAt),
  );
  if (daysElapsed > maxDays) {
    const label = invoice.kind === 'efatura' ? 'e-Fatura' : 'e-Arşiv';
    return {
      allowed: false,
      code: 'EINVOICE_CANCEL_WINDOW_EXPIRED',
      message: `${label} iptal süresi (${maxDays} gün) dolmuş (${daysElapsed} gün geçti); bunun yerine iade faturası oluşturun`,
      daysElapsed,
      maxDays,
    };
  }
  return { allowed: true, daysElapsed, maxDays };
}

export class CreditNoteRuleError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CreditNoteRuleError';
  }
}

export interface CreditNoteLineSelection {
  /** 0-based index into the original invoice's lines. */
  index: number;
  quantity: number;
}

/**
 * Builds the credit note lines and exact Decimal totals from the original invoice lines.
 * When `selections` is omitted, the full invoice is credited; otherwise only selected lines
 * with proportional net/VAT/gross/discount (ROUND_HALF_UP, lineNet + lineVat === lineGross).
 */
export function buildCreditNoteLines(
  originalLines: readonly InvoiceLine[],
  selections?: readonly CreditNoteLineSelection[],
): {
  lines: InvoiceLine[];
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  discountTotal: string;
} {
  if (originalLines.length === 0) {
    throw new CreditNoteRuleError(
      'EINVOICE_EMPTY_LINES',
      'Orijinal faturada iade edilecek kalem yok',
    );
  }

  const chosen: InvoiceLine[] = [];
  if (!selections || selections.length === 0) {
    for (const l of originalLines) chosen.push({ ...l });
  } else {
    const seen = new Set<number>();
    for (const sel of selections) {
      if (seen.has(sel.index)) {
        throw new CreditNoteRuleError(
          'EINVOICE_CREDIT_NOTE_DUPLICATE_LINE',
          `Kalem #${sel.index} birden fazla kez seçilmiş`,
        );
      }
      seen.add(sel.index);
      const orig = originalLines[sel.index];
      if (!orig) {
        throw new CreditNoteRuleError(
          'EINVOICE_CREDIT_NOTE_LINE_NOT_FOUND',
          `Orijinal faturada #${sel.index} numaralı kalem yok`,
        );
      }
      if (!Number.isInteger(sel.quantity) || sel.quantity <= 0) {
        throw new CreditNoteRuleError(
          'EINVOICE_CREDIT_NOTE_INVALID_QTY',
          'İade adedi pozitif tam sayı olmalıdır',
        );
      }
      const origQty = D(orig.quantity);
      const selQty = D(sel.quantity);
      if (selQty.gt(origQty)) {
        throw new CreditNoteRuleError(
          'EINVOICE_CREDIT_NOTE_EXCEEDS',
          `Kalem #${sel.index} için iade adedi (${sel.quantity}) fatura adedini (${orig.quantity}) aşamaz`,
        );
      }
      if (selQty.eq(origQty)) {
        chosen.push({ ...orig });
      } else {
        const ratio = selQty.div(origQty);
        const gross = r2(D(orig.lineGross).mul(ratio));
        const net = r2(D(orig.lineNet).mul(ratio));
        const vat = gross.minus(net);
        const discount = r2(D(orig.discountGross).mul(ratio));
        chosen.push({
          ...orig,
          quantity: String(sel.quantity),
          lineNet: net.toFixed(2),
          lineVat: vat.toFixed(2),
          lineGross: gross.toFixed(2),
          discountGross: discount.toFixed(2),
        });
      }
    }
  }

  let netSum = D(0);
  let vatSum = D(0);
  let grossSum = D(0);
  let discountSum = D(0);
  for (const l of chosen) {
    netSum = netSum.plus(D(l.lineNet));
    vatSum = vatSum.plus(D(l.lineVat));
    grossSum = grossSum.plus(D(l.lineGross));
    discountSum = discountSum.plus(D(l.discountGross));
  }

  return {
    lines: chosen,
    netTotal: netSum.toFixed(2),
    vatTotal: vatSum.toFixed(2),
    grossTotal: grossSum.toFixed(2),
    discountTotal: discountSum.toFixed(2),
  };
}
