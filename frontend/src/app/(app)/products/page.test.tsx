// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE } from '@/hooks/use-company-filter';
import type { SessionInfo } from '@/lib/types';
import ProductsPage from './page';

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
  usePathname: () => '/products',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const GLOBAL_COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY_ID = '22222222-2222-4222-8222-222222222222';

const SESSION: SessionInfo = {
  user: {
    id: 'user-1',
    tenantId: 'tenant-1',
    name: 'Test User',
    email: 'test@example.com',
    permissions: ['*'],
    tenant: { id: 'tenant-1', name: 'Test Store', slug: 'test-store' },
  },
  selectedCompanyId: GLOBAL_COMPANY_ID,
};

describe('ProductsPage global company filter', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();

    requestMock.mockResolvedValue({ data: SESSION });
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [
            { id: GLOBAL_COMPANY_ID, legalName: 'Acme A.Ş.' },
            { id: OTHER_COMPANY_ID, legalName: 'Beta Ltd.' },
          ],
          meta: { page: 1, per_page: 100, total: 2 },
        };
      }
      if (path.startsWith('categories?')) {
        return {
          data: [{ id: 'cat-1', parentId: null, name: 'Elektronik', slug: 'elektronik' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith('brands?')) {
        return { data: [], meta: { page: 1, per_page: 100, total: 0 } };
      }
      if (path.startsWith('stock-levels/low')) {
        return { data: [] };
      }
      if (path.startsWith('products?')) {
        return {
          data: [],
          meta: { page: 1, per_page: 10, total: 0 },
        };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('sends company_id on list, counts, category chips and low stock requests and disables the selector when globally selected', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <ProductsPage />
      </QueryClientProvider>,
    );

    const companySelect = screen.getByLabelText('Firma') as HTMLSelectElement;
    expect(companySelect.disabled).toBe(true);
    expect(companySelect.getAttribute('title')).toBe(LOCKED_COMPANY_TITLE);

    await waitFor(() => {
      expect(companySelect.value).toBe(GLOBAL_COMPANY_ID);
    });

    await waitFor(() => {
      const productCalls = bffMock.mock.calls
        .map((c) => String(c[0]))
        .filter((p) => p.startsWith('products?'));
      // Main list + all/active/draft cards + Electronics category chip.
      expect(productCalls.length).toBeGreaterThanOrEqual(5);
      for (const call of productCalls) {
        const qs = new URLSearchParams(call.split('?')[1]);
        expect(qs.get('company_id')).toBe(GLOBAL_COMPANY_ID);
      }

      const lowStockCalls = bffMock.mock.calls
        .map((c) => String(c[0]))
        .filter((p) => p.startsWith('stock-levels/low'));
      expect(lowStockCalls.length).toBeGreaterThanOrEqual(1);
      for (const call of lowStockCalls) {
        const qs = new URLSearchParams(call.split('?')[1]);
        expect(qs.get('company_id')).toBe(GLOBAL_COMPANY_ID);
      }
    });
  });
});
