// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import { LOCKED_COMPANY_TITLE } from '@/hooks/use-company-filter';
import type { SessionInfo } from '@/lib/types';
import OrdersPage from './page';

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
  usePathname: () => '/orders',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: routerPush, replace: vi.fn() }),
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

describe('OrdersPage global company filter', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    routerPush.mockReset();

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
      if (path.startsWith(`companies/${GLOBAL_COMPANY_ID}/e-invoices/pending-orders`)) {
        return {
          data: [],
          meta: { page: 1, per_page: 1, total: 4 },
        };
      }
      if (path.startsWith('orders?')) {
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

  it('sends company_id on list and tab count requests and disables the company filter when globally selected', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <OrdersPage />
      </QueryClientProvider>,
    );

    const companyButton = await screen.findByRole('button', {
      name: /Tüm firmalar filtresi: Acme A\.Ş\./,
    });
    expect((companyButton as HTMLButtonElement).disabled).toBe(true);
    expect(companyButton.getAttribute('title')).toBe(LOCKED_COMPANY_TITLE);

    await waitFor(() => {
      const orderCalls = bffMock.mock.calls
        .map((c) => String(c[0]))
        .filter((p) => p.startsWith('orders?'));
      expect(orderCalls.length).toBeGreaterThanOrEqual(6);
      for (const call of orderCalls) {
        const qs = new URLSearchParams(call.split('?')[1]);
        expect(qs.get('company_id')).toBe(GLOBAL_COMPANY_ID);
      }
    });
  });

  it('shows the real pending invoice count with subtitle and links to /e-invoices?tab=pending', async () => {
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: GLOBAL_COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      if (path.startsWith(`companies/${GLOBAL_COMPANY_ID}/e-invoices/pending-orders`)) {
        return {
          data: [],
          meta: { page: 1, per_page: 1, total: 7 },
        };
      }
      if (path.startsWith('orders?')) {
        const qs = new URLSearchParams(path.split('?')[1]);
        const total = qs.get('status') === 'picking' ? 19 : 25;
        return { data: [], meta: { page: 1, per_page: 10, total } };
      }
      return { data: [] };
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <OrdersPage />
      </QueryClientProvider>,
    );

    const cardLink = await screen.findByRole('link', { name: /Fatura Bekleyen/ });
    expect(cardLink.getAttribute('href')).toBe('/e-invoices?tab=pending');
    expect(cardLink.textContent).toContain('Faturası kesilmemiş');
    await waitFor(() => {
      expect(cardLink.textContent).toContain('7');
    });
  });

  it('hides the pending invoice card when the member lacks einvoice:manage permission', async () => {
    const restrictedSession: SessionInfo = {
      ...SESSION,
      user: { ...SESSION.user, permissions: ['orders:read'] },
    };
    requestMock.mockResolvedValue({ data: restrictedSession });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: restrictedSession });

    render(
      <QueryClientProvider client={qc}>
        <OrdersPage />
      </QueryClientProvider>,
    );

    await screen.findByText('Toplam Sipariş');
    expect(screen.queryByText('Fatura Bekleyen')).toBeNull();
    const pendingCalls = bffMock.mock.calls
      .map((c) => String(c[0]))
      .filter((p) => p.includes('e-invoices/pending-orders'));
    expect(pendingCalls).toHaveLength(0);
  });
});
