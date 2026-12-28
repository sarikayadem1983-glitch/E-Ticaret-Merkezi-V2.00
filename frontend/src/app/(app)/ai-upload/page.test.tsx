// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import AiUploadPage from './page';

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
  usePathname: () => '/ai-upload',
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

describe('AiUploadPage (item 9)', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockResolvedValue({ data: SESSION });
  });

  afterEach(() => {
    cleanup();
  });

  it('disables single and bulk generate buttons with quota notice when monthly quota is full and removes "(AIU-03)"', async () => {
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith('products?')) {
        return {
          data: [
            {
              id: 'p-1',
              companyId: COMPANY_ID,
              categoryId: null,
              brandId: null,
              name: 'Örnek Ürün',
              description: null,
              status: 'active',
              vatRate: '20',
              variants: [],
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-01T00:00:00Z',
            },
          ],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path === 'ai-upload/usage') {
        return {
          data: {
            period: '2026-12',
            limit: 100,
            requestsCount: 100,
            totalTokens: 50000,
            totalCostKurus: 1200,
          },
        };
      }
      if (path.includes('/ai-upload/suggestions')) {
        return { data: [] };
      }
      return { data: [] };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <AiUploadPage />
      </QueryClientProvider>,
    );

    const notices = await screen.findAllByText('Aylık AI kotası doldu, ay başında yenilenir.');
    expect(notices.length).toBeGreaterThanOrEqual(1);

    const singleBtn = screen.getByRole('button', { name: 'Öneri Üret' }) as HTMLButtonElement;
    const bulkBtn = screen.getByRole('button', { name: /Ürün İçin Toplu Üret/ }) as HTMLButtonElement;
    expect(singleBtn.disabled).toBe(true);
    expect(bulkBtn.disabled).toBe(true);

    expect(screen.getByRole('heading', { name: 'Toplu Zenginleştirme' })).toBeTruthy();
    expect(screen.queryByText(/AIU-03/)).toBeNull();
  });
});
