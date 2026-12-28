// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import CampaignsPage from './page';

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

vi.mock('next/navigation', () => ({
  usePathname: () => '/campaigns',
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

describe('CampaignsPage channel lists (item 18)', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockResolvedValue({ data: SESSION });
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith('products?')) {
        return { data: [], meta: { page: 1, per_page: 100, total: 0 } };
      }
      if (path.includes('/campaigns')) {
        return { data: [] };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('lists only the four connectable channels plus web with Turkish labels', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <CampaignsPage />
      </QueryClientProvider>,
    );

    const filterSelect = await screen.findByLabelText('Kanal Filtresi');
    const filterLabels = within(filterSelect)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(filterLabels).toEqual([
      'Tüm Kanallar',
      'Trendyol',
      'Hepsiburada',
      'N11',
      'Amazon TR',
      'Web sitesi',
    ]);

    const targetSelect = screen.getByLabelText('Hedef Kanal');
    const targetLabels = within(targetSelect)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(targetLabels).toEqual(['Trendyol', 'Hepsiburada', 'N11', 'Amazon TR', 'Web sitesi']);
  });
});
