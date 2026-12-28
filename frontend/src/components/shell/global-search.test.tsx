// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import { GlobalSearch } from './global-search';

const { bffMock, requestMock, routerPush } = vi.hoisted(() => ({
  bffMock: vi.fn(),
  requestMock: vi.fn(),
  routerPush: vi.fn(),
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
  useRouter: () => ({ push: routerPush, replace: vi.fn() }),
}));

const SESSION: SessionInfo = {
  user: {
    id: 'user-1',
    tenantId: 'tenant-1',
    name: 'Test User',
    email: 'test@example.com',
    permissions: ['*'],
    tenant: { id: 'tenant-1', name: 'Test Store', slug: 'test-store' },
    canManageUsers: true,
  },
  selectedCompanyId: null,
};

function renderSearch() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(keys.session, { data: SESSION });
  return render(
    <QueryClientProvider client={qc}>
      <GlobalSearch />
    </QueryClientProvider>,
  );
}

describe('GlobalSearch (item 8)', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    routerPush.mockReset();
    requestMock.mockResolvedValue({ data: SESSION });
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('orders?')) {
        return {
          data: [
            {
              id: 'ord-1',
              companyId: 'c-1',
              channel: 'trendyol',
              channelAccountId: null,
              externalOrderNo: 'TY-5001',
              status: 'created',
              currency: 'TRY',
              subtotal: '100.00',
              discountTotal: '0.00',
              channelDiscountTotal: '0.00',
              shippingTotal: '0.00',
              total: '100.00',
              orderedAt: '2026-12-20T10:00:00Z',
              cargoProvider: null,
              trackingNo: null,
              trackingUrl: null,
              netProfit: null,
              profitMargin: null,
              exceptionType: null,
              slaDeadline: null,
              invoiceHoldAt: null,
              invoiceHoldNote: null,
              suggestedCarrier: null,
              suggestedCarrierNote: null,
              createdAt: '2026-12-20T10:00:00Z',
              updatedAt: '2026-12-20T10:00:00Z',
            },
          ],
          meta: { page: 1, per_page: 5, total: 1 },
        };
      }
      if (path.startsWith('products?')) {
        return {
          data: [
            {
              id: 'prod-1',
              companyId: 'c-1',
              categoryId: null,
              brandId: null,
              name: 'Fatura Kağıdı',
              description: null,
              status: 'active',
              vatRate: '20',
              variants: [
                {
                  id: 'var-1',
                  productId: 'prod-1',
                  sku: 'SKU-FAT-1',
                  barcode: null,
                  attributes: [],
                  prices: [],
                  createdAt: '2026-12-20T10:00:00Z',
                  updatedAt: '2026-12-20T10:00:00Z',
                },
              ],
              createdAt: '2026-12-20T10:00:00Z',
              updatedAt: '2026-12-20T10:00:00Z',
            },
          ],
          meta: { page: 1, per_page: 5, total: 1 },
        };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('opens combobox listbox with Orders, Products, Pages and "search all" rows, supporting Arrow/Enter/Escape', async () => {
    renderSearch();

    const combobox = screen.getByRole('combobox', { name: 'Genel arama' });
    expect(combobox.getAttribute('aria-expanded')).toBe('false');

    fireEvent.change(combobox, { target: { value: 'fatura' } });
    fireEvent.keyDown(combobox, { key: 'Enter' });

    const listbox = await screen.findByRole('listbox', { name: 'Arama sonuçları' });
    expect(combobox.getAttribute('aria-expanded')).toBe('true');

    await within(listbox).findByText('TY-5001');
    await within(listbox).findByText('Fatura Kağıdı');
    expect(within(listbox).getByText('Siparişler')).toBeTruthy();
    expect(within(listbox).getByText('Ürünler')).toBeTruthy();
    expect(within(listbox).getByText('Sayfalar')).toBeTruthy();
    expect(within(listbox).getByText('Fatura listesi')).toBeTruthy();
    expect(within(listbox).getByText('Tüm siparişlerde ara')).toBeTruthy();
    expect(within(listbox).getByText('Tüm ürünlerde ara')).toBeTruthy();

    // ArrowDown highlights the first option and updates aria-activedescendant.
    fireEvent.keyDown(combobox, { key: 'ArrowDown' });
    const firstOption = within(listbox).getByRole('option', { selected: true });
    expect(firstOption.textContent).toContain('TY-5001');
    expect(combobox.getAttribute('aria-activedescendant')).toBe(firstOption.id);

    // Enter navigates to the highlighted option and closes the listbox.
    fireEvent.keyDown(combobox, { key: 'Enter' });
    expect(routerPush).toHaveBeenCalledWith('/orders/ord-1');
    expect(screen.queryByRole('listbox')).toBeNull();

    // Re-open with Enter and close with Escape.
    fireEvent.keyDown(combobox, { key: 'Enter' });
    await screen.findByRole('listbox');
    fireEvent.keyDown(combobox, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(combobox.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens results after 300ms debounce when typing and exposes a mobile search trigger', async () => {
    renderSearch();

    const mobileBtn = screen.getByRole('button', { name: 'Aramayı aç' });
    fireEvent.click(mobileBtn);
    expect(screen.getByRole('button', { name: 'Aramayı kapat' })).toBeTruthy();

    const combobox = screen.getByRole('combobox', { name: 'Genel arama' });
    fireEvent.change(combobox, { target: { value: 'fatura' } });

    await waitFor(
      () => {
        expect(screen.getByRole('listbox', { name: 'Arama sonuçları' })).toBeTruthy();
      },
      { timeout: 1000 },
    );
  });
});
