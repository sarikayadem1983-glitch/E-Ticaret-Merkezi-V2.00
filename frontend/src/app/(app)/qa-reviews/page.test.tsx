// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { toast } from 'sonner';
import QaReviewsPage from './page';

const { bffMock, requestMock } = vi.hoisted(() => ({ bffMock: vi.fn(), requestMock: vi.fn() }));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  bff: (...args: unknown[]) => bffMock(...args),
  request: (...args: unknown[]) => requestMock(...args),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/qa-reviews',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const COMPANY = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const QUESTION = '33333333-3333-4333-8333-333333333333';
const TEXT = 'Evet, kılıfla da şarj eder.';
const PATH = `companies/${COMPANY}/channel-accounts/${ACCOUNT}/trendyol/questions/${QUESTION}/answer`;

const question = (over: object = {}) => ({
  id: QUESTION,
  channel: 'trendyol',
  companyId: COMPANY,
  channelAccountId: ACCOUNT,
  status: 'WAITING',
  question: 'Kılıfla şarj eder mi?',
  productName: 'Kablosuz Şarj',
  productRef: 'KS-1',
  productUrl: null,
  answer: null,
  askedAt: '2026-12-28T10:00:00.000Z',
  answeredAt: null,
  ...over,
});

/** What the list returns once an answer was written. */
let rowsAfterSend: object[] | null = null;
let send: () => Promise<unknown>;
const writes = () =>
  bffMock.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');

async function open(permissions: string[] = ['*'], row: object = question()) {
  requestMock.mockResolvedValue({
    data: {
      user: {
        id: 'u',
        tenantId: 't',
        name: 'Test',
        email: 't@example.com',
        permissions,
        tenant: { id: 't', name: 'T', slug: 't' },
      },
      selectedCompanyId: COMPANY,
    },
  });
  bffMock.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return send();
    if (path.startsWith('channel-questions')) {
      const sent = rowsAfterSend !== null && writes().length > 0;
      return Promise.resolve({ data: sent ? rowsAfterSend : [row], meta: { page: 1, per_page: 20, total: 1, waiting: 1 } });
    }
    return Promise.resolve({ data: [], meta: { page: 1, per_page: 100, total: 0 } });
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <QaReviewsPage />
    </QueryClientProvider>,
  );
  await screen.findByText('Kılıfla şarj eder mi?');
  await waitFor(() => expect(requestMock).toHaveBeenCalled());
}

async function preview() {
  fireEvent.click(await screen.findByRole('button', { name: 'Yanıtla' }));
  fireEvent.change(screen.getByLabelText('Yanıtınız'), { target: { value: TEXT } });
  fireEvent.click(screen.getByRole('button', { name: 'Önizle' }));
  return within(await screen.findByRole('dialog'));
}

describe('QaReviewsPage answering', () => {
  beforeEach(() => {
    bffMock.mockReset();
    requestMock.mockReset();
    rowsAfterSend = null;
    send = () => Promise.resolve({ data: { id: QUESTION, status: 'ANSWERED' } });
  });
  afterEach(cleanup);

  it('sends only after the preview is confirmed, once', async () => {
    await open();
    const dialog = await preview();
    expect(dialog.getByText(TEXT)).toBeTruthy();
    expect(dialog.getByText(/müşteri görür/)).toBeTruthy();
    expect(writes()).toHaveLength(0);
    const button = dialog.getByRole('button', { name: "Trendyol'a gönder" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes()).toEqual([[PATH, { method: 'POST', body: { text: TEXT } }]]);
  });

  it('confirms the send even though the answered question leaves the list', async () => {
    const success = vi.spyOn(toast, 'success');
    rowsAfterSend = [];
    await open();
    const dialog = await preview();
    fireEvent.click(dialog.getByRole('button', { name: "Trendyol'a gönder" }));
    await screen.findByText('Yanıt bekleyen soru yok');
    expect(success).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the preview is cancelled or the text is short', async () => {
    await open();
    const dialog = await preview();
    fireEvent.click(dialog.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.change(screen.getByLabelText('Yanıtınız'), { target: { value: 'kısa      ' } });
    expect(screen.getByRole('button', { name: 'Önizle' })).toHaveProperty('disabled', true);
    expect(writes()).toHaveLength(0);
  });

  it('keeps the text and blocks a resend when the result is unknown', async () => {
    send = () => Promise.reject(new ApiError(504, 'CHANNEL_RESULT_UNKNOWN', 'Yanıt gitmiş olabilir'));
    await open();
    const dialog = await preview();
    fireEvent.click(dialog.getByRole('button', { name: "Trendyol'a gönder" }));
    expect((await dialog.findByRole('alert')).textContent).toContain('Yanıt gitmiş olabilir');
    expect(dialog.getByText(TEXT)).toBeTruthy();
    expect(dialog.getByRole('button', { name: "Trendyol'a gönder" })).toHaveProperty('disabled', true);
    expect(writes()).toHaveLength(1);
  });

  it.each([
    [['orders:read'], question()],
    [['channels:manage', 'orders:read'], question()],
    [['*'], question({ status: 'ANSWERED', answer: 'Evet.' })],
    [['*'], question({ channel: 'hepsiburada' })],
  ])('hides the answer button %#', async (permissions, row) => {
    await open(permissions, row);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('button', { name: 'Yanıtla' })).toBeNull();
  });
});
