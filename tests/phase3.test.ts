// Phase 3 tests: email-token lifecycle, concurrent payment replay,
// PostgreSQL store transaction logic (fake pool — no live DB available here;
// SQL semantics are asserted, real-PG verification remains a deploy blocker).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reporeadme-p3-'));
process.env.NODE_ENV = 'test';
process.env.DATA_FILE = path.join(tmpDir, 'store.json');
process.env.AUTH_SECRET = 'test-secret-at-least-32-characters-long!!';
process.env.PAYPAL_TEST_MODE = 'true';
delete process.env.DATABASE_URL;
delete process.env.PAYPAL_CLIENT_ID;
delete process.env.PAYPAL_CLIENT_SECRET;

const { app, store, mailOutbox } = await import('../server.ts');
const { PgStore } = await import('../server-lib/pg-store.ts');
const { hashEmailToken } = await import('../server-lib/email.ts');

let server: any; let base = '';
test.before(async () => {
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server?.close());

async function call(method: string, url: string, body?: any, token?: string) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}

test('email token: wrong/expired rejected, resend invalidates old token', async () => {
  const reg = await call('POST', '/api/auth/register', { email: 'verify@example.com', password: 'correct-horse-10' });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.emailVerified, false);
  assert.equal((await call('GET', '/api/auth/verify-email?token=wrong-token-value')).status, 400);
  const first = mailOutbox.filter((m: any) => m.email === 'verify@example.com').pop();
  const firstUrl = new URL(first.verifyUrl);
  // Resend: old token must die.
  assert.equal((await call('POST', '/api/auth/resend-verification', {}, reg.data.token)).status, 200);
  assert.equal((await call('GET', firstUrl.pathname + firstUrl.search)).status, 400);
  const second = mailOutbox.filter((m: any) => m.email === 'verify@example.com').pop();
  const secondUrl = new URL(second.verifyUrl);
  assert.equal((await call('GET', secondUrl.pathname + secondUrl.search)).status, 200);
  const me = await call('GET', '/api/auth/me', undefined, reg.data.token);
  assert.equal(me.data.user.emailVerified, true);
  // Expired token record is refused.
  await store.createEmailToken({
    tokenHash: hashEmailToken('expired-token'), accountId: reg.data.user.id,
    expiresAt: new Date(Date.now() - 1000).toISOString(),
  });
  assert.equal(await store.consumeEmailToken(hashEmailToken('expired-token')), null);
});

test('concurrent capture/verify replay: exactly one activation, usage intact', async () => {
  const reg = await call('POST', '/api/auth/register', { email: 'race@example.com', password: 'correct-horse-10' });
  const token = reg.data.token;
  const created = await call('POST', '/api/paypal/create-order', { tierId: 'starter' }, token);
  const orderId = created.data.orderId;
  const results = await Promise.all([
    call('POST', '/api/paypal/capture-order', { orderId, tierId: 'starter' }, token),
    call('POST', '/api/paypal/capture-order', { orderId, tierId: 'starter' }, token),
    call('GET', `/api/checkout/verify-session?session_id=${orderId}&plan=starter`, undefined, token),
    call('POST', '/api/paypal/capture-order', { orderId, tierId: 'starter' }, token),
  ]);
  assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.status)));
  assert.equal(results.filter((r) => r.data.alreadyProcessed === false).length, 1, 'exactly one fresh activation');
  await store.updateSubscription(reg.data.user.id, (s: any) => { s.buildsUsed = 3; });
  const replay = await call('POST', '/api/paypal/capture-order', { orderId, tierId: 'starter' }, token);
  assert.equal(replay.data.subscription.buildsUsed, 3);
});

test('concurrent QR claims: exactly one winner', async () => {
  const reg = await call('POST', '/api/auth/register', { email: 'qrrace@example.com', password: 'correct-horse-10' });
  const mail = mailOutbox.filter((m: any) => m.email === 'qrrace@example.com').pop();
  const u = new URL(mail.verifyUrl);
  assert.equal((await call('GET', u.pathname + u.search)).status, 200);
  await store.addUnclaimedPayment({
    captureId: 'QRRACE1', tierId: 'starter', amount: '2.99', currency: 'USD',
    payerEmail: 'qrrace@example.com', receivedAt: new Date().toISOString(),
  });
  const results = await Promise.all([1, 2, 3].map(() =>
    call('POST', '/api/paypal/claim-qr', { captureId: 'QRRACE1' }, reg.data.token)));
  assert.equal(results.filter((r) => r.status === 200 && r.data.alreadyProcessed === false).length, 1);
  assert.ok(results.every((r) => r.status === 200 || r.status === 404));
});

// Fake PG pool recording SQL and simulating unique-conflict on 2nd insert.
function fakePool(conflictOnPaymentInsert = false) {
  const queries: string[] = [];
  let paymentInserts = 0;
  const client = {
    async query(text: string) {
      queries.push(text);
      if (/INSERT INTO processed_payments/.test(text)) {
        paymentInserts += 1;
        if (conflictOnPaymentInsert || paymentInserts > 2) return { rows: [], rowCount: 0 };
        return { rows: [{ key: 'k' }], rowCount: 1 };
      }
      if (/FROM unclaimed_payments/.test(text)) {
        return { rows: [{ payer_email: 'buyer@example.com' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return {
    queries,
    async query(text: string) { queries.push(text); return { rows: [], rowCount: 0 }; },
    async connect() { return client; },
  };
}
const sub: any = { planId: 'starter', status: 'active', buildsUsed: 0, buildsAllowance: 5, rewritesUsed: 0, rewritesAllowance: 3 };
const payment: any = {
  key: 'order:O1', userId: 'usr_1', tierId: 'starter', orderId: 'O1', captureId: 'C1',
  amount: '2.99', currency: 'USD', processedAt: new Date().toISOString(),
};

test('PgStore: migrations carry unique idempotency constraints', async () => {
  const pool = fakePool();
  const pg = new PgStore(undefined, pool as any);
  await pg.init();
  const ddl = pool.queries.join('\n');
  assert.match(ddl, /processed_payments_order_uidx/);
  assert.match(ddl, /processed_payments_capture_uidx/);
  assert.match(ddl, /email_verification_tokens/);
  assert.match(ddl, /email TEXT NOT NULL UNIQUE/);
});

test('PgStore activatePayment: transaction commits once, conflict rolls back', async () => {
  const okPool = fakePool(false);
  const pg = new PgStore(undefined, okPool as any);
  const r1 = await pg.activatePayment('usr_1', sub, [payment, { ...payment, key: 'capture:C1' }]);
  assert.equal(r1.alreadyProcessed, false);
  assert.ok(okPool.queries.some((q) => q === 'BEGIN') && okPool.queries.some((q) => q === 'COMMIT'));
  assert.ok(okPool.queries.some((q) => /ON CONFLICT DO NOTHING/.test(q)));

  const conflictPool = fakePool(true);
  const pg2 = new PgStore(undefined, conflictPool as any);
  const r2 = await pg2.activatePayment('usr_1', sub, [payment]);
  assert.equal(r2.alreadyProcessed, true);
  assert.ok(conflictPool.queries.some((q) => q === 'ROLLBACK'));
  assert.ok(!conflictPool.queries.some((q) => q === 'COMMIT'));
});

test('PgStore claimQr: email mismatch rolls back, match commits', async () => {
  const pool = fakePool(false);
  const pg = new PgStore(undefined, pool as any);
  const bad = await pg.claimQr('CAP1', 'usr_1', 'other@example.com', sub, { ...payment, key: 'capture:CAP1' });
  assert.equal(bad.status, 'email_mismatch');
  const good = await pg.claimQr('CAP1', 'usr_1', 'buyer@example.com', sub, { ...payment, key: 'capture:CAP1' });
  assert.equal(good.status, 'claimed');
});
