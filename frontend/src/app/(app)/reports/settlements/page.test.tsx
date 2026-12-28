// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import SettlementsReconciliationPage from './page';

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

describe('SettlementsReconciliationPage unsettled handling', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockResolvedValue({ data: SESSION });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows neutral "Hakediş bekleniyor" with dashes, awaiting gross summary, settled-only discrepancy, and empty settlement notice', async () => {
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith(`companies/${COMPANY_ID}/settlements/reconciliation`)) {
        return {
          data: {
            rows: [
              {
                orderId: 'order-1',
                channel: 'trendyol',
                externalOrderNo: 'TY-1001',
                orderStatus: 'delivered',
                orderedAt: '2026-12-20T10:00:00Z',
                currency: 'TRY',
                orderGross: '1500.00',
                commissionTotal: '0.00',
                deductionTotal: '0.00',
                expectedNet: '1500.00',
                paidNet: '0.00',
                discrepancy: '-1500.00',
                status: 'unsettled',
                settlementCount: 0,
              },
            ],
            unmatchedSettlements: [],
            summary: {
              orderCount: 1,
              matchedCount: 0,
              underpaidCount: 0,
              overpaidCount: 0,
              unsettledCount: 1,
              unmatchedSettlementCount: 0,
              totalOrderGross: '1500.00',
              totalCommission: '0.00',
              totalDeduction: '0.00',
              totalExpectedNet: '1500.00',
              totalPaidNet: '0.00',
              totalDiscrepancy: '-1500.00',
              totalUnmatchedNet: '0.00',
              totalAwaitingGross: '1500.00',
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
        <SettlementsReconciliationPage />
      </QueryClientProvider>,
    );

    await screen.findByText('Bu dönem için hakediş verisi gelmedi.');
    expect(screen.getByText('Hakediş bekleyen: 1.500,00 ₺')).toBeTruthy();

    // Total discrepancy counts settled orders only (0,00 ₺, not -1.500,00 ₺).
    expect(screen.queryByText('-1.500,00 ₺')).toBeNull();

    // Unsettled row has neutral gray badge and dashes for commission and discrepancy.
    const row = screen.getByText('TY-1001').closest('tr');
    expect(row).not.toBeNull();
    const cells = row!.querySelectorAll('td');
    expect(cells[4].textContent).toBe('—'); // Commission
    expect(cells[8].textContent).toBe('—'); // Discrepancy
    expect(cells[8].className).not.toContain('text-red-600');
    const badge = cells[9].querySelector('[data-slot="badge"]') ?? cells[9].firstElementChild;
    expect(badge?.textContent).toBe('Hakediş bekleniyor');
    expect(badge?.className).toContain('bg-slate-100');
  });
});
