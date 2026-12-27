import { bff, downloadFile, errorMessage } from '@/lib/api';
import { markLabelsPrinted } from '@/lib/label-printed';
import type { Order } from '@/lib/types';

export interface BulkFailure {
  label: string;
  message: string;
}

export interface BulkResult {
  ok: number;
  failed: BulkFailure[];
}

export const orderLabel = (o: Order): string => o.externalOrderNo ?? `#${o.id.slice(0, 8)}`;

/** Runs one order at a time (marketplace and e-invoice calls are rate limited). */
export async function runSequential(
  orders: Order[],
  fn: (o: Order) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
): Promise<BulkResult> {
  const result: BulkResult = { ok: 0, failed: [] };
  for (const [i, o] of orders.entries()) {
    try {
      await fn(o);
      result.ok += 1;
    } catch (e) {
      result.failed.push({ label: orderLabel(o), message: errorMessage(e) });
    }
    onProgress?.(i + 1, orders.length);
  }
  return result;
}

/** Creates the draft and issues it (live GİB submission through the integrator). */
export async function issueInvoice(o: Order): Promise<void> {
  const draft = await bff<{ data: { id: string } }>('e-invoices', {
    method: 'POST',
    body: { orderId: o.id },
  });
  await bff(`e-invoices/${draft.data.id}/issue`, { method: 'POST' });
}

export const canCargoLabel = (o: Order): boolean =>
  o.channel === 'trendyol' && o.trackingNo !== null;

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export async function saveCargoLabel(o: Order): Promise<void> {
  if (!canCargoLabel(o)) {
    throw new Error('Yalnız takip numaralı Trendyol siparişlerinin kargo etiketi indirilebilir.');
  }
  const { blob, fileName } = await downloadFile(`orders/${o.id}/cargo-label`);
  saveBlob(blob, fileName);
  markLabelsPrinted([o.id]);
}

/** The order has an issued invoice (status moves to invoiced, then shipped/delivered). */
export const hasInvoice = (o: Order): boolean =>
  o.status === 'invoiced' || o.status === 'shipped' || o.status === 'delivered';

/** Permanent PDF link of the order's sent invoice (integrator, read-only). */
export async function invoicePdfUrl(o: Order): Promise<string> {
  const r = await bff<{ data: { url: string } }>(`orders/${o.id}/invoice-link`);
  if (!/^https:\/\//i.test(r.data.url)) throw new Error('Geçersiz fatura bağlantısı');
  return r.data.url;
}

/** Orders an invoice can be issued for (no dead calls to the integrator). */
export const canIssueInvoice = (o: Order): boolean =>
  o.currency === 'TRY' &&
  !o.invoiceHoldAt &&
  !['cancelled', 'unsupplied', 'invoiced', 'returned'].includes(o.status);
