// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import FinancePage from './page';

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

describe('FinancePage missing-cost and unsettled settlement display', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockResolvedValue({ data: SESSION });
  });

  afterEach(() => {
    cleanup();
  });

  it('splits P&L missing cost notice, hides green on incomplete profit, and renders unsettled rows neutrally', async () => {
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith('profit/report?')) {
        return {
          data: [
            {
              currency: 'TRY',
              netRevenue: '1000.00',
              grossRevenue: '1000.00',
              productCost: '400.00',
              commissionCost: '100.00',
              shippingCost: '0.00',
              returnCost: '0.00',
              otherCost: '0.00',
              netProfit: '500.00',
              missingCostItems: 4,
              unlinkedItems: 1,
            },
          ],
        };
      }
      if (path.startsWith(`companies/${COMPANY_ID}/settlements/reconciliation`)) {
        return {
          data: {
            rows: [
              {
                orderId: 'order-1',
                channel: 'trendyol',
                externalOrderNo: 'TY-2002',
                expectedNet: '800.00',
                paidNet: '0.00',
                discrepancy: '-800.00',
                status: 'unsettled',
              },
            ],
            summary: {
              orderCount: 1,
              matchedCount: 0,
              underpaidCount: 0,
              overpaidCount: 0,
              unsettledCount: 1,
              unmatchedSettlementCount: 0,
              totalExpectedNet: '800.00',
              totalPaidNet: '0.00',
              totalDiscrepancy: '-800.00',
              totalAwaitingGross: '800.00',
            },
          },
        };
      }
      return { data: [] };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <FinancePage />
      </QueryClientProvider>,
    );

    await screen.findByText('eksik veriyle');
    const netLabel = screen.getByText('Net kâr').closest('div');
    const netValue = netLabel?.querySelector('dd');
    expect(netValue).not.toBeNull();
    expect(netValue?.className).not.toContain('finance-green');

    expect(screen.getByText(/kalem ürüne bağlı değil/).textContent).toContain('1');
    expect(screen.getByText(/kalemin alış maliyeti yok/).textContent).toContain('3');
    expect(screen.getByRole('button', { name: /Ürünlere otomatik bağla/ })).toBeTruthy();

    expect(screen.getByText('Bu dönem için hakediş verisi gelmedi.')).toBeTruthy();
    expect(screen.getByText(/Hakediş bekleyen:/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Kâr-zarar \(\d{2}\.\d{2}\.\d{4} – \d{2}\.\d{2}\.\d{4}\)/ })).toBeTruthy();
    expect(screen.queryByText(/COGS/)).toBeNull();
    expect(screen.getByText('1.000,00 ₺')).toBeTruthy();

    const row = screen.getByText('TY-2002').closest('tr');
    expect(row).not.toBeNull();
    const badge = row!.querySelector('span.rounded-full');
    expect(badge?.textContent).toBe('Hakediş bekleniyor');
    expect(badge?.className).toContain('bg-slate-100');
    expect(badge?.className).not.toContain('danger-red');
  });
});
