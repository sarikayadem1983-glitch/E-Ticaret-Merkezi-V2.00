// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/hooks/queries';
import type { SessionInfo } from '@/lib/types';
import AssistantPage from './page';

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
  usePathname: () => '/ai-assistant',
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
  selectedCompanyId: null,
};

describe('AssistantPage company picker (item 20)', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockImplementation(async (url: string) => {
      if (url === '/api/session/company') return { ok: true };
      return { data: SESSION };
    });
    bffMock.mockImplementation(async (path: string) => {
      if (path.startsWith('companies?')) {
        return {
          data: [{ id: COMPANY_ID, legalName: 'Acme A.Ş.' }],
          meta: { page: 1, per_page: 100, total: 1 },
        };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows in-page company buttons when no company is selected and selects via PUT /api/session/company', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(keys.session, { data: SESSION });

    render(
      <QueryClientProvider client={qc}>
        <AssistantPage />
      </QueryClientProvider>,
    );

    const btn = await screen.findByRole('button', { name: 'Acme A.Ş.' });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith('/api/session/company', {
        method: 'PUT',
        body: { companyId: COMPANY_ID },
      });
    });
  });
});
