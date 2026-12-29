import { matchBffRoute } from './bff-routes';

const ID = '3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f';
const q = (s = '') => new URLSearchParams(s);
const match = (method: string, path: string, query = '') =>
  matchBffRoute(method, path.split('/'), q(query));

describe('matchBffRoute', () => {
  it.each([
    ['GET', 'companies', 'page=2&per_page=20&search=abc&status=active'],
    ['GET', 'notifications', 'unread=true&limit=20&cursor=x'],
    ['GET', 'notifications/preferences', ''],
    ['PUT', 'notifications/preferences', ''],
    ['POST', 'notifications/read-all', ''],
    ['POST', `notifications/${ID}/read`, ''],
    ['GET', 'dashboard/sla-radar', 'company_id=x'],
    ['GET', 'orders/exceptions', 'page=1&per_page=20&company_id=x'],
    ['POST', `orders/${ID}/clear-rule-flag`, ''],
    ['POST', `profit/orders/${ID}/economics`, ''],
    ['GET', 'pickpack/queue', 'limit=30&company_id=x'],
    ['POST', 'pickpack/scan', ''],
    ['GET', 'warehouse/atp', 'page=1&per_page=50'],
    ['GET', 'rules', ''],
    ['POST', 'rules', ''],
    ['POST', 'rules/simulate', ''],
    ['POST', 'rules/apply', ''],
    ['PATCH', `rules/${ID}/toggle`, ''],
    ['DELETE', `rules/${ID}`, ''],
    ['GET', 'automations/rules', 'company_id=x'],
    ['POST', 'automations/rules', ''],
    ['PATCH', `automations/rules/${ID}`, ''],
    ['POST', `automations/rules/${ID}/evaluate`, ''],
    ['GET', 'automations/suggestions', 'company_id=x&status=pending'],
    ['POST', `automations/suggestions/${ID}/approve`, ''],
    ['POST', `automations/suggestions/${ID}/reject`, ''],
    ['GET', 'purchasing/suppliers', 'company_id=x'],
    ['POST', 'purchasing/suppliers', ''],
    ['PATCH', `purchasing/suppliers/${ID}`, ''],
    ['GET', 'purchasing/orders', 'company_id=x'],
    ['GET', `purchasing/orders/${ID}`, ''],
    ['POST', 'purchasing/orders', ''],
    ['POST', `purchasing/orders/${ID}/receipts`, ''],
    ['POST', `purchasing/orders/${ID}/cancel`, ''],
    ['GET', 'companies/summary', ''],
    ['GET', 'health', ''],
    ['POST', 'profit/economics/backfill', ''],
    ['GET', 'competitors', ''],
    ['POST', 'competitors', ''],
    ['POST', `competitors/${ID}/snapshots`, ''],
    ['DELETE', `competitors/${ID}`, ''],
    ['POST', 'orders/bulk/send-to-pack', ''],
    ['GET', 'ledger', ''],
    ['POST', 'ledger', ''],
    ['DELETE', `ledger/${ID}`, ''],
    ['GET', `companies/${ID}`, ''],
    ['POST', 'companies', ''],
    ['PATCH', `companies/${ID}`, ''],
    ['POST', `companies/${ID}/deactivate`, ''],
    ['POST', `companies/${ID}/activate`, ''],
    ['GET', 'auth/me', ''],
    ['GET', 'auth/me/export', ''],
    ['GET', 'auth/memberships', ''],
    ['GET', 'users', ''],
    ['PUT', `users/${ID}/access`, ''],
    ['POST', `users/${ID}/deactivate`, ''],
    ['POST', `users/${ID}/activate`, ''],
    ['POST', `users/${ID}/transfer-ownership`, ''],
    ['GET', 'invitations', ''],
    ['GET', 'invitations', 'status=revoked'],
    ['POST', 'invitations', ''],
    ['POST', `invitations/${ID}/revoke`, ''],
    ['POST', `invitations/${ID}/resend`, ''],
    ['POST', 'invitations/accept-as-current', ''],
    [
      'GET',
      'products',
      'page=1&per_page=20&search=x&status=active&company_id=a&category_id=b&brand_id=c',
    ],
    ['POST', 'products', ''],
    ['GET', `products/${ID}`, ''],
    ['PATCH', `products/${ID}`, ''],
    ['DELETE', `products/${ID}`, ''],
    ['POST', `products/${ID}/variants`, ''],
    ['POST', `products/${ID}/variants/generate`, ''],
    ['PATCH', `products/${ID}/variants/${ID}`, ''],
    ['DELETE', `products/${ID}/variants/${ID}`, ''],
    ['PUT', `products/${ID}/variants/${ID}/prices/list`, ''],
    ['PUT', `products/${ID}/variants/${ID}/prices/hepsi-burada`, ''],
    ['DELETE', `products/${ID}/variants/${ID}/prices/trendyol`, ''],
    ['GET', `products/${ID}/variants/${ID}/cost`, ''],
    ['PUT', `products/${ID}/variants/${ID}/cost`, ''],
    ['GET', `products/${ID}/images`, ''],
    ['POST', `products/${ID}/images`, `variant_id=${ID}`],
    ['PUT', `products/${ID}/images/order`, ''],
    ['PATCH', `products/${ID}/images/${ID}`, ''],
    ['DELETE', `products/${ID}/images/${ID}`, ''],
    ['GET', `products/${ID}/images/compliance`, ''],
    ['POST', `products/${ID}/images/${ID}/derivative`, ''],
    ['GET', 'categories', 'search=a'],
    ['GET', 'brands', 'page=2'],
    ['GET', 'attributes', 'per_page=100'],
    ['POST', 'attributes', ''],
    ['POST', `attributes/${ID}/values`, ''],
  ])('allows %s %s', (method, path, query) => {
    expect(match(method, path, query)).toMatchObject({ ok: true, path });
  });

  it('forwards a body only where the route takes one', () => {
    expect(match('POST', 'companies')).toMatchObject({ body: true, raw: false });
    expect(match('POST', `products/${ID}/images`)).toMatchObject({ body: false, raw: true });
    expect(match('POST', `companies/${ID}/deactivate`)).toMatchObject({ body: false });
    expect(match('PUT', `users/${ID}/access`)).toMatchObject({ body: true });
    expect(match('POST', 'invitations')).toMatchObject({ body: true });
    expect(match('POST', `users/${ID}/deactivate`)).toMatchObject({ body: false });
    expect(match('POST', `invitations/${ID}/revoke`)).toMatchObject({ body: false });
  });

  it.each([
    // Session-less invitation endpoints have their own routes (/api/invitations/*).
    ['lookup through the session proxy', 'POST', 'invitations/lookup'],
    ['accept through the session proxy', 'POST', 'invitations/accept'],
    ['user detail (USR-T11b)', 'GET', `users/${ID}`],
    ['PUT without a body route', 'PUT', `users/${ID}`],
    ['PUT on companies', 'PUT', `companies/${ID}`],
    ['PATCH on access', 'PATCH', `users/${ID}/access`],
    ['GET on access', 'GET', `users/${ID}/access`],
    ['DELETE on users', 'DELETE', `users/${ID}`],
    ['non-uuid user', 'PUT', 'users/me/access'],
  ])('refuses %s: %s %s', (_name, method, path) => {
    expect(match(method, path)).toEqual({ ok: false, status: 404 });
  });

  it('accepts no query on the user management routes yet', () => {
    expect(match('GET', 'users', 'page=1')).toEqual({ ok: false, status: 400 });
    expect(match('GET', 'invitations', 'page=1')).toEqual({ ok: false, status: 400 });
  });

  it.each([
    ['endpoint not exposed', 'GET', 'audit-logs'],
    ['auth endpoint', 'POST', 'auth/refresh'],
    ['auth endpoint', 'POST', 'auth/logout'],
    ['auth endpoint', 'POST', 'auth/switch-tenant'],
    // OPS-05: erasure only through /api/auth/account/erase, which ends the session.
    ['erasure (own route)', 'POST', 'auth/me/erase'],
    ['export write', 'POST', 'auth/me/export'],
    ['wrong method', 'POST', 'auth/memberships'],
    ['metrics (token protected)', 'GET', 'metrics'],
    ['wrong method', 'DELETE', `companies/${ID}`],
    ['brand delete (not exposed)', 'DELETE', `brands/${ID}`],
    ['attribute delete (not exposed)', 'DELETE', `attributes/${ID}`],
    ['price channel with a leading dash', 'PUT', `products/${ID}/variants/${ID}/prices/-list`],
    ['price without channel', 'PUT', `products/${ID}/variants/${ID}/prices`],
    ['DELETE on products list', 'DELETE', 'products'],
    ['wrong method', 'PUT', 'companies'],
    ['non-uuid id', 'GET', 'companies/123'],
    ['uppercase uuid', 'GET', `companies/${ID.toUpperCase()}`],
    ['extra segment', 'GET', `companies/${ID}/extra`],
  ])('refuses %s: %s %s', (_name, method, path) => {
    expect(match(method, path)).toEqual({ ok: false, status: 404 });
  });

  it.each([
    ['dot segments', ['companies', '..', 'audit-logs']],
    ['decoded slash', ['companies', '../audit-logs']],
    ['absolute URL', ['http:', '', 'evil.example']],
    ['backslash', ['companies\\..\\audit-logs']],
    ['percent', ['companies%2F..']],
    ['empty', []],
  ])('refuses path tricks (%s)', (_name, segments) => {
    expect(matchBffRoute('GET', segments, q())).toEqual({ ok: false, status: 404 });
  });

  it('forwards bodies on category and brand creation', () => {
    expect(match('POST', 'categories')).toMatchObject({ body: true });
    expect(match('POST', 'brands')).toMatchObject({ body: true });
  });

  it('forwards the optional limit body on the Trendyol draft import', () => {
    expect(match('POST', `companies/${ID}/channel-accounts/${ID}/trendyol/products-import`)).toMatchObject({
      body: true,
    });
  });

  it('forwards the days body on the Trendyol orders and questions pulls, not on claims', () => {
    const acc = `companies/${ID}/channel-accounts/${ID}/trendyol`;
    expect(match('POST', `${acc}/orders-pull`)).toMatchObject({ body: true });
    expect(match('POST', `${acc}/questions-pull`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `${acc}/claims-pull`)).not.toMatchObject({ body: true });
    expect(match('GET', `${acc}/questions-pull`)).toEqual({ ok: false, status: 404 });
  });

  it('allows channel-questions listing and one-question answers, refuses other writes and unknown query params', () => {
    expect(
      match('GET', 'channel-questions', `status=WAITING&page=1&per_page=20&company_id=${ID}`),
    ).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'channel-questions')).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'channel-questions', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
    expect(match('POST', 'channel-questions')).toEqual({ ok: false, status: 404 });
    expect(match('DELETE', `channel-questions/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `channel-questions/${ID}/answer`)).toEqual({ ok: false, status: 404 });
    const question = `companies/${ID}/channel-accounts/${ID}/trendyol/questions`;
    expect(match('POST', `${question}/${ID}/answer`)).toMatchObject({ ok: true, body: true });
    expect(match('GET', `${question}/${ID}/answer`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `${question}/771/answer`)).toEqual({ ok: false, status: 404 });
  });

  it('allows read-only channel-buybox listing and buybox-pull without a body', () => {
    const acc = `companies/${ID}/channel-accounts/${ID}/trendyol`;
    expect(match('POST', `${acc}/buybox-pull`)).toMatchObject({ ok: true, body: false });
    expect(match('GET', `${acc}/buybox-pull`)).toEqual({ ok: false, status: 404 });
    expect(
      match('GET', 'channel-buybox', `status=LOST&page=1&per_page=20&company_id=${ID}`),
    ).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'channel-buybox')).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'channel-buybox', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
    expect(match('POST', 'channel-buybox')).toEqual({ ok: false, status: 404 });
    expect(match('DELETE', `channel-buybox/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('PATCH', `channel-buybox/${ID}`)).toEqual({ ok: false, status: 404 });
  });

  it('forwards bodies on catalog writes, never on DELETE', () => {
    expect(match('POST', 'products')).toMatchObject({ body: true });
    expect(match('PUT', `products/${ID}/variants/${ID}/prices/list`)).toMatchObject({ body: true });
    expect(match('DELETE', `products/${ID}`)).toMatchObject({ body: false });
    expect(match('GET', 'products', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
  });

  it('refuses unknown or oversized query parameters', () => {
    expect(match('GET', 'companies', 'tenantId=x')).toEqual({ ok: false, status: 400 });
    expect(match('GET', 'companies', `search=${'a'.repeat(101)}`)).toEqual({
      ok: false,
      status: 400,
    });
    expect(match('GET', 'companies/summary', 'page=1')).toEqual({ ok: false, status: 400 });
  });

  it('allows the integration routes and nothing around them (INT-03)', () => {
    const acc = `companies/${ID}/channel-accounts`;
    const allowed: [string, string, string][] = [
      ['GET', 'channel-definitions', ''],
      ['GET', acc, ''],
      ['POST', acc, ''],
      ['PATCH', `${acc}/${ID}`, ''],
      ['DELETE', `${acc}/${ID}`, ''],
      ['POST', `${acc}/${ID}/test-connection`, ''],
      ['GET', `${acc}/${ID}/sync-jobs`, 'status=failed&limit=20&cursor=x'],
      ['POST', `${acc}/${ID}/sync-jobs/${ID}/retry`, ''],
      ['POST', `${acc}/${ID}/trendyol/products-pull`, ''],
      ['POST', `${acc}/${ID}/trendyol/products-import`, ''],
      ['POST', `${acc}/${ID}/trendyol/stock-price-pull`, ''],
      ['POST', `${acc}/${ID}/trendyol/orders-pull`, ''],
      ['POST', `${acc}/${ID}/trendyol/claims-pull`, ''],
      ['POST', `${acc}/${ID}/trendyol/questions-pull`, ''],
      ['POST', `${acc}/${ID}/trendyol/buybox-pull`, ''],
      ['POST', `${acc}/${ID}/trendyol/stock-price-push`, ''],
      ['POST', `${acc}/${ID}/trendyol/content-push`, ''],
      ['POST', `${acc}/${ID}/trendyol/claims/c-1/approve`, ''],
      ['GET', 'plan', ''],
    ];
    expect(match('POST', `${acc}/${ID}/trendyol/claims/c-1/reject`)).toMatchObject({
      ok: true,
      body: true,
      bodyLimit: 7 * 1024 * 1024,
    });
    expect(match('POST', `${acc}/${ID}/trendyol/claims/c-1/approve`)).not.toHaveProperty('bodyLimit');
    expect(match('POST', `${acc}/${ID}/trendyol/content-push`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('POST', `${acc}/${ID}/trendyol/stock-price-push`)).toMatchObject({
      ok: true,
      body: true,
    });
    for (const [method, path, query] of allowed) {
      expect(match(method, path, query).ok).toBe(true);
    }
    expect(match('POST', acc)).toMatchObject({ ok: true, body: true });
    expect(match('DELETE', `${acc}/${ID}`)).toMatchObject({ ok: true, body: false });
    expect(match('GET', `${acc}/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('PUT', `${acc}/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', `${acc}/${ID}/test-connection`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', `${acc}/${ID}/sync-jobs`, 'tenant=x')).toEqual({
      ok: false,
      status: 400,
    });
    expect(match('POST', `${acc}/${ID}/sync-jobs`)).toEqual({ ok: false, status: 404 });
  });

  it('allows the stock routes and nothing around them (INV-03)', () => {
    expect(match('GET', 'warehouses', 'company_id=x')).toMatchObject({ ok: true });
    expect(match('POST', 'warehouses')).toMatchObject({ ok: true, body: true });
    expect(match('GET', 'stock-levels', 'page=1&per_page=50&warehouse_id=x')).toMatchObject({
      ok: true,
    });
    expect(match('GET', 'stock-levels/low', 'company_id=x')).toMatchObject({ ok: true });
    expect(match('POST', 'stock-movements')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'stock-transfers')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'stock-counts')).toMatchObject({ ok: true, body: true });
    expect(match('GET', 'stock-transfers')).toEqual({ ok: false, status: 404 });
    expect(match('PUT', `stock-thresholds/${ID}`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `orders/${ID}/reserve`)).toMatchObject({ ok: true, body: true });
    expect(match('DELETE', `stock-thresholds/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'stock-movements')).toEqual({ ok: false, status: 404 });
    expect(match('PATCH', 'warehouses')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'stock-levels', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
  });

  it('allows the two exports read-only (IMP-04)', () => {
    expect(match('GET', 'exports/products', 'company_id=x')).toMatchObject({
      ok: true,
      body: false,
    });
    expect(match('GET', 'exports/stock')).toMatchObject({ ok: true });
    expect(match('GET', 'exports/users')).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'exports/products')).toEqual({ ok: false, status: 404 });
  });

  it('allows only the product import POST (IMP-01)', () => {
    expect(match('POST', 'imports/products')).toMatchObject({ ok: true, body: true });
    expect(match('GET', 'imports/products')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'imports/products/template')).toEqual({ ok: false, status: 404 });
  });

  it('relays the cargo label as a file, GET only (SHP-02)', () => {
    expect(match('GET', `orders/${ID}/cargo-label`)).toMatchObject({ ok: true, file: true });
    expect(match('GET', `orders/${ID}`)).toMatchObject({ ok: true, file: false });
    expect(match('POST', `orders/${ID}/cargo-label`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'orders/x/cargo-label')).toEqual({ ok: false, status: 404 });
  });

  it('allows the SHP-01 return routes and nothing around them', () => {
    expect(match('GET', 'returns')).toMatchObject({ ok: true });
    expect(match('GET', `returns/${ID}`)).toMatchObject({ ok: true });
    expect(match('GET', `orders/${ID}/returns`)).toMatchObject({ ok: true });
    expect(match('POST', `orders/${ID}/returns`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `returns/${ID}/approve`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `returns/${ID}/reject`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `returns/${ID}/delete`)).toEqual({ ok: false, status: 404 });
    expect(match('PATCH', `returns/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'returns/x/approve')).toEqual({ ok: false, status: 404 });
  });

  it('allows asking for a verification e-mail without a body (USR-19)', () => {
    expect(match('POST', 'auth/email/verification')).toEqual({
      ok: true,
      path: 'auth/email/verification',
      search: new URLSearchParams(),
      body: false,
      raw: false,
      file: false,
    });
    expect(match('POST', 'auth/email/verify')).toEqual({ ok: false, status: 404 });
  });

  it('allows the dashboard KPIs read-only (DSH-02)', () => {
    expect(match('GET', 'dashboard/kpis', 'company_id=x')).toMatchObject({ ok: true, body: false });
    expect(match('POST', 'dashboard/kpis')).toEqual({ ok: false, status: 404 });
  });

  it('allows the sales report read-only (RPT-01)', () => {
    expect(
      match(
        'GET',
        'reports/sales',
        'from=2026-11-01&to=2026-11-14&group_by=day&company_id=x&channel=manual',
      ),
    ).toMatchObject({ ok: true, body: false });
    expect(match('POST', 'reports/sales')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'reports/sales', 'tenant=x')).toEqual({ ok: false, status: 400 });
    expect(match('GET', 'reports')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'reports/stock', 'days=30&company_id=x')).toMatchObject({ ok: true });
    expect(match('GET', 'reports/stock', 'from=2026-11-01')).toEqual({ ok: false, status: 400 });
  });

  it('allows the order routes and nothing around them (ORD-03)', () => {
    expect(
      match(
        'GET',
        'orders',
        'page=1&per_page=20&search=TY&status=created&company_id=x&channel=manual',
      ),
    ).toMatchObject({ ok: true, body: false });
    expect(
      match('GET', 'orders', 'page=1&per_page=10&date_from=2026-12-01&date_to=2026-12-18'),
    ).toMatchObject({ ok: true, body: false });
    expect(match('GET', `orders/${ID}`).ok).toBe(true);
    expect(match('POST', 'orders')).toMatchObject({ ok: true, body: true });
    expect(match('POST', `orders/${ID}/status`)).toMatchObject({ ok: true, body: true });
    expect(match('GET', 'orders', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
    expect(match('PATCH', `orders/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('DELETE', `orders/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', `orders/${ID}/status`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'orders/not-a-uuid/status')).toEqual({ ok: false, status: 404 });
    expect(match('POST', `orders/${ID}/items/${ID}/link`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('GET', `orders/${ID}/items/${ID}/link`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `orders/not-a-uuid/items/${ID}/link`)).toEqual({
      ok: false,
      status: 404,
    });
    expect(match('POST', `orders/${ID}/items/not-a-uuid/link`)).toEqual({
      ok: false,
      status: 404,
    });
    expect(match('POST', 'orders/items/auto-link')).toMatchObject({ ok: true, body: true });
    expect(match('GET', 'orders/items/auto-link')).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'orders/items/auto-link', 'tenant_id=x')).toEqual({
      ok: false,
      status: 400,
    });
  });

  it('allows the queued import routes; only the upload gets a larger body (IMP-02)', () => {
    expect(match('POST', 'imports/products/jobs')).toMatchObject({
      ok: true,
      body: true,
      bodyLimit: 2_000_000,
    });
    expect(match('POST', 'imports/products')).toMatchObject({ ok: true, bodyLimit: 100_000 });
    expect(match('GET', 'imports/products/jobs', 'company_id=x').ok).toBe(true);
    expect(match('GET', `imports/products/jobs/${ID}`).ok).toBe(true);
    expect(match('GET', `imports/products/jobs/${ID}/errors`)).toMatchObject({
      ok: true,
      file: true,
    });
    const retry = match('POST', `imports/products/jobs/${ID}/retry`);
    expect(retry).toMatchObject({ ok: true, body: false });
    expect(retry).not.toHaveProperty('bodyLimit');
    expect(match('GET', 'imports/products/jobs', 'tenant_id=x')).toEqual({
      ok: false,
      status: 400,
    });
    expect(match('DELETE', `imports/products/jobs/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'imports/products/jobs/x/errors')).toEqual({ ok: false, status: 404 });
  });

  it('allows the customer routes and nothing around them (CRM-02)', () => {
    expect(match('GET', 'customers', 'page=1&per_page=20&search=123&company_id=x')).toMatchObject({
      ok: true,
      body: false,
    });
    expect(match('GET', `customers/${ID}`).ok).toBe(true);
    expect(match('GET', `customers/${ID}`, 'reveal=true').ok).toBe(true);
    expect(match('POST', `customers/${ID}/anonymize`)).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'orders', `customer_id=${ID}`).ok).toBe(true);
    expect(match('GET', 'customers', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
    expect(match('GET', `customers/${ID}`, 'fields=pii')).toEqual({ ok: false, status: 400 });
    expect(match('DELETE', `customers/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('PATCH', `customers/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'customers/not-a-uuid/anonymize')).toEqual({ ok: false, status: 404 });
  });

  it('allows the e-invoice routes and nothing around them (FKC-02)', () => {
    const acc = `companies/${ID}/e-invoice-accounts`;
    expect(match('GET', acc).ok).toBe(true);
    expect(match('POST', acc)).toMatchObject({ ok: true, body: true });
    expect(match('PATCH', `${acc}/${ID}`)).toMatchObject({ ok: true, body: true });
    expect(match('DELETE', `${acc}/${ID}`).ok).toBe(true);
    expect(match('POST', `${acc}/${ID}/test-connection`)).toMatchObject({ ok: true, body: false });
    expect(
      match('GET', `companies/${ID}/e-invoices`, 'page=1&status=sent&issue_state=unknown&from=x'),
    ).toMatchObject({ ok: true, body: false });
    expect(match('GET', `companies/${ID}/e-invoices/pending-orders`, 'search=1').ok).toBe(true);
    expect(match('POST', 'e-invoices')).toMatchObject({ ok: true, body: true });
    expect(match('GET', `e-invoices/${ID}`).ok).toBe(true);
    expect(match('POST', `e-invoices/${ID}/issue`)).toMatchObject({ ok: true, body: false });
    expect(match('POST', `e-invoices/${ID}/cancel-draft`)).toMatchObject({ ok: true, body: false });
    expect(match('POST', `e-invoices/${ID}/resolve`)).toMatchObject({ ok: true, body: true });
    expect(match('GET', `companies/${ID}/e-invoices`, 'tenant_id=x')).toEqual({
      ok: false,
      status: 400,
    });
    expect(match('GET', `${acc}/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('DELETE', `e-invoices/${ID}`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `e-invoices/${ID}/send`)).toEqual({ ok: false, status: 404 });
  });

  it('allows PRF-02/03 profit report and read routes and rejects unknown query params', () => {
    expect(
      match('GET', 'profit/report', 'from=2026-12-01&to=2026-12-10&group_by=product'),
    ).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'profit/cost-profiles', 'channel=trendyol')).toMatchObject({ ok: true });
    expect(match('GET', `profit/products/${ID}`, 'channel=trendyol')).toMatchObject({ ok: true });
    expect(match('GET', `profit/orders/${ID}`)).toMatchObject({ ok: true });
    expect(match('GET', 'profit/report', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
    expect(match('POST', 'profit/report')).toEqual({ ok: false, status: 404 });
  });

  it('allows STL-01/02/03 settlement and reconciliation routes and rejects unknown query params', () => {
    expect(
      match('GET', `companies/${ID}/settlements`, 'channel=trendyol&unmatchedOnly=true'),
    ).toMatchObject({ ok: true, body: false });
    expect(
      match(
        'GET',
        `companies/${ID}/settlements/reconciliation`,
        'channel=trendyol&status=underpaid&onlyDiscrepancies=true&from=2026-12-01&to=2026-12-10',
      ),
    ).toMatchObject({ ok: true, body: false });
    expect(match('POST', `companies/${ID}/settlements/import`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('POST', `companies/${ID}/settlements/sync`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(
      match('GET', `companies/${ID}/settlements/reconciliation`, 'tenant_id=x'),
    ).toEqual({ ok: false, status: 400 });
    expect(match('DELETE', `companies/${ID}/settlements`)).toEqual({ ok: false, status: 404 });
  });

  it('allows RPT-03/RPT-04 export, schedules, and advanced analytics routes', () => {
    expect(
      match('GET', 'reports/analytics', 'from=2026-10-01&to=2026-11-30&granularity=month'),
    ).toMatchObject({ ok: true, body: false, file: false });
    expect(
      match('GET', 'reports/sales/export', 'from=2026-12-01&to=2026-12-10&format=xlsx'),
    ).toMatchObject({ ok: true, file: true });
    expect(match('GET', 'reports/stock/export', 'days=30&format=pdf')).toMatchObject({
      ok: true,
      file: true,
    });
    expect(match('POST', 'ai-assistant/ask')).toMatchObject({ ok: true, body: true });
    expect(match('GET', 'ai-assistant/ask')).toMatchObject({ ok: false });
    expect(match('GET', 'reports/schedules')).toMatchObject({ ok: true });
    expect(match('POST', 'reports/schedules')).toMatchObject({ ok: true, body: true });
    expect(match('POST', `reports/schedules/${ID}/send-now`)).toMatchObject({ ok: true });
    expect(match('POST', `reports/schedules/${ID}/deactivate`)).toMatchObject({ ok: true });
    expect(match('GET', 'reports/analytics', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
  });

  it('allows SUB-02/SUB-03 billing routes and blocks webhooks/unknown methods', () => {
    expect(match('GET', 'billing/subscription')).toMatchObject({ ok: true, body: false });
    expect(match('POST', 'billing/checkout')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'billing/subscription/cancel')).toMatchObject({ ok: true, body: false });
    expect(match('GET', 'billing/portals')).toMatchObject({ ok: true, body: false });
    expect(match('POST', 'billing/portals/checkout')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'billing/portals/test-payment')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'billing/portals/other')).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'billing/webhooks/iyzico')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'billing/checkout')).toEqual({ ok: false, status: 404 });
    expect(match('DELETE', 'billing/subscription')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'billing/subscription', 'tenant_id=x')).toEqual({
      ok: false,
      status: 400,
    });
  });

  it('allows CMP-01 campaign routes and AIU-01/AIU-03 AI upload routes and rejects unknown params/methods', () => {
    expect(
      match('GET', `companies/${ID}/campaigns`, 'status=active&channel=trendyol'),
    ).toMatchObject({ ok: true, body: false });
    expect(match('POST', `companies/${ID}/campaigns`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `companies/${ID}/campaigns/reconcile`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('GET', `campaigns/${ID}`)).toMatchObject({ ok: true, body: false });
    expect(match('POST', `campaigns/${ID}/activate`)).toMatchObject({ ok: true, body: false });
    expect(match('POST', `campaigns/${ID}/revert`)).toMatchObject({ ok: true, body: false });
    expect(match('DELETE', `campaigns/${ID}`)).toEqual({ ok: false, status: 404 });

    expect(
      match('GET', `companies/${ID}/ai-upload/suggestions`, `productId=${ID}&status=pending`),
    ).toMatchObject({ ok: true, body: false });
    expect(match('POST', `companies/${ID}/ai-upload/suggestions`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('POST', `companies/${ID}/ai-upload/bulk-enrich`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(
      match('POST', `companies/${ID}/ai-upload/image-attributes/extract`),
    ).toMatchObject({
      ok: true,
      body: true,
    });
    expect(
      match('POST', `companies/${ID}/ai-upload/image-attributes/apply`),
    ).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('GET', 'ai-upload/usage', 'period=2026-12')).toMatchObject({
      ok: true,
      body: false,
    });
    expect(match('POST', `ai-upload/suggestions/${ID}/apply`)).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('POST', `ai-upload/suggestions/${ID}/reject`)).toMatchObject({
      ok: true,
      body: false,
    });
    expect(match('GET', 'ai-upload/usage', 'tenant_id=x')).toEqual({ ok: false, status: 400 });
  });

  it('allows rule apply and order clear-rule-flag without bodies or query params', () => {
    expect(match('POST', 'rules/apply')).toMatchObject({
      ok: true,
      path: 'rules/apply',
      body: false,
    });
    expect(match('GET', 'rules/apply')).toEqual({ ok: false, status: 404 });
    expect(match('POST', 'rules/apply', 'tenant_id=x')).toEqual({
      ok: false,
      status: 400,
    });

    expect(match('POST', `orders/${ID}/clear-rule-flag`)).toMatchObject({
      ok: true,
      path: `orders/${ID}/clear-rule-flag`,
      body: false,
    });
    expect(match('GET', `orders/${ID}/clear-rule-flag`)).toEqual({
      ok: false,
      status: 404,
    });
    expect(match('POST', 'orders/not-a-uuid/clear-rule-flag')).toEqual({
      ok: false,
      status: 404,
    });
    expect(match('POST', `orders/${ID}/clear-rule-flag`, 'x=1')).toEqual({
      ok: false,
      status: 400,
    });
  });

  it('allows USR-20 2FA management routes and refuses public login/2fa through BFF proxy', () => {
    expect(match('GET', 'auth/2fa/status')).toMatchObject({ ok: true, body: false });
    expect(match('POST', 'auth/2fa/setup')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'auth/2fa/confirm')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'auth/2fa/disable')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'auth/2fa/recovery-codes/regenerate')).toMatchObject({
      ok: true,
      body: true,
    });
    expect(match('PATCH', 'auth/2fa/policy')).toMatchObject({ ok: true, body: true });
    expect(match('POST', 'auth/login/2fa')).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'auth/2fa/status', 'userId=x')).toEqual({ ok: false, status: 400 });
  });
});

describe('AI routes', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  it.each(['suggestions', 'bulk-enrich', 'image-attributes/extract'])('POST %s waits for the provider', (tail) => {
    const match = matchBffRoute('POST', `companies/${id}/ai-upload/${tail}`.split('/'), new URLSearchParams());
    expect(match).toMatchObject({ ok: true, slow: true });
  });

  it('allows CMP-02 ad spend list and import only', () => {
    expect(
      match('GET', `companies/${ID}/ad-spend`, 'page=2&channel=trendyol&from=2026-12-01&to=2026-12-31'),
    ).toMatchObject({ ok: true, body: false });
    expect(match('POST', `companies/${ID}/ad-spend/import`)).toMatchObject({ ok: true, body: true });
    expect(match('GET', `companies/${ID}/ad-spend`, 'tenant_id=x')).toEqual({ ok: false, status: 400 });
    expect(match('DELETE', `companies/${ID}/ad-spend`)).toEqual({ ok: false, status: 404 });
  });

  it('allows INT-N11-03b/c n11 order, pull and claim routes only', () => {
    const o = `orders/${ID}/n11`;
    const acc = `companies/${ID}/channel-accounts/${ID}/n11`;
    expect(match('POST', `${o}/cancel`)).toMatchObject({ ok: true, body: true });
    expect(match('POST', `${o}/approve`)).toMatchObject({ ok: true });
    expect(match('GET', `${o}/cargo`)).toMatchObject({ ok: true });
    expect(match('POST', `${acc}/orders-pull`)).toMatchObject({ ok: true, body: true });
    expect(match('GET', `${acc}/claims/waiting`)).toMatchObject({ ok: true });
    expect(match('POST', `${acc}/claims/123/approve`)).toMatchObject({ ok: true });
    expect(match('POST', `${acc}/claims/123/reject`)).toMatchObject({ ok: true, body: true });
    for (const [method, path] of [
      ['GET', `${o}/cancel`],
      ['POST', `${o}/cargo`],
      ['POST', `${o}/split`],
      ['POST', 'orders/x/n11/approve'],
      ['POST', `${acc}/claims/12a/approve`],
      ['POST', `${acc}/claims/123/pend`],
    ] as const) {
      expect(match(method, path)).toEqual({ ok: false, status: 404 });
    }
  });

  it('allows INT-HB-03b/c Hepsiburada order, pull and claim routes and refuses everything around them', () => {
    const hbOrder = `orders/${ID}/hepsiburada`;
    const hbAcc = `companies/${ID}/channel-accounts/${ID}/hepsiburada`;

    // Order actions with JSON body
    for (const tail of ['package', 'carrier', 'ship', 'cancel']) {
      expect(match('POST', `${hbOrder}/${tail}`)).toMatchObject({
        ok: true,
        body: true,
        file: false,
      });
      expect(match('GET', `${hbOrder}/${tail}`)).toEqual({ ok: false, status: 404 });
      expect(match('POST', `orders/not-a-uuid/hepsiburada/${tail}`)).toEqual({
        ok: false,
        status: 404,
      });
    }

    // Bodyless order actions
    for (const tail of ['unpack', 'deliver']) {
      expect(match('POST', `${hbOrder}/${tail}`)).toMatchObject({
        ok: true,
        body: false,
        file: false,
      });
      expect(match('GET', `${hbOrder}/${tail}`)).toEqual({ ok: false, status: 404 });
    }

    // Read-only carriers & PDF label
    expect(match('GET', `${hbOrder}/carriers`)).toMatchObject({
      ok: true,
      body: false,
      file: false,
    });
    expect(match('POST', `${hbOrder}/carriers`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', `${hbOrder}/carriers`, 'tenant_id=x')).toEqual({
      ok: false,
      status: 400,
    });

    expect(match('GET', `${hbOrder}/label`)).toMatchObject({
      ok: true,
      body: false,
      file: true,
    });
    expect(match('POST', `${hbOrder}/label`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', 'orders/x/hepsiburada/label')).toEqual({ ok: false, status: 404 });
    expect(match('POST', `${hbOrder}/unknown`)).toEqual({ ok: false, status: 404 });

    // Orders pull
    expect(match('POST', `${hbAcc}/orders-pull`)).toMatchObject({
      ok: true,
      body: true,
      file: false,
    });
    expect(match('GET', `${hbAcc}/orders-pull`)).toEqual({ ok: false, status: 404 });

    // Claims waiting, accept, reject
    expect(match('GET', `${hbAcc}/claims/waiting`)).toMatchObject({
      ok: true,
      body: false,
      file: false,
    });
    expect(match('POST', `${hbAcc}/claims/waiting`)).toEqual({ ok: false, status: 404 });
    expect(match('GET', `${hbAcc}/claims/waiting`, 'days=30')).toEqual({
      ok: false,
      status: 400,
    });

    expect(match('POST', `${hbAcc}/claims/1234567890/accept`)).toMatchObject({
      ok: true,
      body: true,
      file: false,
    });
    expect(match('POST', `${hbAcc}/claims/98765432101234567890/reject`)).toMatchObject({
      ok: true,
      body: true,
      file: false,
    });
    expect(match('GET', `${hbAcc}/claims/12345/accept`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `${hbAcc}/claims/abc/accept`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `${hbAcc}/claims/12-34/reject`)).toEqual({ ok: false, status: 404 });
    expect(match('POST', `${hbAcc}/claims/${'1'.repeat(21)}/accept`)).toEqual({
      ok: false,
      status: 404,
    });
    expect(match('POST', `${hbAcc}/claims/12345/delete`)).toEqual({ ok: false, status: 404 });
  });
});
