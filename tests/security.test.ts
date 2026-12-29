// Phase 2 security tests (sandbox/test doubles only — no live PayPal/Gemini).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reporeadme-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_FILE = path.join(tmpDir, 'store.json');
process.env.AUTH_SECRET = 'test-secret-at-least-32-characters-long!!';
process.env.PAYPAL_TEST_MODE = 'true';
delete process.env.PAYPAL_CLIENT_ID;
delete process.env.PAYPAL_CLIENT_SECRET;
delete process.env.GEMINI_API_KEY;

const { app, store, mailOutbox, PLAN_TIERS, getOrCreateSubscription } = await import('../server.ts');
const { verifyPaymentBinding } = await import('../server-lib/payment.ts');
const { Store } = await import('../server-lib/store.ts');

let server: any;
let base = '';
before(async () => {
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

async function call(method: string, url: string, body?: any, token?: string) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

let token = '';
let userId = '';

test('RR-02 register issues token; forged/unsigned identity rejected', async () => {
  const reg = await call('POST', '/api/auth/register', { email: 'buyer@example.com', password: 'correct-horse-10' });
  assert.equal(reg.status, 201);
  token = reg.data.token; userId = reg.data.user.id;
  assert.ok(token && userId.startsWith('usr_'));
  assert.equal(reg.data.subscription.planId, 'trial');

  // No token, caller-supplied userId: rejected (the old default-user hole).
  assert.equal((await call('GET', '/api/user/subscription?userId=default-user')).status, 401);
  assert.equal((await call('GET', `/api/user/subscription?userId=${userId}`)).status, 401);
  // Forged token: rejected.
  assert.equal((await call('GET', '/api/user/subscription', undefined, 'forged.token')).status, 401);
  const tampered = token.slice(0, -2) + 'xx';
  assert.equal((await call('GET', '/api/user/subscription', undefined, tampered)).status, 401);
  // Real token works; wrong password does not.
  assert.equal((await call('GET', '/api/user/subscription', undefined, token)).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { email: 'buyer@example.com', password: 'wrong-password-1' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'buyer@example.com', password: 'correct-horse-10' })).status, 200);
});

test('RR-01 payment binding: amount/currency/custom_id mismatch rejected', () => {
  const starterOrder = {
    status: 'COMPLETED',
    purchase_units: [{
      custom_id: `starter|${userId}`,
      amount: { currency_code: 'USD', value: '2.99' },
      payments: { captures: [{ id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '2.99' } }] },
    }],
  };
  // Paid $2.99, claiming $93.99 tier: rejected.
  assert.equal(verifyPaymentBinding(starterOrder, PLAN_TIERS.pro_annual, userId).ok, false);
  // Correct tier/account: accepted.
  assert.equal(verifyPaymentBinding(starterOrder, PLAN_TIERS.starter, userId).ok, true);
  // Wrong account binding: rejected.
  assert.equal(verifyPaymentBinding(starterOrder, PLAN_TIERS.starter, 'usr_someoneelse').ok, false);
  // Wrong currency / non-completed: rejected.
  const eur = structuredClone(starterOrder); eur.purchase_units[0].payments.captures[0].amount.currency_code = 'EUR';
  assert.equal(verifyPaymentBinding(eur, PLAN_TIERS.starter, userId).ok, false);
  const approved = structuredClone(starterOrder); approved.status = 'APPROVED'; approved.purchase_units[0].payments.captures[0].status = 'APPROVED';
  assert.equal(verifyPaymentBinding(approved, PLAN_TIERS.starter, userId).ok, false);
});

let orderId = '';
test('RR-01/RR-04 sandbox capture: tier claim mismatch rejected, correct activates once, replay does not reset usage', async () => {
  const created = await call('POST', '/api/paypal/create-order', { tierId: 'starter' }, token);
  assert.equal(created.status, 200);
  orderId = created.data.orderId;
  assert.ok(orderId.startsWith('PAYPAL_TEST_'));

  // Claim pro_annual on a starter order: rejected, still trial.
  const mismatch = await call('POST', '/api/paypal/capture-order', { orderId, tierId: 'pro_annual' }, token);
  assert.equal(mismatch.status, 400);
  assert.equal((await call('GET', '/api/user/subscription', undefined, token)).data.subscription.planId, 'trial');

  // Correct capture activates starter.
  const cap = await call('POST', '/api/paypal/capture-order', { orderId, tierId: 'starter' }, token);
  assert.equal(cap.status, 200);
  assert.equal(cap.data.subscription.planId, 'starter');
  assert.equal(cap.data.alreadyProcessed, false);

  // Simulate usage, then replay via capture AND verify-session (webhook-race analogue).
  await store.updateSubscription(userId, (s: any) => { s.buildsUsed = 2; });
  const replay = await call('POST', '/api/paypal/capture-order', { orderId, tierId: 'starter' }, token);
  assert.equal(replay.status, 200);
  assert.equal(replay.data.alreadyProcessed, true);
  assert.equal(replay.data.subscription.buildsUsed, 2, 'replay must not reset usage');
  const replay2 = await call('GET', `/api/checkout/verify-session?session_id=${orderId}&plan=starter`, undefined, token);
  assert.equal(replay2.data.subscription.buildsUsed, 2);

  // Self-made test order (not server-issued): rejected.
  const fake = await call('POST', '/api/paypal/capture-order', { orderId: 'PAYPAL_TEST_FAKE123', tierId: 'pro_annual' }, token);
  assert.equal(fake.status, 402);
});

test('RR-05 malformed/oversized AI input rejected 400, not 500', async () => {
  const bad = await call('POST', '/api/generate/readme', { analysis: { fullName: 'x/y' } }, token);
  assert.equal(bad.status, 400);
  const goodAnalysis = {
    url: 'https://github.com/x/y', owner: 'x', repo: 'y', fullName: 'x/y',
    description: 'd', defaultBranch: 'main', primaryLanguage: 'TypeScript', license: 'MIT',
    stars: 1, forks: 0, openIssues: 0, topics: [], fileTree: [], detectedStack: [],
  };
  const oversized = await call('POST', '/api/generate/readme',
    { analysis: goodAnalysis, customInstructions: 'x'.repeat(5000) }, token);
  assert.equal(oversized.status, 400);
  // Valid shape but no Gemini key: truthful 503, no usage consumed.
  const beforeUsed = (await store.getSubscription(userId)).buildsUsed;
  const noKey = await call('POST', '/api/generate/readme', { analysis: goodAnalysis }, token);
  assert.equal(noKey.status, 503);
  assert.equal((await store.getSubscription(userId)).buildsUsed, beforeUsed);
  const badRewrite = await call('POST', '/api/generate/rewrite-section',
    { sectionTitle: 'T', sectionContent: 'x'.repeat(30000) }, token);
  assert.equal(badRewrite.status, 400);
});

test('RR-06 health truthfully degraded without Gemini key', async () => {
  const res = await fetch(base + '/api/health');
  const data = await res.json();
  assert.equal(res.status, 503);
  assert.equal(data.status, 'degraded');
  assert.equal(data.checks.geminiConfigured, false);
  assert.equal(data.checks.authSecretConfigured, true);
  const cfg = await (await fetch(base + '/api/config')).json();
  assert.equal(cfg.geminiConfigured, false);
  assert.ok(!JSON.stringify(cfg).includes('test-secret'), 'config must not leak secrets');
});

test('RR-03 persistence across simulated restart', () => {
  const reopened = new Store(process.env.DATA_FILE);
  assert.equal(reopened.getAccountByEmail('buyer@example.com')?.id, userId);
  assert.equal(reopened.getSubscription(userId)?.planId, 'starter');
  assert.equal(reopened.getSubscription(userId)?.buildsUsed, 2);
  assert.ok(reopened.getProcessedPayment(`order:${orderId}`), 'processed payment survives restart');
});

test('RR-07 trial expiry enforced', async () => {
  const reg = await call('POST', '/api/auth/register', { email: 'trial@example.com', password: 'correct-horse-10' });
  const id = reg.data.user.id;
  await store.updateSubscription(id, (s: any) => { s.currentPeriodEnd = new Date(Date.now() - 1000).toISOString(); });
  assert.equal((await getOrCreateSubscription(id)).status, 'expired');
});

test('QR claim: verified payer-email ownership required, activates once', async () => {
  await store.addUnclaimedPayment({
    captureId: 'QRCAP123', tierId: 'pro', amount: '9.99', currency: 'USD',
    payerEmail: 'buyer@example.com', receivedAt: new Date().toISOString(),
  });
  // Unverified account email: claim refused even though it matches payer.
  const unverified = await call('POST', '/api/paypal/claim-qr', { captureId: 'QRCAP123' }, token);
  assert.equal(unverified.status, 403);
  assert.equal(unverified.data.code, 'EMAIL_NOT_VERIFIED');
  // Verify buyer@example.com via the emailed token (test outbox).
  const mail = mailOutbox.filter((m: any) => m.email === 'buyer@example.com').pop();
  assert.ok(mail, 'verification email queued');
  const verifyUrl = new URL(mail.verifyUrl);
  assert.equal((await call('GET', verifyUrl.pathname + verifyUrl.search)).status, 200);
  // Token is single-use.
  assert.equal((await call('GET', verifyUrl.pathname + verifyUrl.search)).status, 400);
  const other = await call('POST', '/api/auth/register', { email: 'other@example.com', password: 'correct-horse-10' });
  const otherMail = mailOutbox.filter((m: any) => m.email === 'other@example.com').pop();
  const otherUrl = new URL(otherMail.verifyUrl);
  assert.equal((await call('GET', otherUrl.pathname + otherUrl.search)).status, 200);
  assert.equal((await call('POST', '/api/paypal/claim-qr', { captureId: 'QRCAP123' }, other.data.token)).status, 403);
  const claim = await call('POST', '/api/paypal/claim-qr', { captureId: 'QRCAP123' }, token);
  assert.equal(claim.status, 200);
  assert.equal(claim.data.subscription.planId, 'pro');
  assert.equal((await call('POST', '/api/paypal/claim-qr', { captureId: 'QRCAP123' }, token)).status, 404);
});
