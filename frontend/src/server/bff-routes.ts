/**
 * The only backend calls the browser may make through /api/bff. Anything not
 * listed is refused, so the BFF cannot be used as an open proxy to other
 * backend endpoints, other hosts or arbitrary paths.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

interface BffRoute {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: RegExp;
  /** Allowed query parameters. */
  query?: readonly string[];
  /** Whether a JSON body is forwarded. */
  body?: boolean;
  /** Whether raw bytes are forwarded instead (image upload only). */
  raw?: boolean;
  /** The backend waits for an AI provider: use the long timeout. */
  slow?: boolean;
  /** Whether a file response (cargo label) is relayed instead of JSON. */
  file?: boolean;
  /**
   * Larger JSON body than the 64 KB default (IMP-02 import file). Such a body is read only
   * after the session check, so nobody signed out can make the BFF buffer it.
   */
  bodyLimit?: number;
}

const CHANNEL = '[a-z0-9]+(?:-[a-z0-9]+)*';
const PRODUCT = `products/${UUID}`;
const VARIANT = `${PRODUCT}/variants/${UUID}`;
const LIST_QUERY = ['page', 'per_page', 'search'] as const;
const ACCOUNTS = `companies/${UUID}/channel-accounts`;
const ACCOUNT = `${ACCOUNTS}/${UUID}`;

const ROUTES: readonly BffRoute[] = [
  {
    method: 'GET',
    path: /^companies$/,
    query: ['page', 'per_page', 'search', 'status'],
  },
  { method: 'GET', path: /^companies\/summary$/ },
  // Sistem sağlığı (veritabanı + kuyruk durumu); herkese açık uç, gizli bilgi yok.
  { method: 'GET', path: /^health$/ },
  { method: 'GET', path: new RegExp(`^companies/${UUID}$`) },
  { method: 'POST', path: /^companies$/, body: true },
  { method: 'PATCH', path: new RegExp(`^companies/${UUID}$`), body: true },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/(de)?activate$`) },
  { method: 'GET', path: /^auth\/me$/ },
  // OPS-05: the caller's own personal data (KVKK). Erasure has its own route
  // (/api/auth/account/erase) because it must also end the BFF session.
  { method: 'GET', path: /^auth\/me\/export$/ },
  // SUB-01: plan, limits and usage (users:manage, checked by the backend).
  { method: 'GET', path: /^plan$/ },
  // SUB-02/SUB-03: subscription state, hosted checkout (iyzico) and cancel (users:manage).
  // Provider webhooks (/billing/webhooks/:provider) are NEVER proxied through the BFF.
  { method: 'GET', path: /^billing\/subscription$/ },
  { method: 'POST', path: /^billing\/checkout$/, body: true },
  { method: 'POST', path: /^billing\/subscription\/cancel$/ },
  // OPS-04: portals bought one by one (test payment only).
  { method: 'GET', path: /^billing\/portals$/ },
  { method: 'POST', path: /^billing\/portals\/(checkout|test-payment)$/, body: true },
  // OPS-04: the owner answers support access requests; password and 2FA code in the body.
  { method: 'GET', path: /^support-access$/ },
  { method: 'POST', path: new RegExp(`^support-access/${UUID}/approve$`), body: true },
  { method: 'POST', path: new RegExp(`^support-access/${UUID}/(reject|revoke)$`) },
  { method: 'GET', path: /^auth\/memberships$/ },
  // USR-19: ask for a new verification e-mail (no body; the backend uses the session user).
  { method: 'POST', path: /^auth\/email\/verification$/ },
  // User management (USR-T11a/T12a). Session-less invitation lookup/accept
  // have their own routes under /api/invitations and are not proxied here.
  { method: 'GET', path: /^users$/ },
  { method: 'PUT', path: new RegExp(`^users/${UUID}/access$`), body: true },
  { method: 'POST', path: new RegExp(`^users/${UUID}/(de)?activate$`) },
  // USR-21: password (and 2FA code) travel in the body.
  { method: 'POST', path: new RegExp(`^users/${UUID}/transfer-ownership$`), body: true },
  // USR-T12b: status filter and resend (new token, rate limited by the backend).
  { method: 'GET', path: /^invitations$/, query: ['status'] },
  { method: 'POST', path: /^invitations$/, body: true },
  { method: 'POST', path: new RegExp(`^invitations/${UUID}/(revoke|resend)$`) },
  // USR-T12b: accept while signed in as the invited account (session required).
  { method: 'POST', path: /^invitations\/accept-as-current$/, body: true },
  // Catalog (CAT-04). Category/brand writes are not exposed yet.
  {
    method: 'GET',
    path: /^products$/,
    query: [...LIST_QUERY, 'status', 'company_id', 'category_id', 'brand_id'],
  },
  { method: 'POST', path: /^products$/, body: true },
  { method: 'GET', path: new RegExp(`^${PRODUCT}$`) },
  { method: 'PATCH', path: new RegExp(`^${PRODUCT}$`), body: true },
  { method: 'DELETE', path: new RegExp(`^${PRODUCT}$`) },
  { method: 'POST', path: new RegExp(`^${PRODUCT}/variants$`), body: true },
  {
    method: 'POST',
    path: new RegExp(`^${PRODUCT}/variants/generate$`),
    body: true,
  },
  { method: 'PATCH', path: new RegExp(`^${VARIANT}$`), body: true },
  { method: 'DELETE', path: new RegExp(`^${VARIANT}$`) },
  {
    method: 'PUT',
    path: new RegExp(`^${VARIANT}/prices/${CHANNEL}$`),
    body: true,
  },
  { method: 'DELETE', path: new RegExp(`^${VARIANT}/prices/${CHANNEL}$`) },
  // RPT-02: private purchase cost (products:write only; never in general product responses).
  { method: 'GET', path: new RegExp(`^${VARIANT}/cost$`) },
  { method: 'PUT', path: new RegExp(`^${VARIANT}/cost$`), body: true },
  // Images (IMG-01). The upload forwards raw bytes; everything else is JSON.
  { method: 'GET', path: new RegExp(`^${PRODUCT}/images$`) },
  { method: 'GET', path: new RegExp(`^${PRODUCT}/images/compliance$`) },
  { method: 'POST', path: new RegExp(`^${PRODUCT}/images/${UUID}/derivative$`) },
  {
    method: 'POST',
    path: new RegExp(`^${PRODUCT}/images$`),
    query: ['variant_id'],
    raw: true,
  },
  { method: 'PUT', path: new RegExp(`^${PRODUCT}/images/order$`), body: true },
  { method: 'PATCH', path: new RegExp(`^${PRODUCT}/images/${UUID}$`), body: true },
  { method: 'DELETE', path: new RegExp(`^${PRODUCT}/images/${UUID}$`) },
  { method: 'GET', path: /^(categories|brands|attributes)$/, query: LIST_QUERY },
  { method: 'POST', path: /^attributes$/, body: true },
  // Tenant-wide category and brand creation (the backend re-checks the role).
  { method: 'POST', path: /^(categories|brands)$/, body: true },
  { method: 'POST', path: new RegExp(`^attributes/${UUID}/values$`), body: true },
  // INT-03 integrations: credentials go in (POST/PATCH body), never come out (masked).
  { method: 'GET', path: /^channel-definitions$/ },
  { method: 'GET', path: new RegExp(`^${ACCOUNTS}$`) },
  { method: 'POST', path: new RegExp(`^${ACCOUNTS}$`), body: true },
  { method: 'PATCH', path: new RegExp(`^${ACCOUNT}$`), body: true },
  { method: 'DELETE', path: new RegExp(`^${ACCOUNT}$`) },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/test-connection$`) },
  {
    method: 'GET',
    path: new RegExp(`^${ACCOUNT}/sync-jobs$`),
    query: ['status', 'limit', 'cursor'],
  },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/sync-jobs/${UUID}/retry$`) },
  // INT-TY-01a: read-only product pull (nothing is written to Trendyol).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/products-pull$`) },
  // Same, plus draft local products for unmatched ones (still read-only towards Trendyol).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/products-import$`), body: true },
  // INT-TY-01b-2: category/attribute pull (read-only) and listing mapping.
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/categories-pull$`) },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/category-attributes-pull$`), body: true },
  { method: 'GET', path: /^channel-categories\/trendyol$/, query: ['search', 'parent'] },
  { method: 'GET', path: /^channel-categories\/trendyol\/\d{1,12}\/attributes$/ },
  { method: 'PUT', path: new RegExp(`^categories/${UUID}/channel-mappings/trendyol$`), body: true },
  { method: 'PUT', path: new RegExp(`^channel-attributes/${UUID}/mapping$`), body: true },
  { method: 'GET', path: new RegExp(`^products/${UUID}/channel-readiness/trendyol$`) },
  { method: 'PUT', path: new RegExp(`^products/${UUID}/channel-values/trendyol$`), body: true },
  // INT-TY-01b-2: CREATES new products on Trendyol (manual, confirmed).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/products-create$`), body: true },
  // INT-TY-02a: Trendyol stock + price into the app (read-only towards Trendyol).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/stock-price-pull$`) },
  // INT-TY-03a/b: read-only order and return (claim) pulls; local stock follows.
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/orders-pull$`), body: true },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/claims-pull$`) },
  // Trendyol customer questions: read-only pull (days 1-60), scoped listing and manual live answer.
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/questions-pull$`), body: true },
  {
    method: 'POST',
    path: new RegExp(`^${ACCOUNT}/trendyol/questions/${UUID}/answer$`),
    body: true,
  },
  {
    method: 'GET',
    path: /^channel-questions$/,
    query: ['status', 'page', 'per_page', 'company_id'],
  },
  // Trendyol Buybox: read-only pull (no body) and scoped listing (no price writes).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/buybox-pull$`) },
  {
    method: 'GET',
    path: /^channel-buybox$/,
    query: ['status', 'page', 'per_page', 'company_id'],
  },
  // INT-TY-03c-2: Trendyol claims waiting for the seller (live read) and approve/reject (live write).
  { method: 'GET', path: new RegExp(`^${ACCOUNT}/trendyol/claims/waiting$`), query: ['days'] },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/claims/[A-Za-z0-9-]{1,40}/approve$`), body: true },
  // Reject may carry up to 5 MB of files as base64 (backend limit 7 MB).
  {
    method: 'POST',
    path: new RegExp(`^${ACCOUNT}/trendyol/claims/[A-Za-z0-9-]{1,40}/reject$`),
    body: true,
    bodyLimit: 7 * 1024 * 1024,
  },
  // INT-TY-02b: WRITES local stock + price of selected variants to Trendyol (manual).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/stock-price-push$`), body: true },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/trendyol/content-push$`), body: true },
  // INT-HB-03a/c: Hepsiburada order pull (read-only) and waiting claims (live read/write).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/hepsiburada/orders-pull$`), body: true },
  { method: 'GET', path: new RegExp(`^${ACCOUNT}/hepsiburada/claims/waiting$`) },
  {
    method: 'POST',
    path: new RegExp(`^${ACCOUNT}/hepsiburada/claims/[0-9]{1,20}/(accept|reject)$`),
    body: true,
  },
  // INT-N11-03a/c: n11 order pull (read-only) and waiting claims (live read/write).
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/n11/orders-pull$`), body: true },
  { method: 'GET', path: new RegExp(`^${ACCOUNT}/n11/claims/waiting$`) },
  { method: 'POST', path: new RegExp(`^${ACCOUNT}/n11/claims/[0-9]{1,15}/approve$`) },
  {
    method: 'POST',
    path: new RegExp(`^${ACCOUNT}/n11/claims/[0-9]{1,15}/reject$`),
    body: true,
  },
  // Orders (ORD-03). Status changes of marketplace orders are refused by the backend.
  {
    method: 'GET',
    path: /^orders$/,
    query: [
      ...LIST_QUERY,
      'status',
      'company_id',
      'channel',
      'customer_id',
      'date_from',
      'date_to',
    ],
  },
  { method: 'GET', path: new RegExp(`^orders/${UUID}$`) },
  { method: 'POST', path: /^orders$/, body: true },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/status$`), body: true },
  {
    method: 'POST',
    path: new RegExp(`^orders/${UUID}/items/${UUID}/link$`),
    body: true,
  },
  { method: 'POST', path: /^orders\/items\/auto-link$/, body: true },
  // SHP-02: marketplace cargo label (PDF/ZPL), read-only towards the marketplace.
  { method: 'GET', path: new RegExp(`^orders/${UUID}/cargo-label$`), file: true },
  // SHP-04: data of our own printable cargo label (customer name, phone, address: audited, needs customers:pii).
  { method: 'GET', path: new RegExp(`^orders/${UUID}/shipping-label$`) },
  // Permanent PDF link of the order's sent invoice (opened by the browser, not proxied).
  { method: 'GET', path: new RegExp(`^orders/${UUID}/invoice-link$`) },
  // INT-TY-03c: WRITES the package status to Trendyol (live; backend gates it).
  { method: 'POST', path: new RegExp(`^orders/${UUID}/channel-status$`), body: true },
  // Trendyol cargo provider change (live; backend gates it).
  { method: 'POST', path: new RegExp(`^orders/${UUID}/channel-carrier$`), body: true },
  // INT-HB-03b: Hepsiburada order operations (live writes and read-only carriers/label).
  {
    method: 'POST',
    path: new RegExp(`^orders/${UUID}/hepsiburada/(package|carrier|ship|cancel)$`),
    body: true,
  },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/hepsiburada/(unpack|deliver)$`) },
  { method: 'GET', path: new RegExp(`^orders/${UUID}/hepsiburada/carriers$`) },
  { method: 'GET', path: new RegExp(`^orders/${UUID}/hepsiburada/label$`), file: true },
  // INT-N11-03b: n11 order operations (live approve/cancel writes and read-only cargo info).
  { method: 'POST', path: new RegExp(`^orders/${UUID}/n11/cancel$`), body: true },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/n11/approve$`) },
  { method: 'GET', path: new RegExp(`^orders/${UUID}/n11/cargo$`) },
  // SHP-01: manual returns. Restock on approval also needs inventory:write (backend).
  { method: 'GET', path: /^returns$/, query: ['page', 'per_page', 'company_id', 'status'] },
  { method: 'GET', path: new RegExp(`^returns/${UUID}$`) },
  { method: 'GET', path: new RegExp(`^orders/${UUID}/returns$`) },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/returns$`), body: true },
  { method: 'POST', path: new RegExp(`^returns/${UUID}/(approve|reject)$`), body: true },
  // Customers (CRM-02): masked by default; reveal is audited and rate-limited by the backend.
  { method: 'GET', path: /^customers$/, query: [...LIST_QUERY, 'company_id'] },
  { method: 'GET', path: new RegExp(`^customers/${UUID}$`), query: ['reveal'] },
  { method: 'POST', path: new RegExp(`^customers/${UUID}/anonymize$`) },
  // Stock (INV-02/03).
  { method: 'GET', path: /^warehouses$/, query: ['company_id'] },
  { method: 'POST', path: /^warehouses$/, body: true },
  {
    method: 'GET',
    path: /^stock-levels$/,
    query: ['page', 'per_page', 'company_id', 'warehouse_id', 'variant_id'],
  },
  { method: 'GET', path: /^stock-levels\/low$/, query: ['company_id'] },
  { method: 'POST', path: /^stock-movements$/, body: true },
  { method: 'POST', path: /^stock-(transfers|counts)$/, body: true },
  { method: 'PUT', path: new RegExp(`^stock-thresholds/${UUID}$`), body: true },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/reserve$`), body: true },
  // Exports (IMP-04): CSV text inside a JSON body.
  { method: 'GET', path: /^exports\/(products|stock)$/, query: ['company_id'] },
  // Product import (IMP-01): CSV text in the JSON body; dry run by default.
  { method: 'POST', path: /^imports\/products$/, body: true, bodyLimit: 100_000 },
  // Queued product import (IMP-02): file up to ~1.9 MB, progress, error report, resume.
  { method: 'POST', path: /^imports\/products\/jobs$/, body: true, bodyLimit: 2_000_000 },
  // IMP-03: the backend downloads the file from a public https address.
  { method: 'POST', path: /^imports\/products\/jobs\/from-url$/, body: true, slow: true },
  { method: 'GET', path: /^imports\/products\/jobs$/, query: ['company_id'] },
  { method: 'GET', path: new RegExp(`^imports/products/jobs/${UUID}$`) },
  { method: 'GET', path: new RegExp(`^imports/products/jobs/${UUID}/errors$`), file: true },
  { method: 'POST', path: new RegExp(`^imports/products/jobs/${UUID}/retry$`) },
  // PH2: SLA radar, exception queue, stored order economics, ATP report and the rule engine.
  { method: 'GET', path: /^dashboard\/sla-radar$/, query: ['company_id'] },
  { method: 'GET', path: /^orders\/exceptions$/, query: ['page', 'per_page', 'company_id'] },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/clear-rule-flag$`) },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/release-invoice-hold$`) },
  { method: 'POST', path: new RegExp(`^orders/${UUID}/clear-suggested-carrier$`) },
  { method: 'POST', path: /^orders\/bulk\/send-to-pack$/, body: true },
  { method: 'POST', path: new RegExp(`^profit/orders/${UUID}/economics$`) },
  { method: 'POST', path: /^profit\/economics\/backfill$/ },
  { method: 'GET', path: /^pickpack\/queue$/, query: ['company_id', 'limit'] },
  { method: 'POST', path: /^pickpack\/scan$/, body: true },
  { method: 'GET', path: /^warehouse\/atp$/, query: ['page', 'per_page', 'company_id'] },
  // Manual competitor tracking (products:read / products:write, checked by the backend).
  { method: 'GET', path: /^competitors$/ },
  { method: 'POST', path: /^competitors$/, body: true },
  { method: 'POST', path: new RegExp(`^competitors/${UUID}/snapshots$`), body: true },
  { method: 'DELETE', path: new RegExp(`^competitors/${UUID}$`) },
  // Manual income/expense lines incl. "İade dönen kargo bedeli" (einvoice:manage, checked by the backend).
  { method: 'GET', path: /^ledger$/ },
  { method: 'POST', path: /^ledger$/, body: true },
  { method: 'DELETE', path: new RegExp(`^ledger/${UUID}$`) },
  { method: 'GET', path: /^rules$/ },
  { method: 'POST', path: /^rules$/, body: true },
  { method: 'POST', path: /^rules\/simulate$/ },
  { method: 'POST', path: /^rules\/apply$/, slow: true },
  { method: 'PATCH', path: new RegExp(`^rules/${UUID}/toggle$`) },
  { method: 'DELETE', path: new RegExp(`^rules/${UUID}$`) },
  // Dashboard KPIs (DSH-02).
  { method: 'GET', path: /^dashboard\/kpis$/, query: ['company_id'] },
  // Reports (RPT-01): read-only.
  {
    method: 'GET',
    path: /^reports\/sales$/,
    query: ['from', 'to', 'group_by', 'company_id', 'channel'],
  },
  // RPT-02: stock value/turnover/out-of-stock (costs only where products:write).
  { method: 'GET', path: /^reports\/stock$/, query: ['days', 'company_id'] },
  // AIE-04: restock advice.
  { method: 'GET', path: /^reports\/restock$/, query: ['lead_days', 'cover_days', 'company_id'] },
  // PRF-02/03: profitability report & profit calculations (products:write + orders:read).
  {
    method: 'GET',
    path: /^profit\/report$/,
    query: ['from', 'to', 'group_by', 'company_id', 'channel'],
  },
  { method: 'GET', path: /^profit\/cost-profiles$/, query: ['company_id', 'channel'] },
  {
    method: 'GET',
    path: new RegExp(`^profit/products/${UUID}$`),
    query: ['channel', 'as_of', 'sale_price'],
  },
  { method: 'GET', path: new RegExp(`^profit/orders/${UUID}$`) },
  // EFT-01/FKC-02: integrator accounts (einvoice:manage, checked by the backend).
  // Credentials are write-only; the backend masks them in every response.
  { method: 'GET', path: new RegExp(`^companies/${UUID}/e-invoice-accounts$`) },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/e-invoice-accounts$`), body: true },
  {
    method: 'PATCH',
    path: new RegExp(`^companies/${UUID}/e-invoice-accounts/${UUID}$`),
    body: true,
  },
  { method: 'DELETE', path: new RegExp(`^companies/${UUID}/e-invoice-accounts/${UUID}$`) },
  {
    method: 'POST',
    path: new RegExp(`^companies/${UUID}/e-invoice-accounts/${UUID}/test-connection$`),
  },
  // EFT-02/FKC-02: invoices. Double invoices are refused by the database.
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/e-invoices$`),
    query: ['page', 'per_page', 'status', 'issue_state', 'mode', 'from', 'to'],
  },
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/e-invoices/pending-orders$`),
    query: [...LIST_QUERY, 'status', 'channel'],
  },
  // EFT-05: monthly accounting export.
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/e-invoices/export$`),
    query: ['month'],
    file: true,
  },
  { method: 'POST', path: /^e-invoices$/, body: true },
  { method: 'GET', path: new RegExp(`^e-invoices/${UUID}$`) },
  { method: 'POST', path: new RegExp(`^e-invoices/${UUID}/(issue|cancel-draft)$`) },
  { method: 'POST', path: new RegExp(`^e-invoices/${UUID}/resolve$`), body: true },
  // STL-01/STL-02/STL-03: marketplace settlements & reconciliation report (orders:read / orders:write).
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/settlements$`),
    query: ['channel', 'orderId', 'unmatchedOnly', 'from', 'to'],
  },
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/settlements/reconciliation$`),
    query: ['channel', 'status', 'onlyDiscrepancies', 'from', 'to'],
  },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/settlements/import$`), body: true },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/settlements/sync$`), body: true },
  // RPT-03/RPT-04: Excel/PDF report exports, scheduled email reports, and advanced analytics.
  {
    method: 'GET',
    path: /^reports\/analytics$/,
    query: ['from', 'to', 'granularity', 'company_id'],
  },
  {
    method: 'GET',
    path: /^reports\/sales\/export$/,
    query: ['from', 'to', 'group_by', 'company_id', 'channel', 'format'],
    file: true,
  },
  {
    method: 'GET',
    path: /^reports\/stock\/export$/,
    query: ['days', 'company_id', 'format'],
    file: true,
  },
  { method: 'GET', path: /^reports\/schedules$/ },
  { method: 'POST', path: /^reports\/schedules$/, body: true },
  { method: 'POST', path: new RegExp(`^reports/schedules/${UUID}/(deactivate|send-now)$`) },
  // AIE-02: read-only stock Q&A.
  { method: 'POST', path: /^ai-assistant\/ask$/, body: true },
  // DSH-03: the member's own notifications and e-mail preferences.
  { method: 'GET', path: /^notifications$/, query: ['unread', 'limit', 'cursor'] },
  { method: 'GET', path: /^notifications\/preferences$/ },
  { method: 'PUT', path: /^notifications\/preferences$/, body: true },
  { method: 'POST', path: /^notifications\/read-all$/ },
  { method: 'POST', path: new RegExp(`^notifications/${UUID}/read$`) },
  // CRM-03: suppliers, purchase orders and goods receipts.
  { method: 'GET', path: /^purchasing\/(suppliers|orders)$/, query: ['company_id'] },
  { method: 'POST', path: /^purchasing\/(suppliers|orders)$/, body: true },
  { method: 'PATCH', path: new RegExp(`^purchasing/suppliers/${UUID}$`), body: true },
  { method: 'GET', path: new RegExp(`^purchasing/orders/${UUID}$`) },
  { method: 'POST', path: new RegExp(`^purchasing/orders/${UUID}/receipts$`), body: true },
  { method: 'POST', path: new RegExp(`^purchasing/orders/${UUID}/cancel$`) },
  // AIE-03: price rules; nothing changes without an approval (products:write, checked by backend).
  { method: 'GET', path: /^automations\/rules$/, query: ['company_id'] },
  { method: 'POST', path: /^automations\/rules$/, body: true },
  { method: 'PATCH', path: new RegExp(`^automations/rules/${UUID}$`), body: true },
  { method: 'POST', path: new RegExp(`^automations/rules/${UUID}/evaluate$`) },
  { method: 'GET', path: /^automations\/suggestions$/, query: ['company_id', 'status'] },
  { method: 'POST', path: new RegExp(`^automations/suggestions/${UUID}/(approve|reject)$`) },
  // CMP-01: channel campaigns (products:read / products:write, checked by backend).
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/campaigns$`),
    query: ['status', 'channel'],
  },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/campaigns$`), body: true },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/campaigns/reconcile$`), body: true },
  { method: 'GET', path: new RegExp(`^campaigns/${UUID}$`) },
  { method: 'POST', path: new RegExp(`^campaigns/${UUID}/(activate|revert)$`) },
  // CMP-02: ad spend list and file import.
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/ad-spend$`),
    query: ['page', 'per_page', 'from', 'to', 'channel', 'campaign_id'],
  },
  { method: 'POST', path: new RegExp(`^companies/${UUID}/ad-spend/import$`), body: true },
  // AIU-01 / AIU-03: AI product suggestions, approval gate, tenant quota & bulk enrichment.
  {
    method: 'GET',
    path: new RegExp(`^companies/${UUID}/ai-upload/suggestions$`),
    query: ['productId', 'status'],
  },
  {
    method: 'POST', slow: true,
    path: new RegExp(`^companies/${UUID}/ai-upload/suggestions$`),
    body: true,
  },
  {
    method: 'POST', slow: true,
    path: new RegExp(`^companies/${UUID}/ai-upload/bulk-enrich$`),
    body: true,
  },
  {
    method: 'POST', slow: true,
    path: new RegExp(`^companies/${UUID}/ai-upload/image-attributes/extract$`),
    body: true,
  },
  {
    method: 'POST',
    path: new RegExp(`^companies/${UUID}/ai-upload/image-attributes/apply$`),
    body: true,
  },
  { method: 'GET', path: /^ai-upload\/usage$/, query: ['period'] },
  { method: 'POST', path: new RegExp(`^ai-upload/suggestions/${UUID}/apply$`), body: true },
  { method: 'POST', path: new RegExp(`^ai-upload/suggestions/${UUID}/reject$`) },
  // USR-20: two-factor authentication (TOTP) management & tenant admin policy.
  { method: 'GET', path: /^auth\/2fa\/status$/ },
  { method: 'POST', path: /^auth\/2fa\/setup$/, body: true },
  { method: 'POST', path: /^auth\/2fa\/confirm$/, body: true },
  { method: 'POST', path: /^auth\/2fa\/disable$/, body: true },
  { method: 'POST', path: /^auth\/2fa\/recovery-codes\/regenerate$/, body: true },
  { method: 'PATCH', path: /^auth\/2fa\/policy$/, body: true },
];

const SEGMENT = /^[a-z0-9-]{1,64}$/;
const MAX_QUERY_VALUE = 100;

export type BffMatch =
  | {
      ok: true;
      path: string;
      search: URLSearchParams;
      body: boolean;
      raw: boolean;
      file: boolean;
      slow?: boolean;
      bodyLimit?: number;
    }
  | { ok: false; status: 404 | 400 };

export function matchBffRoute(
  method: string,
  segments: string[],
  query: URLSearchParams,
): BffMatch {
  // Segments arrive decoded; anything outside [a-z0-9-] (dots, slashes, %, spaces) is refused.
  if (segments.length === 0 || !segments.every((s) => SEGMENT.test(s))) {
    return { ok: false, status: 404 };
  }
  const path = segments.join('/');
  const route = ROUTES.find((r) => r.method === method && r.path.test(path));
  if (!route) return { ok: false, status: 404 };

  const search = new URLSearchParams();
  for (const [key, value] of query) {
    if (!route.query?.includes(key) || value.length > MAX_QUERY_VALUE) {
      return { ok: false, status: 400 };
    }
    search.set(key, value);
  }
  return {
    ok: true,
    path,
    search,
    body: route.body ?? false,
    raw: route.raw ?? false,
    file: route.file ?? false,
    ...(route.bodyLimit ? { bodyLimit: route.bodyLimit } : {}),
    ...(route.slow ? { slow: true } : {}),
  };
}
