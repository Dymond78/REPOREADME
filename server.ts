import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { PlanTier, PlanTierId, UserSubscription, RepoAnalysis, ReadmeGenerationResult } from './src/types';
import { JsonStore, type AppStore } from './server-lib/store';
import { PgStore } from './server-lib/pg-store';
import { createMailer, newEmailToken, hashEmailToken, mailOutbox } from './server-lib/email';
import { hashPassword, verifyPassword, issueToken, verifyToken, newAccountId, validateCredentials, authSecretConfigured } from './server-lib/auth';
import { verifyPaymentBinding } from './server-lib/payment';
import { validateGenerateBody, validateRewriteBody, isValidOrderId } from './server-lib/validation';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Behind Render's reverse proxy: trust X-Forwarded-Proto/For so req.protocol
// is https and req.ip is the real client IP (needed for rate limiting).
app.set('trust proxy', 1);
// Don't advertise the framework.
app.disable('x-powered-by');

// Security headers — minimal safe set, no extra dependency.
// CSP is applied in production only: Vite dev mode injects inline HMR scripts
// that a script-src 'self' policy would block.
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    // SPA assets are same-origin files; README badge images load from shields.io (https).
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    );
  }
  next();
});

// ---- In-memory per-IP rate limiting (no extra dependency) ----
// The generate endpoints spend the owner's Gemini key and the PayPal order
// endpoint spends the owner's PayPal account, so one abuser must not be able
// to hammer them. Limits are generous for real humans (a few READMEs per
// session) and tight enough to stop a script draining the key.
function createRateLimiter(windowMs: number, max: number, message: string) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, windowMs);
  timer.unref?.();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    let bucket = buckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000).toString());
      res.status(429).json({ error: message });
      return;
    }
    next();
  };
}

const generateLimiter = createRateLimiter(10 * 60 * 1000, 15, 'Too many generation requests. Please wait a few minutes and try again.');
const analyzeLimiter = createRateLimiter(10 * 60 * 1000, 30, 'Too many repository analyses. Please wait a few minutes and try again.');
const paymentLimiter = createRateLimiter(10 * 60 * 1000, 10, 'Too many payment requests. Please wait a few minutes and try again.');
const authLimiter = createRateLimiter(10 * 60 * 1000, 20, 'Too many sign-in attempts. Please wait a few minutes and try again.');

// Middleware
// Capture the raw body so the PayPal webhook signature can be verified
// against the exact bytes PayPal sent (express.json() alone loses them).
app.use(express.json({
  limit: '256kb', // RR-05: was 10mb; validated field caps are far smaller
  verify: (req: any, _res: Response, buf: Buffer) => {
    req.rawBody = buf.toString('utf8');
  },
}));
app.use(express.urlencoded({ extended: true, limit: '64kb' }));
app.use(express.static(path.join(process.cwd(), 'public')));

// Durable state (RR-03/Phase 3): PostgreSQL when DATABASE_URL is set
// (production persistence + transactional payment idempotency). JSON file
// store is local-dev/test only; production without DATABASE_URL is degraded
// unless the owner explicitly sets ALLOW_JSON_STORE=true (persistent disk).
const store: AppStore = process.env.DATABASE_URL ? new PgStore() : new JsonStore();
const mailer = createMailer();
function storeProductionReady(): boolean {
  return store.kind === 'postgres' || process.env.NODE_ENV !== 'production' || process.env.ALLOW_JSON_STORE === 'true';
}

// Pricing spec definition with exact PayPal QR codes and strict allowances
const PLAN_TIERS: Record<PlanTierId, PlanTier> = {
  trial: {
    id: 'trial',
    name: 'Trial',
    priceDisplay: 'Free',
    priceNumeric: 0,
    interval: 'one-time',
    buildsAllowance: 1,
    rewritesAllowance: 0,
    description: 'One-time test build to experience AI README generation.',
    features: [
      '1 full README build',
      'Shields.io dynamic badges',
      'Auto-detected tech stack',
      'Export Markdown & preview',
    ],
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    priceDisplay: '$2.99',
    priceNumeric: 2.99,
    interval: 'month',
    buildsAllowance: 5,
    rewritesAllowance: 3,
    description: 'Perfect for indie devs maintaining a handful of repositories.',
    popular: false,
    qrCodeUrl: 'https://www.paypal.com/ncp/payment/VN39XMVC4PL2E',
    qrCodeImage: '/RepoReadme-qrcode.png',
    features: [
      '5 full README builds / month (no rollover)',
      '3 section rewrites / month (no rollover)',
      'Scan-to-Pay PayPal QR Code',
      'API-doc generator',
      'Shields.io dynamic badges',
      'Chrome extension access',
      'Standard support',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceDisplay: '$9.99',
    priceNumeric: 9.99,
    interval: 'month',
    buildsAllowance: 15,
    rewritesAllowance: 10,
    description: 'For active open-source maintainers and fast-shipping teams.',
    popular: true,
    qrCodeUrl: 'https://www.paypal.com/ncp/payment/2JMH8JEG4EQ3L',
    qrCodeImage: '/RepoReadme-mth-qrcode.png',
    features: [
      '15 full README builds / month (no rollover)',
      '10 section rewrites / month (no rollover)',
      'Scan-to-Pay PayPal QR Code',
      'Re-generation on push (GitHub App)',
      'Complete API doc extraction',
      'Mermaid architecture diagrams',
      'Chrome Extension 1-click injection',
      'Priority AI generation speed',
    ],
  },
  pro_annual: {
    id: 'pro_annual',
    name: 'Pro Annual',
    priceDisplay: '$93.99',
    priceNumeric: 93.99,
    interval: 'year',
    buildsAllowance: 20,
    rewritesAllowance: 15,
    description: 'Best value: 20 full writes & 15 rewrites every month (no rollover), billed annually.',
    popular: false,
    qrCodeUrl: 'https://www.paypal.com/ncp/payment/QZMZWCRHSJTPQ',
    qrCodeImage: '/RepoReadme-yearly-qrcode (1).png',
    features: [
      '20 full README writes / month (strictly no rollover)',
      '15 section rewrites / month (strictly no rollover)',
      'Monthly quota resets automatically — unused writes expire',
      'Scan-to-Pay PayPal QR Code',
      'Save >21% compared to monthly ($93.99/year)',
      'Re-generation on push (GitHub App)',
      'Automated pull request updater',
      'VIP support & priority generation',
    ],
  },
};

// PayPal helpers
function getPayPalConfig() {
  const clientId = (process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.PAYPAL_CLIENT_SECRET || '').trim();
  const rawMode = (process.env.PAYPAL_MODE || '').trim().toLowerCase();
  // RR-08 fail-safe: default to 'sandbox' unless explicitly set to 'live'.
  // Production MUST set PAYPAL_MODE=live explicitly (owner action on deploy).
  const mode = rawMode === 'live' ? 'live' : 'sandbox';
  const configured = Boolean(clientId.length > 3 && clientSecret.length > 3 && !clientId.startsWith('http'));
  const baseUrl = mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  // Webhook ID from the PayPal developer dashboard (the webhook registered at
  // POST /api/paypal/webhook). Required to verify incoming webhooks.
  const webhookId = (process.env.PAYPAL_WEBHOOK_ID || '').trim();
  // Simulation ("free test order") mode is OFF unless explicitly enabled.
  // Never silently hand out paid tiers in production because keys are missing.
  const testMode = process.env.PAYPAL_TEST_MODE === 'true';
  return { configured, clientId, clientSecret, mode, baseUrl, webhookId, testMode };
}

async function getPayPalAccessToken(clientId: string, clientSecret: string, baseUrl: string): Promise<string> {
  const auth = Buffer.from(`${clientId.trim()}:${clientSecret.trim()}`).toString('base64');
  const tokenRes = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`PayPal authentication failed (${tokenRes.status}): ${errText}`);
  }

  const tokenData = await tokenRes.json() as any;
  return tokenData.access_token;
}

// Verify an incoming PayPal webhook against PayPal's own signature check.
// Returns false when PayPal is not configured, no webhook ID is set, the
// transmission headers are missing, or PayPal says the signature is bad.
// NEVER trust a webhook body without this — anyone can POST a fake
// "payment completed" event otherwise.
async function verifyPayPalWebhook(req: Request): Promise<boolean> {
  const payPal = getPayPalConfig();
  if (!payPal.configured || !payPal.webhookId) return false;

  const transmissionId = req.get('paypal-transmission-id');
  const transmissionTime = req.get('paypal-transmission-time');
  const certUrl = req.get('paypal-cert-url');
  const authAlgo = req.get('paypal-auth-algo');
  const transmissionSig = req.get('paypal-transmission-sig');
  if (!transmissionId || !transmissionTime || !certUrl || !authAlgo || !transmissionSig) {
    return false;
  }

  let eventBody: unknown;
  try {
    eventBody = JSON.parse((req as any).rawBody || '{}');
  } catch {
    return false;
  }

  const accessToken = await getPayPalAccessToken(payPal.clientId, payPal.clientSecret, payPal.baseUrl);
  const verifyRes = await fetch(`${payPal.baseUrl}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      transmission_id: transmissionId,
      transmission_time: transmissionTime,
      cert_url: certUrl,
      auth_algo: authAlgo,
      transmission_sig: transmissionSig,
      webhook_id: payPal.webhookId,
      webhook_event: eventBody,
    }),
  });

  if (!verifyRes.ok) {
    console.error(`PayPal webhook verification call failed (${verifyRes.status})`);
    return false;
  }
  const data = await verifyRes.json() as any;
  return data.verification_status === 'SUCCESS';
}

// Single place that grants a paid tier (RR-01/RR-04). Callers must already
// have verified the payment binding (amount/currency/custom_id) via
// verifyPaymentBinding. Idempotent: the same order/capture processed again
// (capture + webhook, retries, replay) returns the existing subscription
// WITHOUT resetting usage or allowance.
function makePaidSubscription(tier: PlanTier, opts: { customerEmail?: string; paypalOrderId?: string; paypalCaptureId?: string }): UserSubscription {
  const now = Date.now();
  return {
    planId: tier.id,
    status: 'active',
    buildsUsed: 0,
    buildsAllowance: tier.buildsAllowance,
    rewritesUsed: 0,
    rewritesAllowance: tier.rewritesAllowance,
    currentPeriodEnd: new Date(now + (tier.interval === 'year' ? 365 : 30) * 24 * 60 * 60 * 1000).toISOString(),
    monthlyResetDate: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
    lastResetDate: new Date(now).toISOString(),
    rolloverPolicy: 'no_rollover',
    customerEmail: opts.customerEmail,
    paymentProvider: 'paypal',
    paypalOrderId: opts.paypalOrderId,
    paypalCaptureId: opts.paypalCaptureId,
    autoRegenOnPush: tier.id === 'pro' || tier.id === 'pro_annual',
  };
}

async function activateOnce(
  userId: string,
  tier: PlanTier,
  opts: { customerEmail?: string; paypalOrderId?: string; paypalCaptureId?: string; amount: string; currency: string },
): Promise<{ subscription: UserSubscription; alreadyProcessed: boolean }> {
  const keys = [
    opts.paypalOrderId ? `order:${opts.paypalOrderId}` : null,
    opts.paypalCaptureId ? `capture:${opts.paypalCaptureId}` : null,
  ].filter(Boolean) as string[];
  const sub = makePaidSubscription(tier, opts);
  const payments = keys.map((key) => ({
    key, userId, tierId: tier.id,
    orderId: opts.paypalOrderId, captureId: opts.paypalCaptureId,
    amount: opts.amount, currency: opts.currency,
    processedAt: new Date().toISOString(),
  }));
  // Atomic in both stores (PG transaction + unique constraints; JSON sync).
  const result = await store.activatePayment(userId, sub, payments);
  if (result.alreadyProcessed) {
    return { subscription: await getOrCreateSubscription(result.priorUserId || userId), alreadyProcessed: true };
  }
  return { subscription: sub, alreadyProcessed: false };
}

// QR payment links have a fixed amount per tier, so a verified webhook for a
// QR (ncp link) payment can be matched to its tier by amount. QR payments
// carry NO account binding, so they are stored as unclaimed and only
// activated when the authenticated account whose email matches the payer
// claims them (POST /api/paypal/claim-qr). Never auto-activate a shared user.
const TIER_BY_PAYPAL_AMOUNT: Record<string, PlanTierId> = {
  '2.99': 'starter',
  '9.99': 'pro',
  '93.99': 'pro_annual',
};

// Gemini initialization (RR-06 truthful health: configured != healthy;
// track last observed success/failure without probing on health checks,
// which would spend the owner's quota).
let geminiClient: GoogleGenAI | null = null;
let lastGeminiSuccessAt: string | null = null;
let lastGeminiErrorAt: string | null = null;
function geminiConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return key.length > 10 && !key.startsWith('MY_');
}
function getGemini(): GoogleGenAI {
  if (!geminiClient) {
    const key = process.env.GEMINI_API_KEY;
    geminiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

// Helpers
function checkAndResetMonthlyQuota(sub: UserSubscription): boolean {
  // RR-07: trial expiry is enforced (previously ignored).
  if (sub.status === 'trial') {
    if (sub.currentPeriodEnd && Date.now() > new Date(sub.currentPeriodEnd).getTime()) {
      sub.status = 'expired';
      return true;
    }
    return false;
  }
  if (sub.status !== 'active') return false;
  const now = new Date();

  // If full annual/monthly subscription period has expired
  if (sub.currentPeriodEnd && now.getTime() > new Date(sub.currentPeriodEnd).getTime()) {
    sub.status = 'expired';
    return true;
  }

  // Monthly cycle turnover check:
  // "make sure the year subscriptions they get 20 full writes an 15 rewrites per month n they dont roll over."
  if (sub.monthlyResetDate) {
    const resetTime = new Date(sub.monthlyResetDate).getTime();
    if (now.getTime() >= resetTime) {
      // Month elapsed! Quota resets back to 0. Unused writes/rewrites DO NOT roll over.
      sub.buildsUsed = 0;
      sub.rewritesUsed = 0;
      sub.lastResetDate = now.toISOString();

      let nextReset = new Date(sub.monthlyResetDate);
      while (nextReset.getTime() <= now.getTime()) {
        nextReset = new Date(nextReset.getTime() + 30 * 24 * 60 * 60 * 1000);
      }
      sub.monthlyResetDate = nextReset.toISOString();
      return true;
    }
  }
  return false;
}

async function getOrCreateSubscription(userId: string): Promise<UserSubscription> {
  let sub = await store.getSubscription(userId);
  if (!sub) {
    const now = Date.now();
    sub = {
      planId: 'trial',
      status: 'trial',
      buildsUsed: 0,
      buildsAllowance: PLAN_TIERS.trial.buildsAllowance,
      rewritesUsed: 0,
      rewritesAllowance: PLAN_TIERS.trial.rewritesAllowance,
      currentPeriodEnd: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
      monthlyResetDate: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
      lastResetDate: new Date(now).toISOString(),
      rolloverPolicy: 'no_rollover',
      autoRegenOnPush: false,
    };
    await store.setSubscription(userId, sub);
  } else if (checkAndResetMonthlyQuota(sub)) {
    await store.setSubscription(userId, sub);
  }
  return sub;
}

// ---- Authentication (RR-02): identity ONLY from a verified bearer token ----
interface AuthedRequest extends Request { userId?: string; userEmail?: string; emailVerified?: boolean }
async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const payload = verifyToken(token);
  const account = payload ? await store.getAccount(payload.sub).catch(() => undefined) : undefined;
  if (!payload || !account) {
    res.status(401).json({ error: 'Sign in required', code: 'AUTH_REQUIRED' });
    return;
  }
  req.userId = payload.sub;
  req.userEmail = account.email;
  req.emailVerified = Boolean(account.emailVerifiedAt);
  next();
}

// ================= API ROUTES =================

// 1. Health & Config (RR-06: truthful, no key material)
app.get('/api/health', async (req: Request, res: Response) => {
  const payPal = getPayPalConfig();
  const checks = {
    geminiConfigured: geminiConfigured(),
    geminiLastSuccessAt: lastGeminiSuccessAt,
    geminiLastErrorAt: lastGeminiErrorAt,
    paypalConfigured: payPal.configured,
    paypalMode: payPal.mode,
    authSecretConfigured: authSecretConfigured(),
    storeKind: store.kind,
    storeReady: storeProductionReady() && (await store.healthCheck().catch(() => false)),
    emailDeliveryConfigured: mailer.configured,
  };
  const degraded = !checks.geminiConfigured || !checks.authSecretConfigured || !checks.storeReady;
  res.status(degraded ? 503 : 200).json({
    status: degraded ? 'degraded' : 'ok',
    timestamp: new Date().toISOString(),
    checks,
  });
});

app.get('/api/config', (req: Request, res: Response) => {
  const payPal = getPayPalConfig();
  // Only booleans and public config leave the server — never any key,
  // secret, or fragment of one.
  res.json({
    paypalConfigured: payPal.configured,
    paypalMode: payPal.mode,
    geminiConfigured: geminiConfigured(),
    paypalNotice: payPal.configured
      ? `PayPal ${payPal.mode.toUpperCase()} REST API Active`
      : 'PayPal checkout is not configured on this server',
    plans: PLAN_TIERS,
    appUrl: process.env.APP_URL || `http://localhost:${PORT}`,
  });
});

// 1b. Auth: register / login / me
app.post('/api/auth/register', authLimiter, async (req: Request, res: Response) => {
  const creds = validateCredentials(req.body);
  if ('error' in creds) { res.status(400).json({ error: creds.error }); return; }
  if (await store.getAccountByEmail(creds.email)) {
    res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
    return;
  }
  const account = {
    id: newAccountId(),
    email: creds.email,
    passwordHash: hashPassword(creds.password),
    createdAt: new Date().toISOString(),
    emailVerifiedAt: null,
  };
  await store.createAccount(account);
  await issueEmailVerification(account.id, account.email, req).catch((err) =>
    console.error('[email] verification send failed:', err?.message));
  const subscription = await getOrCreateSubscription(account.id);
  res.status(201).json({
    token: issueToken(account.id, account.email),
    user: { id: account.id, email: account.email, emailVerified: Boolean(account.emailVerifiedAt) },
    subscription, tier: PLAN_TIERS[subscription.planId],
  });
});

app.post('/api/auth/login', authLimiter, async (req: Request, res: Response) => {
  const creds = validateCredentials(req.body);
  if ('error' in creds) { res.status(400).json({ error: creds.error }); return; }
  const account = await store.getAccountByEmail(creds.email);
  if (!account || !verifyPassword(creds.password, account.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  const subscription = await getOrCreateSubscription(account.id);
  res.json({
    token: issueToken(account.id, account.email),
    user: { id: account.id, email: account.email, emailVerified: Boolean(account.emailVerifiedAt) },
    subscription, tier: PLAN_TIERS[subscription.planId],
  });
});

app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res: Response) => {
  const subscription = await getOrCreateSubscription(req.userId as string);
  res.json({ user: { id: req.userId, email: req.userEmail, emailVerified: Boolean(req.emailVerified) }, subscription, tier: PLAN_TIERS[subscription.planId] });
});

// Verified email ownership (Phase 3): required before QR payment claims.
async function issueEmailVerification(accountId: string, email: string, req: Request): Promise<void> {
  const { token, tokenHash, expiresAt } = newEmailToken();
  await store.createEmailToken({ tokenHash, accountId, expiresAt });
  const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  await mailer.sendVerificationEmail(email, `${appUrl}/api/auth/verify-email?token=${encodeURIComponent(token)}`);
}
app.post('/api/auth/resend-verification', authLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  if (req.emailVerified) { res.json({ verified: true }); return; }
  try {
    await issueEmailVerification(req.userId as string, req.userEmail as string, req);
    res.json({ sent: true });
  } catch {
    res.status(503).json({ error: 'Email delivery is not configured on this server', code: 'EMAIL_NOT_CONFIGURED' });
  }
});
app.get('/api/auth/verify-email', authLimiter, async (req: Request, res: Response) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const accountId = token && token.length <= 200 ? await store.consumeEmailToken(hashEmailToken(token)) : null;
  if (!accountId) { res.status(400).json({ error: 'Verification link is invalid, expired, or already used' }); return; }
  res.json({ verified: true });
});

// 2. User Subscription State
app.get('/api/user/subscription', requireAuth, async (req: AuthedRequest, res: Response) => {
  const sub = await getOrCreateSubscription(req.userId as string);
  res.json({ subscription: sub, tier: PLAN_TIERS[sub.planId] });
});

// NOTE: there is deliberately NO endpoint that lets a client set its own
// tier or reset its own quota. Paid tiers are granted only by the server
// after PayPal itself confirms a payment (capture-order, verify-session,
// or a signature-verified webhook). A self-serve "upgrade" endpoint would
// let anyone give themselves Pro Annual for free.

// 3. GitHub Repository Analysis
app.post('/api/github/analyze', analyzeLimiter, async (req: Request, res: Response) => {
  try {
    const { repoUrl, githubToken } = req.body;
    if (!repoUrl || typeof repoUrl !== 'string' || repoUrl.length > 500) {
      res.status(400).json({ error: 'Repository URL is required' });
      return;
    }
    // A caller-supplied GitHub token must be a single token value, never
    // something that could smuggle headers or newlines into our requests.
    if (githubToken !== undefined && (typeof githubToken !== 'string' || /[\r\n\s]/.test(githubToken) || githubToken.length > 255)) {
      res.status(400).json({ error: 'Invalid GitHub token format' });
      return;
    }

    // Parse owner/repo from multiple URL patterns (e.g. github.com/owner/repo or owner/repo)
    let cleaned = repoUrl.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '');
    cleaned = cleaned.replace(/^\/+|\/+$/g, '');
    const parts = cleaned.split('/');

    if (parts.length < 2) {
      res.status(400).json({ error: 'Please provide a valid GitHub repository path (e.g., owner/repo or https://github.com/owner/repo)' });
      return;
    }

    const owner = parts[0];
    const repo = parts[1];
    // Strict allow-list: owner/repo may only contain the characters GitHub
    // allows. The host is fixed to api.github.com / raw.githubusercontent.com,
    // but unvalidated segments could still inject extra paths or query
    // strings into those requests.
    const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/;
    const repoPattern = /^[A-Za-z0-9._-]+$/;
    if (!ownerPattern.test(owner) || !repoPattern.test(repo) || repo.length > 100) {
      res.status(400).json({ error: 'Please provide a valid GitHub repository path (e.g., owner/repo or https://github.com/owner/repo)' });
      return;
    }
    const fullName = `${owner}/${repo}`;

    const headers: Record<string, string> = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'Readme-App-AI-Service',
    };
    if (githubToken && githubToken.trim() !== '') {
      headers['Authorization'] = `Bearer ${githubToken.trim()}`;
    }

    // Fetch repository main details
    const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
    if (!repoRes.ok) {
      if (repoRes.status === 404) {
        res.status(404).json({ error: `Repository "${fullName}" not found. If this is a private repository, please provide a GitHub Personal Access Token.` });
        return;
      }
      if (repoRes.status === 403) {
        res.status(403).json({ error: 'GitHub API rate limit reached. Please provide a GitHub Token to continue or try again later.' });
        return;
      }
      res.status(repoRes.status).json({ error: `GitHub API error: ${repoRes.statusText}` });
      return;
    }

    const repoData = await repoRes.json();

    // Fetch root files list
    let fileTree: string[] = [];
    try {
      const contentsRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents`, { headers });
      if (contentsRes.ok) {
        const contentsData = await contentsRes.json();
        if (Array.isArray(contentsData)) {
          fileTree = contentsData.map((item: any) => item.name);
        }
      }
    } catch (e) {
      console.warn('Failed to fetch repo contents:', e);
    }

    // Fetch package.json if available
    let packageManifest: any = undefined;
    if (fileTree.includes('package.json')) {
      try {
        const pkgRes = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${repoData.default_branch || 'main'}/package.json`, { headers });
        if (pkgRes.ok) {
          packageManifest = await pkgRes.json();
        }
      } catch (e) {
        console.warn('Failed to parse package.json:', e);
      }
    }

    // Fetch existing README if available
    let existingReadme = '';
    const readmeFile = fileTree.find(f => /^readme(\.md|\.markdown|\.txt)?$/i.test(f));
    if (readmeFile) {
      try {
        const readmeRes = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${repoData.default_branch || 'main'}/${readmeFile}`, { headers });
        if (readmeRes.ok) {
          existingReadme = await readmeRes.text();
          if (existingReadme.length > 5000) {
            existingReadme = existingReadme.substring(0, 5000) + '...[truncated]';
          }
        }
      } catch (e) {
        console.warn('Failed to fetch existing readme:', e);
      }
    }

    // Detect tech stack
    const detectedStack: string[] = [];
    if (repoData.language) detectedStack.push(repoData.language);
    if (fileTree.includes('package.json')) detectedStack.push('Node.js');
    if (fileTree.includes('tsconfig.json')) detectedStack.push('TypeScript');
    if (fileTree.includes('Dockerfile') || fileTree.includes('docker-compose.yml')) detectedStack.push('Docker');
    if (fileTree.includes('Cargo.toml')) detectedStack.push('Rust');
    if (fileTree.includes('go.mod')) detectedStack.push('Go');
    if (fileTree.includes('requirements.txt') || fileTree.includes('pyproject.toml')) detectedStack.push('Python');
    if (fileTree.includes('Gemfile')) detectedStack.push('Ruby');

    if (packageManifest?.dependencies) {
      const deps = Object.keys(packageManifest.dependencies);
      if (deps.includes('react')) detectedStack.push('React');
      if (deps.includes('next')) detectedStack.push('Next.js');
      if (deps.includes('vue')) detectedStack.push('Vue');
      if (deps.includes('express')) detectedStack.push('Express');
      if (deps.includes('tailwindcss')) detectedStack.push('Tailwind CSS');
      if (deps.includes('stripe')) detectedStack.push('Stripe');
      if (deps.includes('@google/genai')) detectedStack.push('Gemini AI');
    }

    const uniqueStack = Array.from(new Set(detectedStack));

    const analysis: RepoAnalysis = {
      url: repoData.html_url,
      owner,
      repo,
      fullName,
      description: repoData.description || 'Modern open-source project',
      stars: repoData.stargazers_count || 0,
      forks: repoData.forks_count || 0,
      openIssues: repoData.open_issues_count || 0,
      defaultBranch: repoData.default_branch || 'main',
      primaryLanguage: repoData.language || 'TypeScript',
      license: repoData.license?.spdx_id || repoData.license?.name || 'MIT',
      topics: repoData.topics || [],
      fileTree: fileTree.slice(0, 40),
      packageManifest: packageManifest ? {
        name: packageManifest.name,
        description: packageManifest.description,
        version: packageManifest.version,
        scripts: packageManifest.scripts,
        dependencies: packageManifest.dependencies,
        devDependencies: packageManifest.devDependencies,
      } : undefined,
      detectedStack: uniqueStack,
      existingReadme: existingReadme || undefined,
    };

    res.json({ analysis });
  } catch (err: any) {
    console.error('Error analyzing GitHub repo:', err);
    res.status(500).json({ error: 'Failed to analyze repository' });
  }
});

// 4. Generate README using Gemini API
app.post('/api/generate/readme', generateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const validationError = validateGenerateBody(req.body);
    if (validationError) { res.status(400).json({ error: validationError }); return; }
    const { analysis, tone = 'modern-engineering', customInstructions = '' } = req.body;
    const userId = req.userId as string;
    if (!geminiConfigured()) {
      res.status(503).json({ error: 'AI generation is not configured on this server', code: 'GEMINI_NOT_CONFIGURED' });
      return;
    }
    const sub = await getOrCreateSubscription(userId);
    // Check allowance
    if (sub.buildsUsed >= sub.buildsAllowance) {
      res.status(403).json({
        error: 'Build limit reached for your current tier',
        code: 'LIMIT_REACHED',
        buildsUsed: sub.buildsUsed,
        buildsAllowance: sub.buildsAllowance,
        planId: sub.planId,
        upgradeRequired: true,
      });
      return;
    }

    const gemini = getGemini();

    const prompt = `You are an elite developer documentation architect and technical writer for Readme App.
Generate a turnkey, production-ready, beautiful README.md for the following GitHub repository:

REPOSITORY METRICS & CONTEXT:
- Full Name: ${analysis.fullName}
- Repository URL: ${analysis.url}
- Description: ${analysis.description}
- Primary Language: ${analysis.primaryLanguage}
- Stargazers: ${analysis.stars} | Forks: ${analysis.forks} | Open Issues: ${analysis.openIssues}
- License: ${analysis.license}
- Topics: ${analysis.topics.join(', ')}
- Detected Stack: ${analysis.detectedStack.join(', ')}
- Root Files: ${analysis.fileTree.join(', ')}
${analysis.packageManifest ? `- package.json info: ${JSON.stringify(analysis.packageManifest, null, 2)}` : ''}
${analysis.existingReadme ? `- Existing README extract: ${analysis.existingReadme.substring(0, 1500)}` : ''}
${customInstructions ? `- Custom User Instructions: ${customInstructions}` : ''}
- Tone / Style: ${tone}

DOCUMENTATION ARCHITECTURE REQUIREMENTS:
1. HEADER & SHIELDS:
   - Centered or clean top header with title and crisp tagline.
   - Dynamic Shields.io badges for Stars (https://img.shields.io/github/stars/${analysis.owner}/${analysis.repo}?style=for-the-badge&logo=github), Forks, License, Open Issues, Version/Build, and Detected Tech Stack icons.
2. OVERVIEW & VALUE PROPOSITION:
   - Compelling paragraph describing the project's purpose, why it exists, and who it helps.
3. KEY FEATURES:
   - Clear, benefit-driven list with clean iconography/emojis.
4. ARCHITECTURE & WORKFLOW:
   - High-level directory/module overview or Mermaid flowchart showing how components interact.
5. GETTING STARTED & PREREQUISITES:
   - System requirements (Node, Python, Go, Docker, etc.).
6. INSTALLATION & SETUP:
   - Step-by-step CLI commands with codeblocks. Auto-detect appropriate package managers (npm/pnpm/yarn/bun/pip/cargo).
7. QUICK START & USAGE EXAMPLES:
   - Practical, runnable code snippets showing the primary use cases and API usage.
8. API / CLI REFERENCE:
   - Table or structured documentation of core methods, endpoints, parameters, or CLI flags based on the detected code exports.
9. CONFIGURATION & ENVIRONMENT VARIABLES:
   - Clean Markdown table documenting environment variables (.env), defaults, and descriptions.
10. CONTRIBUTING & DEVELOPMENT:
    - Contribution workflow (fork, branch, commit, PR), testing commands.
11. ROADMAP & LICENSE:
    - Upcoming milestones, attribution, and license note (${analysis.license}).

FORMAT:
Return ONLY the raw, complete Markdown document ready to paste into GitHub. Do not wrap in extra conversational markdown blocks like \`\`\`markdown or apologies. Start directly with the markdown content.`;

    const aiResponse = await gemini.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
    });
    lastGeminiSuccessAt = new Date().toISOString();

    let markdown = aiResponse.text || '';
    // Strip leading/trailing codeblock wrapper if Gemini wrapped the entire output
    if (markdown.startsWith('```markdown')) {
      markdown = markdown.replace(/^```markdown\n/, '').replace(/\n```$/, '');
    } else if (markdown.startsWith('```')) {
      markdown = markdown.replace(/^```\n/, '').replace(/\n```$/, '');
    }

    // Extract sections for modular editing
    const rawSections = markdown.split(/\n(?=## )/g);
    const sections = rawSections.map((sec, idx) => {
      const match = sec.match(/^##\s+(.+)$/m);
      const title = match ? match[1].trim() : idx === 0 ? 'Header & Overview' : `Section ${idx + 1}`;
      return {
        id: `sec-${idx}`,
        title,
        content: sec.trim(),
      };
    });

    // Compute stats
    const words = markdown.split(/\s+/).filter(Boolean).length;
    const headings = (markdown.match(/^#{1,6}\s+/gm) || []).length;
    const codeBlocks = (markdown.match(/```/g) || []).length / 2;

    const result: ReadmeGenerationResult = {
      markdown,
      sections,
      badges: [
        `https://img.shields.io/github/stars/${analysis.owner}/${analysis.repo}?style=for-the-badge&logo=github&color=4c1d95`,
        `https://img.shields.io/github/forks/${analysis.owner}/${analysis.repo}?style=for-the-badge&logo=github&color=312e81`,
        `https://img.shields.io/github/license/${analysis.owner}/${analysis.repo}?style=for-the-badge&color=059669`,
        `https://img.shields.io/github/issues/${analysis.owner}/${analysis.repo}?style=for-the-badge&color=d97706`,
      ],
      stats: {
        words,
        headings,
        codeBlocks: Math.floor(codeBlocks),
      },
      generatedAt: new Date().toISOString(),
    };

    // Increment usage (persisted)
    await store.updateSubscription(userId, (x) => { x.buildsUsed += 1; });
    await store.addGeneration(userId, result);

    res.json({
      result,
      subscription: sub,
      tier: PLAN_TIERS[sub.planId],
    });
  } catch (err: any) {
    lastGeminiErrorAt = new Date().toISOString();
    console.error('Error generating README:', err);
    res.status(500).json({ error: 'Failed to generate README' });
  }
});

// 5. Section Rewrite Endpoint (Spec: "Paid tiers add re-generation on push and section rewrites")
app.post('/api/generate/rewrite-section', generateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const validationError = validateRewriteBody(req.body);
    if (validationError) { res.status(400).json({ error: validationError }); return; }
    const { sectionTitle, sectionContent, repoContext, instructions } = req.body;
    const userId = req.userId as string;
    if (!geminiConfigured()) {
      res.status(503).json({ error: 'AI generation is not configured on this server', code: 'GEMINI_NOT_CONFIGURED' });
      return;
    }
    const sub = await getOrCreateSubscription(userId);
    if (sub.rewritesUsed >= sub.rewritesAllowance) {
      res.status(403).json({
        error: `Rewrite limit reached for ${PLAN_TIERS[sub.planId].name} tier (${sub.rewritesUsed}/${sub.rewritesAllowance})`,
        code: 'REWRITE_LIMIT_REACHED',
        rewritesUsed: sub.rewritesUsed,
        rewritesAllowance: sub.rewritesAllowance,
        planId: sub.planId,
      });
      return;
    }

    const gemini = getGemini();
    const prompt = `You are an expert technical documentation editor for Readme App.
Rewrite and optimize the following section of a GitHub README:

SECTION TO REWRITE:
Title: ${sectionTitle}
Original Content:
${sectionContent}

REPOSITORY CONTEXT:
${repoContext ? JSON.stringify(repoContext) : 'Standard modern developer repository'}

USER REVISION INSTRUCTIONS:
${instructions || 'Make it more detailed, polished, highly readable with code snippets and visual formatting.'}

FORMAT:
Return ONLY the revised Markdown for this section, starting with "## ${sectionTitle}". Do not include conversational remarks.`;

    const aiResponse = await gemini.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
    });
    lastGeminiSuccessAt = new Date().toISOString();

    let newContent = aiResponse.text || sectionContent;
    if (newContent.startsWith('```markdown')) {
      newContent = newContent.replace(/^```markdown\n/, '').replace(/\n```$/, '');
    }

    await store.updateSubscription(userId, (x) => { x.rewritesUsed += 1; });

    res.json({
      rewrittenContent: newContent,
      subscription: sub,
    });
  } catch (err: any) {
    lastGeminiErrorAt = new Date().toISOString();
    console.error('Error rewriting section:', err);
    res.status(500).json({ error: 'Failed to rewrite section' });
  }
});

// ---- Payments (RR-01/RR-04) ----
// Shared capture+verify+activate. The expected tier/account come from the
// server-side pending order recorded at create-order (or, failing that, the
// claimed tier is checked against PayPal's custom_id binding). Activation
// requires verifyPaymentBinding to pass against PayPal's own record.
async function captureAndActivate(
  orderId: string,
  claimedTierId: string | undefined,
  userId: string,
): Promise<{ status: number; body: any }> {
  if (!isValidOrderId(orderId)) return { status: 400, body: { error: 'Invalid orderId' } };
  const pending = await store.getPendingOrder(orderId);
  if (pending && pending.userId !== userId) {
    return { status: 403, body: { error: 'This order belongs to a different account' } };
  }
  const expectedTierId = pending?.tierId || claimedTierId;
  const tier = expectedTierId ? PLAN_TIERS[expectedTierId as PlanTierId] : undefined;
  if (!tier || tier.id === 'trial') return { status: 400, body: { error: 'Invalid subscription tier' } };
  if (claimedTierId && claimedTierId !== tier.id) {
    return { status: 400, body: { error: 'Claimed tier does not match this order' } };
  }
  // Replay of an already-processed payment: no re-capture, no usage reset.
  const prior = await store.getProcessedPayment(`order:${orderId}`);
  if (prior) {
    if (prior.userId !== userId) return { status: 403, body: { error: 'This order belongs to a different account' } };
    const subscription = await getOrCreateSubscription(userId);
    return { status: 200, body: { verified: true, alreadyProcessed: true, subscription, tier: PLAN_TIERS[subscription.planId], captureId: prior.captureId } };
  }

  const payPal = getPayPalConfig();
  let payload: any = null;

  if (orderId.startsWith('PAYPAL_TEST_')) {
    // Simulation: only server-issued test orders, only in explicit test mode.
    if (!payPal.testMode || !pending?.testMode) {
      return { status: 402, body: { error: 'Payment could not be verified' } };
    }
    payload = {
      status: 'COMPLETED',
      purchase_units: [{
        custom_id: `${pending.tierId}|${pending.userId}`,
        amount: { currency_code: pending.currency, value: pending.amount },
        payments: { captures: [{ id: `TESTCAP_${orderId}`, status: 'COMPLETED', amount: { currency_code: pending.currency, value: pending.amount } }] },
      }],
    };
  } else if (payPal.configured) {
    const accessToken = await getPayPalAccessToken(payPal.clientId, payPal.clientSecret, payPal.baseUrl);
    const captureRes = await fetch(`${payPal.baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    });
    if (captureRes.ok) {
      payload = await captureRes.json();
    } else {
      // Already captured (e.g. webhook won the race): read the order back
      // and verify its record instead of failing or double-activating.
      const orderRes = await fetch(`${payPal.baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}`, {
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });
      if (!orderRes.ok) return { status: 402, body: { error: 'Payment could not be verified' } };
      payload = await orderRes.json();
    }
  } else {
    return { status: 503, body: { error: 'PayPal checkout is not configured on this server.' } };
  }

  const binding = verifyPaymentBinding(payload, tier, userId);
  if (!binding.ok) {
    console.warn(`[PayPal] Rejected activation for order ${orderId}: ${binding.reason}`);
    return { status: 402, body: { error: 'Payment verification failed: amount, currency or account binding does not match this tier' } };
  }
  const { subscription, alreadyProcessed } = await activateOnce(userId, tier, {
    customerEmail: binding.payerEmail,
    paypalOrderId: orderId,
    paypalCaptureId: binding.captureId,
    amount: binding.amount as string,
    currency: binding.currency as string,
  });
  return { status: 200, body: { verified: true, alreadyProcessed, subscription, tier, captureId: binding.captureId } };
}

// 7. Verify & Activate Checkout Session (return-from-PayPal flow)
app.get('/api/checkout/verify-session', paymentLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { session_id, order_id, plan } = req.query as Record<string, string>;
    const effectiveId = session_id || order_id;
    if (!effectiveId) { res.status(400).json({ error: 'Missing session_id or order_id parameter' }); return; }
    const result = await captureAndActivate(effectiveId, plan, req.userId as string);
    res.status(result.status).json(result.body);
  } catch (err: any) {
    console.error('Error verifying checkout session:', err);
    res.status(500).json({ error: 'Verification failed' });
  }
});

// 7b. PayPal Create Order
app.post('/api/paypal/create-order', paymentLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { tierId } = req.body || {};
    const userId = req.userId as string;
    const tier = PLAN_TIERS[tierId as PlanTierId];
    if (!tier || tier.id === 'trial') {
      res.status(400).json({ error: 'Invalid subscription tier selected for PayPal checkout' });
      return;
    }
    const payPal = getPayPalConfig();
    const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;

    if (payPal.configured) {
      const accessToken = await getPayPalAccessToken(payPal.clientId, payPal.clientSecret, payPal.baseUrl);
      const orderPayload = {
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: tier.id,
          description: `Readme App ${tier.name} Subscription (${tier.interval === 'year' ? 'Billed Annually' : 'Monthly'})`,
          custom_id: `${tier.id}|${userId}`,
          amount: { currency_code: 'USD', value: tier.priceNumeric.toFixed(2) },
        }],
        application_context: {
          brand_name: 'Readme App AI Documentation',
          landing_page: 'NO_PREFERENCE',
          user_action: 'PAY_NOW',
          return_url: `${appUrl}/?checkout=paypal_success&plan=${tier.id}`,
          cancel_url: `${appUrl}/?checkout=cancelled`,
        },
      };
      const orderRes = await fetch(`${payPal.baseUrl}/v2/checkout/orders`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(orderPayload),
      });
      if (!orderRes.ok) throw new Error(`PayPal Order Creation failed (${orderRes.status})`);
      const orderData = await orderRes.json() as any;
      // Server-side binding: capture must match THIS tier/account/amount.
      await store.setPendingOrder({
        orderId: orderData.id, userId, tierId: tier.id,
        amount: tier.priceNumeric.toFixed(2), currency: 'USD',
        testMode: false, createdAt: new Date().toISOString(),
      });
      res.json({
        mode: `paypal_${payPal.mode}`,
        orderId: orderData.id,
        approvalUrl: orderData.links?.find((l: any) => l.rel === 'approve')?.href,
        tier,
      });
      return;
    }

    if (payPal.testMode) {
      const testOrderId = `PAYPAL_TEST_${Date.now()}_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      await store.setPendingOrder({
        orderId: testOrderId, userId, tierId: tier.id,
        amount: tier.priceNumeric.toFixed(2), currency: 'USD',
        testMode: true, createdAt: new Date().toISOString(),
      });
      res.json({
        mode: 'paypal_simulation',
        orderId: testOrderId,
        approvalUrl: `${appUrl}/?checkout=paypal_success&order_id=${testOrderId}&plan=${tier.id}&simulated=true&provider=paypal`,
        tier,
        notice: 'PayPal test mode is enabled (PAYPAL_TEST_MODE=true). No real payment is taken.',
      });
      return;
    }

    res.status(503).json({ error: 'PayPal checkout is not configured on this server.' });
  } catch (err: any) {
    console.error('Error creating PayPal order:', err);
    res.status(500).json({ error: 'Failed to initialize PayPal order' });
  }
});

// 7c. PayPal Capture Order
app.post('/api/paypal/capture-order', paymentLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { orderId, tierId } = req.body || {};
    if (!orderId) { res.status(400).json({ error: 'orderId is required' }); return; }
    const result = await captureAndActivate(String(orderId), tierId ? String(tierId) : undefined, req.userId as string);
    res.status(result.status).json(result.body);
  } catch (err: any) {
    console.error('Error capturing PayPal payment:', err);
    res.status(500).json({ error: 'Failed to capture PayPal payment' });
  }
});

// 7d. PayPal Webhook Listener. Body trusted ONLY after PayPal signature
// verification. Path A (custom_id) verifies amount/currency/account binding
// and is idempotent with the capture path. Path B (QR, no binding) is stored
// unclaimed — never auto-activated (see claim-qr).
app.post('/api/paypal/webhook', async (req: Request, res: Response) => {
  const payPal = getPayPalConfig();
  if (!payPal.configured) { res.json({ received: true }); return; }
  let verified = false;
  try { verified = await verifyPayPalWebhook(req); } catch (err) {
    console.error('[PayPal Webhook] Verification error:', err);
  }
  if (!verified) {
    console.warn('[PayPal Webhook] Rejected unverified event');
    res.status(401).json({ error: 'Webhook signature verification failed' });
    return;
  }
  const event = req.body;
  if (event?.event_type === 'CHECKOUT.ORDER.COMPLETED' || event?.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
    const resource = event.resource || {};
    const customId = resource?.custom_id || resource?.purchase_units?.[0]?.custom_id;
    if (typeof customId === 'string' && customId.includes('|')) {
      const [planId, userId] = customId.split('|');
      const tier = PLAN_TIERS[planId as PlanTierId];
      if (tier && userId && (await store.getAccount(userId))) {
        const binding = verifyPaymentBinding(resource, tier, userId);
        if (binding.ok) {
          await activateOnce(userId, tier, {
            customerEmail: binding.payerEmail,
            paypalOrderId: event.event_type === 'CHECKOUT.ORDER.COMPLETED' ? resource.id : undefined,
            paypalCaptureId: binding.captureId,
            amount: binding.amount as string, currency: binding.currency as string,
          });
        } else {
          console.warn(`[PayPal Webhook] Rejected Path A activation: ${binding.reason}`);
        }
      }
      res.json({ received: true });
      return;
    }
    // Path B: QR payment-link — amount-matched, stored unclaimed.
    const amount = resource?.amount || resource?.purchase_units?.[0]?.amount;
    const value = typeof amount?.value === 'string' ? amount.value : undefined;
    const currency = typeof amount?.currency_code === 'string' ? amount.currency_code : undefined;
    const captureId = String(resource.id || '');
    if (value && currency === 'USD' && captureId && String(resource.status || 'COMPLETED') === 'COMPLETED') {
      const planId = TIER_BY_PAYPAL_AMOUNT[value];
      if (planId && !(await store.getProcessedPayment(`capture:${captureId}`)) && !(await store.getUnclaimedPayment(captureId))) {
        await store.addUnclaimedPayment({
          captureId, tierId: planId, amount: value, currency,
          payerEmail: resource.payer?.email_address || undefined,
          receivedAt: new Date().toISOString(),
        });
        console.log('[PayPal Webhook] QR payment stored unclaimed pending payer-email claim');
      }
    }
  }
  res.json({ received: true });
});

// 7e. Claim a QR payment: authenticated account email must match payer email.
app.post('/api/paypal/claim-qr', paymentLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  // Phase 3: proven email ownership first — matching an unverified typed
  // email is not proof the payer and the account holder are the same person.
  if (!req.emailVerified) {
    res.status(403).json({ error: 'Verify your email address before claiming a QR payment', code: 'EMAIL_NOT_VERIFIED' });
    return;
  }
  const captureId = typeof req.body?.captureId === 'string' ? req.body.captureId : '';
  const unclaimed = captureId ? await store.getUnclaimedPayment(captureId) : undefined;
  if (!unclaimed) { res.status(404).json({ error: 'No unclaimed QR payment found for that capture ID' }); return; }
  const tier = PLAN_TIERS[unclaimed.tierId];
  const sub = makePaidSubscription(tier, { customerEmail: unclaimed.payerEmail, paypalCaptureId: unclaimed.captureId });
  const result = await store.claimQr(captureId, req.userId as string, req.userEmail as string, sub, {
    key: `capture:${unclaimed.captureId}`, userId: req.userId as string, tierId: tier.id,
    captureId: unclaimed.captureId, amount: unclaimed.amount, currency: unclaimed.currency,
    processedAt: new Date().toISOString(),
  });
  if (result.status === 'not_found') { res.status(404).json({ error: 'No unclaimed QR payment found for that capture ID' }); return; }
  if (result.status === 'email_mismatch') {
    res.status(403).json({ error: 'Payer email does not match your verified account email; contact support to claim this payment' });
    return;
  }
  const subscription = result.status === 'claimed' ? sub : await getOrCreateSubscription(req.userId as string);
  res.json({ verified: true, alreadyProcessed: result.status === 'already_processed', subscription, tier });
});

// 9. Chrome Extension & GitHub App bundle payload
app.get('/api/extension/manifest', (req: Request, res: Response) => {
  const host = req.get('host');
  const protocol = req.protocol;
  const appUrl = process.env.APP_URL || `${protocol}://${host}`;

  res.json({
    manifest: {
      manifest_version: 3,
      name: 'Readme App — GitHub AI README Builder',
      version: '1.0.0',
      description: 'One-click AI README & API doc generator for any GitHub repository.',
      permissions: ['activeTab', 'scripting', 'storage'],
      host_permissions: ['https://github.com/*'],
      action: {
        default_popup: 'popup.html',
        default_icon: 'icon.png',
      },
      content_scripts: [
        {
          matches: ['https://github.com/*/*'],
          js: ['content.js'],
        },
      ],
    },
    appUrl,
  });
});

// ================= VITE DEV / PRODUCTION INTEGRATION =================
async function startServer() {
  await store.init();
  if (!storeProductionReady()) {
    console.error('[store] Production requires DATABASE_URL (PostgreSQL) or explicit ALLOW_JSON_STORE=true on persistent disk.');
  }
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Readme App server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.NODE_ENV !== 'test') {
  startServer();
}

export { app, store, mailOutbox, PLAN_TIERS, getOrCreateSubscription, activateOnce };
