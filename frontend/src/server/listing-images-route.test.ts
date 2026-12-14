import { GET } from '@/app/api/listing-images/[token]/route';
import { backendFetch } from './backend-client';

vi.mock('./backend-client', () => ({ backendFetch: vi.fn() }));

const fetchMock = vi.mocked(backendFetch);
const TOKEN = `${'a'.repeat(100)}.${'b'.repeat(43)}`;
const get = (token: string) =>
  GET(new Request(`http://localhost:3000/api/listing-images/x`), {
    params: Promise.resolve({ token }),
  });

describe('public listing image route (INT-TY-01b-2)', () => {
  beforeEach(() => fetchMock.mockReset());

  it('forwards a well-formed token and returns the image', async () => {
    fetchMock.mockResolvedValue(new Response('jpeg-bytes', { status: 200 }));
    const res = await get(TOKEN);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(await res.text()).toBe('jpeg-bytes');
    expect(fetchMock.mock.calls[0][0]).toBe(`public/listing-images/${TOKEN}`);
  });

  it('never reaches the backend with anything else', async () => {
    for (const bad of ['../auth/me', 'a.b', `${TOKEN}/x`, `${TOKEN}?q=1`]) {
      expect((await get(bad)).status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not pass backend errors through', async () => {
    fetchMock.mockResolvedValue(new Response('{"secret":1}', { status: 500 }));
    const res = await get(TOKEN);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('');
  });
});
