import { type EInvoice, type InvoiceTone, invoiceState } from '@/lib/e-invoice';
import { cn } from '@/lib/utils';

const TONE_STYLE: Record<InvoiceTone, string> = {
  neutral: 'bg-slate-50 text-slate-700 ring-slate-200',
  progress: 'bg-sky-50 text-sky-800 ring-sky-200',
  success: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-red-800 ring-red-200',
};

export function InvoiceStateBadge({
  invoice,
}: {
  invoice: Pick<EInvoice, 'status' | 'issueState'>;
}) {
  const s = invoiceState(invoice);
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1',
        TONE_STYLE[s.tone],
      )}
    >
      {s.label}
    </span>
  );
}
