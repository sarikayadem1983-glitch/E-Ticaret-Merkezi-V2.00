// OPS-06: p50/p95 of the main read paths against a test backend with seeded data.
// PERF_API, PERF_EMAIL, PERF_PASSWORD; optional PERF_REQUESTS (100), PERF_CONCURRENCY (10).
const API = process.env.PERF_API ?? 'http://127.0.0.1:4100/api/v1';
const N = Number(process.env.PERF_REQUESTS ?? 100);
const C = Number(process.env.PERF_CONCURRENCY ?? 10);

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: process.env.PERF_EMAIL, password: process.env.PERF_PASSWORD }),
});
if (!login.ok) throw new Error(`login ${login.status}`);
const headers = { authorization: `Bearer ${(await login.json()).data.accessToken}` };

const day = (ago) => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
const month = `from=${day(29)}&to=${day(0)}`;
const paths = [
  'orders?per_page=20',
  'orders?page=500&per_page=20',
  'orders?status=shipped&per_page=20',
  'dashboard/kpis',
  `reports/sales?${month}&group_by=day`,
  `reports/sales?${month}&group_by=product`,
  `reports/analytics?${month}`,
  `profit/report?${month}&group_by=product`,
  'reports/stock?days=30',
  'stock-levels?per_page=20',
  'stock-levels/low',
  'products?per_page=20',
];
const only = process.argv[2];
let failed = 0;
for (const path of paths.filter((p) => !only || p.includes(only))) {
  const times = [];
  const errors = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: C }, async () => {
      while (next++ < N) {
        const start = performance.now();
        const res = await fetch(`${API}/${path}`, { headers });
        await res.arrayBuffer();
        if (res.ok) times.push(performance.now() - start);
        else errors.set(res.status, (errors.get(res.status) ?? 0) + 1);
      }
    }),
  );
  times.sort((a, b) => a - b);
  const q = (p) => (times.length ? Math.round(times[Math.floor((times.length - 1) * p)]) : -1);
  failed += errors.size;
  console.log(`${path.split('&from')[0].padEnd(60)} p50=${q(0.5)} p95=${q(0.95)} max=${q(1)} ${errors.size ? JSON.stringify([...errors]) : ''}`);
}
process.exit(failed ? 1 : 0);
