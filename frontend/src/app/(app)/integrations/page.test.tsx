// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import IntegrationsPage from './page';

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
  usePathname: () => '/integrations',
}));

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

describe('IntegrationsPage (item 18)', () => {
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
      if (path === `companies/${COMPANY_ID}/channel-accounts`) {
        return {
          data: [
            {
              id: 'acc-1',
              companyId: COMPANY_ID,
              channel: 'trendyol',
              name: 'Ana Trendyol',
              isActive: true,
              credentials: {},
              createdAt: '2026-12-01T00:00:00Z',
              updatedAt: '2026-12-01T00:00:00Z',
            },
          ],
        };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('separates connectable channels with "Bağla"/"Ayarlar" links from faded "Yakında" channels without "henüz bağlanmadı"', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <IntegrationsPage />
      </QueryClientProvider>,
    );

    const connectableSection = await screen.findByRole('region', {
      name: 'Bağlanabilen kanallar',
    });
    const comingSoonSection = screen.getByRole('region', { name: 'Yakında' });

    await within(connectableSection).findByText('Hesap: Ana Trendyol');
    const settingsLink = within(connectableSection).getByRole('link', { name: 'Ayarlar' });
    expect(settingsLink.getAttribute('href')).toBe(`/companies/${COMPANY_ID}/integrations`);

    const connectLinks = within(connectableSection).getAllByRole('link', { name: 'Bağla' });
    expect(connectLinks).toHaveLength(3);
    for (const link of connectLinks) {
      expect(link.getAttribute('href')).toBe(`/companies/${COMPANY_ID}/integrations`);
    }

    const soonItems = within(comingSoonSection).getAllByRole('listitem');
    expect(soonItems.length).toBeGreaterThan(0);
    for (const item of soonItems) {
      expect(item.className).toContain('opacity-60');
      expect(within(item).getByText('Yakında')).toBeTruthy();
    }
    expect(screen.queryByText(/henüz bağlanmadı/i)).toBeNull();
  });
});
