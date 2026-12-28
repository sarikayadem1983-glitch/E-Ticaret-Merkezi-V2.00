// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import ProfitReportPage from './page';

const { bffMock, requestMock } = vi.hoisted(() => ({
  bffMock: vi.fn(),
  requestMock: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    bff: (...args: unknown[]) => bffMock(...args),
    request: (...args: unknown[]) => requestMock(...args),
  };
});

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';

const SESSION: SessionInfo = {
  user: {
    id: 'user-1',
    tenantId: 'tenant-1',
    name: 'Test User',
    email: 'test@example.com',
    permissions: ['*'],
    tenant: { id: 'tenant-1', name: 'Test Store', slug: 'test-store' },
  },
  selectedCompanyId: COMPANY_ID,
};

describe('ProfitReportPage missing cost split and auto-link', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockResolvedValue({ data: SESSION });
  });

  afterEach(() => {
    cleanup();
  });

  it('splits unlinked and missing-cost warnings, marks profit/margin with "eksik veriyle" without green, and runs dry-run then apply', async () => {
    bffMock.mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith('profit/report?')) {
        return {
          data: [],
          meta: {
            from: '2026-12-01',
            to: '2026-12-28',
            groupBy: 'product',
            excludedStatuses: ['cancelled'],
            commissionEstimated: true,
            costBasis: 'current_purchase_cost',
            totals: [
              {
                currency: 'TRY',
                orders: 10,
                units: 12,
                returnedUnits: 0,
                netRevenue: '4000.00',
                totalCost: '3000.00',
                netProfit: '1000.00',
                marginPct: '25.00',
                missingCostItems: 5,
                unlinkedItems: 2,
              },
            ],
          },
        };
      }
      if (path === 'orders/items/auto-link' && opts?.method === 'POST') {
        const body = opts.body as { company_id: string; dry_run: boolean };
        if (body.dry_run) {
          return { data: { matched: 4, linked: 0, ambiguous: 1, unmatched: 2 } };
        }
        return { data: { matched: 4, linked: 4, ambiguous: 1, unmatched: 2 } };
      }
      return { data: [] };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <ProfitReportPage />
      </QueryClientProvider>,
    );

    const unlinkedMsg = await screen.findByText(/kalem ürüne bağlı değil/);
    expect(unlinkedMsg.textContent).toContain('2');
    const missingCostMsg = screen.getByText(/kalemin alış maliyeti yok/);
    expect(missingCostMsg.textContent).toContain('3');

    // Profit and margin cards show "eksik veriyle" and do not use green success classes.
    const badges = screen.getAllByText('eksik veriyle');
    expect(badges.length).toBeGreaterThanOrEqual(2);
    const profitValue = screen.getByText('1.000,00 ₺');
    const marginValue = screen.getByText('%25.00');
    expect(profitValue.className).not.toContain('emerald');
    expect(marginValue.className).not.toContain('emerald');

    // Click auto-link: runs dry_run first, shows confirmation preview, then real call on confirm.
    fireEvent.click(screen.getByRole('button', { name: /Ürünlere otomatik bağla/ }));

    await screen.findByText('4 kalem bağlanacak, 1 belirsiz, 2 eşleşmedi');
    expect(bffMock).toHaveBeenCalledWith('orders/items/auto-link', {
      method: 'POST',
      body: { company_id: COMPANY_ID, dry_run: true },
    });

    const reportsBefore = bffMock.mock.calls.filter((c) =>
      String(c[0]).startsWith('profit/report?'),
    ).length;

    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));

    await waitFor(() => {
      expect(bffMock).toHaveBeenCalledWith('orders/items/auto-link', {
        method: 'POST',
        body: { company_id: COMPANY_ID, dry_run: false },
      });
    });

    await waitFor(() => {
      const reportsAfter = bffMock.mock.calls.filter((c) =>
        String(c[0]).startsWith('profit/report?'),
      ).length;
      expect(reportsAfter).toBeGreaterThan(reportsBefore);
    });
  });

  it('asks for a company before dry-run when no company is selected', async () => {
    const noCompanySession: SessionInfo = { ...SESSION, selectedCompanyId: null };
    requestMock.mockResolvedValue({ data: noCompanySession });
    bffMock.mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith('profit/report?')) {
        return {
          data: [],
          meta: {
            from: '2026-12-01',
            to: '2026-12-28',
            groupBy: 'product',
            excludedStatuses: ['cancelled'],
            commissionEstimated: true,
            costBasis: 'current_purchase_cost',
            totals: [
              {
                currency: 'TRY',
                orders: 2,
                units: 2,
                returnedUnits: 0,
                netRevenue: '200.00',
                totalCost: '100.00',
                netProfit: '100.00',
                marginPct: '50.00',
                missingCostItems: 2,
                unlinkedItems: 2,
              },
            ],
          },
        };
      }
      if (path === 'orders/items/auto-link' && opts?.method === 'POST') {
        return { data: { matched: 2, linked: 0, ambiguous: 0, unmatched: 0 } };
      }
      return { data: [] };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: noCompanySession });

    render(
      <QueryClientProvider client={qc}>
        <ProfitReportPage />
      </QueryClientProvider>,
    );

    const autoBtn = await screen.findByRole('button', { name: /Ürünlere otomatik bağla/ });
    fireEvent.click(autoBtn);

    const dialogCompanySelect = (await screen.findByLabelText('Firma', {
      selector: '#auto-link-company',
    })) as HTMLSelectElement;
    await within(dialogCompanySelect).findByRole('option', { name: 'Acme A.Ş.' });
    fireEvent.change(dialogCompanySelect, { target: { value: COMPANY_ID } });
    fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));

    await screen.findByText('2 kalem bağlanacak, 0 belirsiz, 0 eşleşmedi');
    expect(bffMock).toHaveBeenCalledWith('orders/items/auto-link', {
      method: 'POST',
      body: { company_id: COMPANY_ID, dry_run: true },
    });
  });
});
