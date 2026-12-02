// k6 gate for GET /plans/:id/dashboard (CLN-017) and GET /transactions (CLN-060).
//
// AUTH-002: registering needs the emailed link, so the gate has no self-registering fallback:
// K6_EMAIL / K6_PASSWORD are required (the user from `pnpm -F @power-budget/backend db:seed:k6`,
// which verifies it). CI always runs it this way.
//
// The seeded user has thousands
// of transactions with the SYNC-001 v2 columns, 70% mapped), the same dashboard scenario runs
// against that history and two GET /transactions scenarios are gated too: the first page and the
// `unmappedOnly` filter. That is the history-dependent cost (PERF-01, PERF-03, PERF-10) an empty
// fixture cannot show. CI always runs this variant.
//
//   k6 run -e K6_BASE_URL=http://localhost:3100 [-e K6_EMAIL=... -e K6_PASSWORD=...] \
//     tests/perf/dashboard.k6.js
import http from 'k6/http';
import { check, fail, sleep } from 'k6';

function scenario(exec) {
  return { executor: 'constant-vus', vus: 5, duration: '20s', exec };
}

// p95 limits: see tests/perf/sli-report.md ("GET /transactions gate") for the measured runs.
const TRANSACTIONS_P95_MS = Number(__ENV.K6_TRANSACTIONS_P95_MS || 150);

export const options = {
  scenarios: {
    dashboard: scenario('dashboard'),
    transactions_first_page: scenario('transactionsFirstPage'),
    transactions_unmapped: scenario('transactionsUnmapped'),
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    'http_req_duration{name:dashboard}': ['p(95)<300', 'p(99)<800'],
    'http_req_duration{name:transactions_first_page}': [
      `p(95)<${TRANSACTIONS_P95_MS}`,
      'p(99)<800',
    ],
    'http_req_duration{name:transactions_unmapped}': [`p(95)<${TRANSACTIONS_P95_MS}`, 'p(99)<800'],
  },
};

const BASE_URL = __ENV.K6_BASE_URL || 'http://localhost:3100';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function expectStatus(res, status, what) {
  if (res.status !== status) {
    fail(`${what}: ${res.status} ${res.body}`);
  }

  return res.json();
}

function loginAndFindPlan() {
  const auth = expectStatus(
    http.post(
      `${BASE_URL}/auth/login`,
      JSON.stringify({ email: __ENV.K6_EMAIL, password: __ENV.K6_PASSWORD }),
      { headers: { ...JSON_HEADERS, 'X-Forwarded-For': '10.254.0.3' } },
    ),
    201,
    'login',
  );
  const plans = expectStatus(
    http.get(`${BASE_URL}/plans`, { headers: { Authorization: `Bearer ${auth.accessToken}` } }),
    200,
    'plans',
  );
  if (plans.length === 0) {
    fail('the seeded user has no plan: run db:seed:k6');
  }

  return { token: auth.accessToken, planId: plans[0].id };
}

export function setup() {
  if (!__ENV.K6_EMAIL || !__ENV.K6_PASSWORD) {
    fail(
      'K6_EMAIL / K6_PASSWORD are required: run `pnpm -F @power-budget/backend db:seed:k6` first',
    );
  }

  return loginAndFindPlan();
}

export function dashboard(data) {
  const res = http.get(`${BASE_URL}/plans/${data.planId}/dashboard`, {
    headers: { Authorization: `Bearer ${data.token}` },
    tags: { name: 'dashboard' },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'is the requested plan': (r) => r.status === 200 && r.json('planId') === data.planId,
  });

  sleep(0.1);
}

function listTransactions(data, name, query) {
  const res = http.get(`${BASE_URL}/transactions?${query}`, {
    headers: { Authorization: `Bearer ${data.token}` },
    tags: { name },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'returns a full page': (r) => r.status === 200 && r.json('items').length === 50,
  });

  sleep(0.1);
}

export function transactionsFirstPage(data) {
  listTransactions(data, 'transactions_first_page', 'limit=50');
}

export function transactionsUnmapped(data) {
  listTransactions(data, 'transactions_unmapped', 'limit=50&unmappedOnly=true');
}
