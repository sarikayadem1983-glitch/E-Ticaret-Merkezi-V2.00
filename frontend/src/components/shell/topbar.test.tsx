// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductScopeProvider } from '@/components/product-scope-provider';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import { Topbar } from './topbar';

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
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function makeSession(permissions: string[]): SessionInfo {
  return {
    user: {
      id: 'user-1',
      tenantId: 'tenant-1',
      name: 'Test User',
      email: 'test@example.com',
      permissions,
      tenant: { id: 'tenant-1', name: 'Test Store', slug: 'test-store' },
    },
    selectedCompanyId: null,
  };
}

function renderTopbar(permissions: string[]) {
  const session = makeSession(permissions);
  requestMock.mockResolvedValue({ data: session });
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(keys.session, { data: session });
  return render(
    <ProductScopeProvider scope="pazarvision">
      <QueryClientProvider client={qc}>
        <Topbar />
      </QueryClientProvider>
    </ProductScopeProvider>,
  );
}

describe('Topbar (items 9 and 10)', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('notifications')) {
        return { data: [], meta: { unreadCount: 0, nextCursor: null } };
      }
      if (path.startsWith('channel-questions')) {
        return { data: [], meta: { waiting: 0, total: 0, page: 1, per_page: 1 } };
      }
      if (path === 'auth/memberships') {
        return { data: [{ tenantId: 'tenant-1', name: 'Test Store', slug: 'test-store', current: true }] };
      }
      if (path === 'plan') {
        return {
          data: {
            plan: 'pro',
            name: 'Pro',
            limits: { companies: 5, channelAccounts: 5, products: 1000, users: 10 },
            usage: { companies: 1, channelAccounts: 1, products: 1, users: 1 },
          },
        };
      }
      if (path.startsWith('companies?')) {
        return { data: [], meta: { page: 1, per_page: 50, total: 0 } };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('links the primary CTA to /products/new as "Ürün Ekle" when products:write is granted and restricts "Sistem durumu" to 2xl', () => {
    renderTopbar(['products:write']);

    const cta = screen.getByRole('link', { name: 'Ürün Ekle' });
    expect(cta.getAttribute('href')).toBe('/products/new');
    expect(screen.queryByRole('link', { name: /AI Ürün Yükle/ })).toBeNull();

    const sysLink = screen.getByRole('link', { name: 'Sistem durumu' });
    const sysClasses = sysLink.className.split(/\s+/);
    expect(sysClasses).toContain('2xl:inline-flex');
    expect(sysClasses).not.toContain('xl:inline-flex');
  });

  it('hides the "Ürün Ekle" primary CTA when user lacks products:write', () => {
    renderTopbar(['orders:read']);
    expect(screen.queryByRole('link', { name: 'Ürün Ekle' })).toBeNull();
  });
});
