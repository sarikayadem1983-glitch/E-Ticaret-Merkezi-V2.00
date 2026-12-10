// Dev smoke testi (yeniden kullanılabilir). Kullanım: node smoke.mjs > smoke-<sha>.log
// Yalnızca SMOKE_API'ye (varsayılan 127.0.0.1:4000) istek atar; sahte kanal kimlik bilgisi kullanır.
// Test hesapları oluşturur: yalnız dev/staging. Prod deploy'da kullanılmaz (deploy.sh FULL_SMOKE).
// SYNC_LIVE_CALLS kapalı olmalı: bağlantı testi pazaryerine istek göndermemeli.
const API = process.env.SMOKE_API ?? 'http://127.0.0.1:4000/api/v1';
const run = Date.now().toString(36);
let fail = 0;
let seq = 0;

const vkn = (nine) => {
  const d = nine.split('').map(Number);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const t = (d[i] + 9 - i) % 10;
    sum += t === 9 ? 9 : (t * 2 ** (9 - i)) % 9;
  }
  return nine + ((10 - (sum % 10)) % 10);
};
const uniqueVkn = () => vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

// Behind the BFF the backend enforces HTTPS (ENFORCE_HTTPS); deploy.sh sets these when it calls the
// backend directly on the private network, as the BFF does. The client address is per run (TEST-NET-2),
// which keeps the per-IP register limit per run.
const PROXY_HEADERS = {
  ...(process.env.SMOKE_FORWARDED_PROTO ? { 'x-forwarded-proto': process.env.SMOKE_FORWARDED_PROTO } : {}),
  ...(process.env.SMOKE_CLIENT_IP ? { 'x-forwarded-for': process.env.SMOKE_CLIENT_IP } : {}),
};

async function call(method, path, token, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...PROXY_HEADERS,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json };
}

function check(name, cond, info = '') {
  if (!cond) fail++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name} ${info}`);
}

// A prerequisite failed: its dependent checks are not run (no requests to "/undefined" routes).
let skipped = 0;
function skip(names, reason) {
  for (const name of names) {
    skipped++;
    console.log(`skip ${name} (${reason})`);
  }
}

// Kayıt IP başına saatte 5 ile sınırlı: hesaplar bir kez açılır (smoke-accounts.json), sonra giriş yapılır.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
// SMOKE_ACCOUNTS: writable path (deploy.sh mounts the state directory); default next to this file.
const ACCOUNTS = process.env.SMOKE_ACCOUNTS ?? new URL('./smoke-accounts.json', import.meta.url);
// Registration requires the accepted KVKK notice version (backend/src/legal/privacy-notice.ts).
const PRIVACY_NOTICE_VERSION = process.env.SMOKE_PRIVACY_NOTICE_VERSION;
// SMOKE_FRESH=1 (deploy.sh): new accounts every run; nothing is read or written.
const FRESH = process.env.SMOKE_FRESH === '1';
const saved = !FRESH && existsSync(ACCOUNTS) ? JSON.parse(readFileSync(ACCOUNTS, 'utf8')) : {};

async function register(slug) {
  const key = slug.slice(-1);
  if (saved[key]) {
    const l = await call('POST', '/auth/login', null, { email: saved[key], password: 'Correct-Horse-9' });
    check(`login_${key}`, l.status === 200, l.status);
    return l.json?.data?.accessToken;
  }
  const r = await call('POST', '/auth/register', null, {
    tenantName: `Smoke ${slug}`,
    tenantSlug: slug,
    name: 'Sahip',
    email: `${slug}@smoke.local`,
    password: 'Correct-Horse-9',
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
  });
  // INF-20: registration answers 202 without a session; the account is created after the response.
  check(`register_${key}`, r.status === 202, r.status);
  if (r.status !== 202) return undefined;
  for (let i = 0; i < 20; i++) {
    const l = await call('POST', '/auth/login', null, { email: `${slug}@smoke.local`, password: 'Correct-Horse-9' });
    if (l.status === 200) {
      saved[key] = `${slug}@smoke.local`;
      if (!FRESH) writeFileSync(ACCOUNTS, JSON.stringify(saved));
      check(`login_${key}`, true, l.status);
      return l.json?.data?.accessToken;
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  check(`login_${key}`, false, 'hesap oluşmadı');
  return undefined;
}

async function company(token) {
  const r = await call('POST', '/companies', token, {
    legalName: `Smoke Firma ${run} ${seq}`,
    taxNumber: uniqueVkn(),
    taxOffice: 'Kadıköy',
    addressLine: 'Moda Cad. No: 1',
    district: 'Kadıköy',
    city: 'İstanbul',
  });
  // Reused accounts (smoke-accounts.json) on the free plan already hold their one company:
  // the plan limit must answer, then the existing company is used.
  if (r.status === 403 && r.json?.error?.code === 'PLAN_LIMIT_REACHED') {
    const list = await call('GET', '/companies', token);
    const id = list.json?.data?.[0]?.id;
    check('company_plan_limit_reuse', Boolean(id), r.status);
    return id;
  }
  check('company_create', r.status === 201, r.status);
  return r.json?.data?.id;
}

const h = await call('GET', '/health');
check('health', h.status === 200 && h.json?.data?.status === 'ok', JSON.stringify(h.json?.data));

const tA = await register(`smk${run}a`);
const tB = await register(`smk${run}b`);
check('auth_me', (await call('GET', '/auth/me', tA)).status === 200);
check('auth_memberships', (await call('GET', '/auth/memberships', tA)).status === 200);
const cA = await company(tA);
const cB = await company(tB);

const cat = await call('POST', '/categories', tA, { name: `Kategori ${run}`, slug: `kat-${run}` });
check('category_create', cat.status === 201, cat.status);
const sku = `SMK-${run}`;
const prod = (s) =>
  call('POST', '/products', tA, {
    companyId: cA,
    name: `Ürün ${run}`,
    categoryId: cat.json?.data?.id,
    variants: [{ sku: s }],
  });
const p1 = await prod(sku);
check('product_create', p1.status === 201, `${p1.status} ${p1.json?.error?.code ?? ''}`);
const p2 = await prod(sku);
check('product_sku_taken_409', p2.status === 409, `${p2.status} ${p2.json?.error?.code ?? ''}`);
if (p1.json?.data?.id) {
  check('product_other_tenant_404', (await call('GET', `/products/${p1.json.data.id}`, tB)).status === 404);
}

// ORD-02 (elle sipariş; pazaryerine istek yok)
const variantId = p1.json?.data?.variants?.[0]?.id;
const ord = await call('POST', '/orders', tA, {
  companyId: cA,
  currency: 'TRY',
  shippingTotal: '9.90',
  items: [{ variantId, quantity: 2, unitPrice: '50.05' }],
});
check('order_create', ord.status === 201 && ord.json?.data?.total === '110.00', `${ord.status} ${ord.json?.data?.total ?? ord.json?.error?.code}`);
const ordId = ord.json?.data?.id;
const st = await call('POST', `/orders/${ordId}/status`, tA, { status: 'picking' });
check('order_status_change', st.status === 200 && st.json?.data?.statusHistory?.length === 2, st.status);
const bad = await call('POST', `/orders/${ordId}/status`, tA, { status: 'created' });
check('order_invalid_transition_409', bad.status === 409 && bad.json?.error?.code === 'ORDER_TRANSITION_INVALID', `${bad.status} ${bad.json?.error?.code}`);
check('order_other_tenant_404', (await call('GET', `/orders/${ordId}`, tB)).status === 404);

// INV-02 (yerel stok; pazaryerine istek yok)
const wh = await call('POST', '/warehouses', tA, { companyId: cA, name: `Depo ${run}`, isDefault: true });
check('warehouse_create', wh.status === 201, `${wh.status} ${wh.json?.error?.code ?? ''}`);
const mv = await call('POST', '/stock-movements', tA, { warehouseId: wh.json?.data?.id, variantId, quantity: 5, reason: 'opening' });
check('stock_opening', mv.status === 201, mv.status);
const o2 = await call('POST', '/orders', tA, { companyId: cA, currency: 'TRY', items: [{ variantId, quantity: 2, unitPrice: '1.00' }] });
const rs = await call('POST', `/orders/${o2.json?.data?.id}/reserve`, tA, {});
check('order_reserve', rs.status === 200, `${rs.status} ${rs.json?.error?.code ?? ''}`);
const lv1 = (await call('GET', `/stock-levels?variant_id=${variantId}`, tA)).json?.data?.[0];
check('stock_reserved', lv1?.onHand === 5 && lv1?.reserved === 2 && lv1?.available === 3, JSON.stringify(lv1 && { onHand: lv1.onHand, reserved: lv1.reserved }));
const sh = await call('POST', `/orders/${o2.json?.data?.id}/status`, tA, { status: 'shipped' });
const lv2 = (await call('GET', `/stock-levels?variant_id=${variantId}`, tA)).json?.data?.[0];
check('stock_shipped', sh.status === 200 && lv2?.onHand === 3 && lv2?.reserved === 0, `${sh.status} ${lv2?.onHand}/${lv2?.reserved}`);
const big = await call('POST', '/stock-movements', tA, { warehouseId: wh.json?.data?.id, variantId, quantity: -99, reason: 'adjustment' });
check('stock_negative_409', big.status === 409 && big.json?.error?.code === 'STOCK_INSUFFICIENT', `${big.status} ${big.json?.error?.code}`);
const ol = await call('GET', '/orders?status=picking', tA);
check('order_list', ol.status === 200 && ol.json?.data?.some((o) => o.id === ordId), ol.status);

// INT-03
const defs = await call('GET', '/channel-definitions', tA);
const ty = defs.json?.data?.find((d) => d.code === 'trendyol');
check('channel_definitions', defs.status === 200 && !!ty, defs.status);
check('channel_definitions_no_secret_values', !JSON.stringify(defs.json).match(/pattern|regex/i));
const creds = {};
for (const f of ty?.credentialFields ?? []) creds[f.key] = f.secret ? `sahte-${run}-gizli` : '123456';
const acc = await call('POST', `/companies/${cA}/channel-accounts`, tA, {
  channel: 'trendyol',
  name: `Smoke hesap ${run}`,
  credentials: creds,
});
check('channel_account_create', acc.status === 201, `${acc.status} ${acc.json?.error?.code ?? ''}`);
check('channel_account_masked', !JSON.stringify(acc.json).includes(`sahte-${run}-gizli`));
const accId = acc.json?.data?.id;
if (!accId) {
  skip(
    [
      'test_connection_live_disabled',
      'test_connection_other_tenant_404',
      'test_connection_no_token_401',
      'sync_jobs_list',
      'sync_jobs_other_tenant_404',
    ],
    'channel_account_create başarısız',
  );
} else {
  const testUrl = `/companies/${cA}/channel-accounts/${accId}/test-connection`;
  const tc = await call('POST', testUrl, tA);
  check(
    'test_connection_live_disabled',
    tc.status === 200 && tc.json?.data?.code === 'SYNC_LIVE_CALLS_DISABLED',
    `${tc.status} ${tc.json?.data?.code}`,
  );
  check('test_connection_other_tenant_404', (await call('POST', testUrl, tB)).status === 404);
  check('test_connection_no_token_401', (await call('POST', testUrl, null)).status === 401);
  const sj = await call('GET', `/companies/${cA}/channel-accounts/${accId}/sync-jobs`, tA);
  check('sync_jobs_list', sj.status === 200, sj.status);
  check(
    'sync_jobs_other_tenant_404',
    (await call('GET', `/companies/${cA}/channel-accounts/${accId}/sync-jobs`, tB)).status === 404,
  );
}
// IMG-01
{
  // Solid 600x600 PNG built with node:zlib (no image library needed inside the smoke container).
  const { deflateSync, crc32 } = await import('node:zlib');
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'ascii');
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const W = 600;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(W, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(W * 3, Buffer.from([0xcc, 0x33, 0x33]))]);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array(W).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const IMG_CHECKS = [
    'image_upload',
    'image_listed',
    'image_signed_url_200',
    'image_unsigned_403',
    'image_list_other_tenant_404',
    'image_upload_other_tenant_404',
    'image_delete_other_tenant_404',
    'image_upload_no_token_401',
    'image_invalid_4xx',
    'image_delete',
    'image_list_empty',
    'image_object_gone_404',
  ];
  const productId = p1.json?.data?.id;
  const imgs = `/products/${productId}/images`;
  const up = async (token, body) => {
    const r = await fetch(API + imgs, { method: 'POST', headers: { ...PROXY_HEADERS, 'content-type': 'application/octet-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const missing = [!tA && 'tenant A oturumu yok', !tB && 'tenant B oturumu yok', !productId && 'product_create başarısız'].filter(Boolean);
  if (missing.length) {
    // Prerequisites missing: no requests to "/products/undefined/images".
    skip(IMG_CHECKS, `görsel önkoşulu eksik: ${missing.join(', ')}`);
  } else {
    const u1 = await up(tA, png);
    const im = u1.json?.data;
    check('image_upload', u1.status === 201 && !!im?.id, `${u1.status} ${u1.json?.error?.code ?? ''}`);
    check('image_upload_other_tenant_404', (await up(tB, png)).status === 404);
    check('image_upload_no_token_401', (await up(null, png)).status === 401);
    const bad2 = await up(tA, Buffer.from('not an image'));
    check('image_invalid_4xx', bad2.status >= 400 && bad2.status < 500, `${bad2.status} ${bad2.json?.error?.code ?? ''}`);
    check('image_list_other_tenant_404', (await call('GET', imgs, tB)).status === 404);
    if (!im?.id) {
      // A real upload failure is already counted as FAIL above; only checks that need the uploaded image are skipped.
      skip(
        ['image_listed', 'image_signed_url_200', 'image_unsigned_403', 'image_delete_other_tenant_404', 'image_delete', 'image_list_empty', 'image_object_gone_404'],
        'image_upload başarısız',
      );
    } else {
      const l = (await call('GET', imgs, tA)).json?.data ?? [];
      const url = l[0]?.url ?? '';
      check('image_listed', l.length === 1 && l[0].id === im.id);
      if (!url) {
        skip(['image_signed_url_200', 'image_unsigned_403', 'image_object_gone_404'], 'liste imza URL\'si dönmedi (image_listed)');
      } else {
        const g = await fetch(url);
        check('image_signed_url_200', g.status === 200 && (g.headers.get('content-type') ?? '').startsWith('image/'), g.status);
        check('image_unsigned_403', (await fetch(url.split('?')[0])).status === 403);
      }
      check('image_delete_other_tenant_404', (await call('DELETE', `${imgs}/${im.id}`, tB)).status === 404);
      check('image_delete', (await call('DELETE', `${imgs}/${im.id}`, tA)).status === 204);
      check('image_list_empty', ((await call('GET', imgs, tA)).json?.data ?? [1]).length === 0);
      if (url) check('image_object_gone_404', (await fetch(url)).status === 404);
    }
  }
}
// Kullanıcı/davet
check('users_list', (await call('GET', '/users', tA)).status === 200);
check('invitations_list', (await call('GET', '/invitations', tA)).status === 200);
check('cB_exists', !!cB);

console.log(`\nSONUÇ: ${fail === 0 ? 'TÜMÜ GEÇTİ' : `${fail} BAŞARISIZ`}${skipped ? ` (${skipped} atlandı)` : ''}`);
process.exit(fail ? 1 : 0);
