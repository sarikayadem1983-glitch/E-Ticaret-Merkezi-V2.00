// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE } from '@/hooks/use-company-filter';
import type { Product, SessionInfo } from '@/lib/types';
import ProductsPage from './page';

const { bffMock, requestMock, searchParamsRef } = vi.hoisted(() => ({
  bffMock: vi.fn(),
  requestMock: vi.fn(),
  searchParamsRef: { current: new URLSearchParams() },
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
  useSearchParams: () => searchParamsRef.current,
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
    searchParamsRef.current = new URLSearchParams();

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

  it('shows out-of-stock variant count in red and only shows "Sorun yok" when both counts are zero', async () => {
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return { data: [{ id: GLOBAL_COMPANY_ID, legalName: 'Acme A.Ş.' }], meta: { page: 1, per_page: 100, total: 1 } };
      }
      if (path.startsWith('categories?') || path.startsWith('brands?')) {
        return { data: [], meta: { page: 1, per_page: 100, total: 0 } };
      }
      if (path.startsWith('stock-levels/low')) {
        return { data: [], meta: { outOfStock: 3 } };
      }
      if (path.startsWith('products?')) {
        return { data: [], meta: { page: 1, per_page: 10, total: 0 } };
      }
      return { data: [] };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <ProductsPage />
      </QueryClientProvider>,
    );

    const hint = await screen.findByText('3 varyant stoksuz');
    expect(hint.className).toContain('text-red-600');
    expect(screen.queryByText('Sorun yok')).toBeNull();
  });

  it('shows "fiyat yok" instead of a loss when priceSource is none and excludes it from loss/target filters', async () => {
    const makeProduct = (id: string, name: string, variantId: string, sku: string): Product => ({
      id,
      companyId: GLOBAL_COMPANY_ID,
      categoryId: null,
      brandId: null,
      name,
      description: null,
      status: 'active',
      vatRate: '20',
      variants: [
        {
          id: variantId,
          productId: id,
          sku,
          barcode: null,
          desi: '1',
          attributes: [],
          prices: [],
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });

    const noPriceProduct = makeProduct('p-noprice', 'Fiyatsız Ürün', 'v-noprice', 'SKU-NP');
    const lossProduct = makeProduct('p-loss', 'Zararlı Ürün', 'v-loss', 'SKU-LOSS');

    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return { data: [{ id: GLOBAL_COMPANY_ID, legalName: 'Acme A.Ş.' }], meta: { page: 1, per_page: 100, total: 1 } };
      }
      if (path.startsWith('categories?') || path.startsWith('brands?')) {
        return { data: [], meta: { page: 1, per_page: 100, total: 0 } };
      }
      if (path.startsWith('stock-levels/low')) {
        return { data: [], meta: { outOfStock: 0 } };
      }
      if (path.startsWith('products?')) {
        const qs = new URLSearchParams(path.split('?')[1]);
        const perPage = Number(qs.get('per_page') ?? 10);
        return {
          data: perPage === 1 ? [] : [noPriceProduct, lossProduct],
          meta: { page: 1, per_page: perPage, total: 2 },
        };
      }
      if (path.startsWith('profit/products/v-noprice')) {
        return {
          data: {
            variantId: 'v-noprice',
            currency: 'TRY',
            salePrice: null,
            priceSource: 'none',
            purchaseCost: '50.00',
            missingCost: false,
            desi: '1',
            result: { netProfit: '-80.00', marginPct: '0.00' },
          },
        };
      }
      if (path.startsWith('profit/products/v-loss')) {
        return {
          data: {
            variantId: 'v-loss',
            currency: 'TRY',
            salePrice: '60.00',
            priceSource: 'channel',
            purchaseCost: '80.00',
            missingCost: false,
            desi: '1',
            result: { netProfit: '-30.00', marginPct: '-50.00' },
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
        <ProductsPage />
      </QueryClientProvider>,
    );

    await screen.findByText('fiyat yok');
    await screen.findByText('-30,00 ₺');
    expect(screen.queryByText(/-80,00/)).toBeNull();
    expect(screen.getAllByText('Fiyatsız Ürün').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Zararlı Ürün').length).toBeGreaterThan(0);

    const quickSelect = screen.getByLabelText('Hızlı filtre');
    fireEvent.change(quickSelect, { target: { value: 'loss' } });
    expect(screen.queryByText('Fiyatsız Ürün')).toBeNull();
    expect(screen.getAllByText('Zararlı Ürün').length).toBeGreaterThan(0);
    expect(screen.getByText(/Yalnız bu sayfadaki kayıtlar süzülür/)).toBeTruthy();

    await waitFor(() => {
      const listCalls = bffMock.mock.calls
        .map((c) => String(c[0]))
        .filter((p) => p.startsWith('products?') && !p.includes('per_page=1&') && !p.endsWith('per_page=1'));
      expect(listCalls.some((c) => new URLSearchParams(c.split('?')[1]).get('per_page') === '100')).toBe(true);
    });

    fireEvent.change(quickSelect, { target: { value: 'target' } });
    expect(screen.queryByText('Fiyatsız Ürün')).toBeNull();
    expect(screen.getAllByText('Zararlı Ürün').length).toBeGreaterThan(0);
  });

  it('reads initial search query from /products?search= parameter', async () => {
    searchParamsRef.current = new URLSearchParams('search=kalem');

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <ProductsPage />
      </QueryClientProvider>,
    );

    const searchInput = screen.getByLabelText('Ürün ara') as HTMLInputElement;
    expect(searchInput.value).toBe('kalem');

    await waitFor(() => {
      const calls = bffMock.mock.calls
        .map((c) => String(c[0]))
        .filter((p) => p.startsWith('products?'));
      expect(
        calls.some((c) => new URLSearchParams(c.split('?')[1]).get('search') === 'kalem'),
      ).toBe(true);
    });
  });
});
