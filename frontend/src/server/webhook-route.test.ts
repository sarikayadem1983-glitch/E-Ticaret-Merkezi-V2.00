import { POST } from '@/app/api/hooks/ty/[tenantId]/[accountId]/route';
import { backendFetch } from './backend-client';

vi.mock('./backend-client', () => ({ backendFetch: vi.fn() }));

const fetchMock = vi.mocked(backendFetch);
const ID = '11111111-1111-4111-8111-111111111111';
const post = (tenantId: string, headers: Record<string, string> = {}) =>
  POST(
    new Request('http://localhost:3000/api/hooks/ty/x', {
      method: 'POST',
      headers,
      body: '{"big":"ignored"}',
    }),
    { params: Promise.resolve({ tenantId, accountId: ID }) },
  );

describe('order webhook route (INT-04)', () => {
  beforeEach(() => fetchMock.mockReset());

  it('forwards the key and status, never the body', async () => {
    fetchMock.mockResolvedValue(new Response('{"x":1}', { status: 401 }));
    const res = await post(ID, { 'x-api-key': 'abc_-123' });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('');
    expect(fetchMock.mock.calls[0][0]).toBe(`public/webhooks/ty/${ID}/${ID}`);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', apiKey: 'abc_-123' });
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('body');
  });

  it('never reaches the backend with a path that is not two ids', async () => {
    expect((await post('../auth')).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
