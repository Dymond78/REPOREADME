// PostgreSQL production store (Phase 3). Selected when DATABASE_URL is set.
// Payment idempotency is enforced by the database itself: processed_payments
// primary key + unique order/capture indexes, inserted in the same
// transaction as the subscription grant — concurrent capture/webhook/verify
// replays cannot double-activate or reset usage, across any number of
// server instances. QR claim is likewise one transaction.
import { Pool } from 'pg';
import type { UserSubscription, ReadmeGenerationResult } from '../src/types';
import type {
  Account, AppStore, EmailVerificationToken, PendingOrder,
  ProcessedPayment, UnclaimedPayment,
} from './store';

export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}
export interface PoolLike extends Queryable {
  connect(): Promise<Queryable & { release(): void }>;
}

const MIGRATIONS = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES accounts(id),
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS processed_payments (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  order_id TEXT,
  capture_id TEXT,
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS processed_payments_order_uidx
  ON processed_payments(order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS processed_payments_capture_uidx
  ON processed_payments(capture_id) WHERE capture_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS pending_orders (
  order_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  test_mode BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS unclaimed_payments (
  capture_id TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  payer_email TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS saved_generations (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

function rowToAccount(r: any): Account {
  return {
    id: r.id, email: r.email, passwordHash: r.password_hash,
    createdAt: new Date(r.created_at).toISOString(),
    emailVerifiedAt: r.email_verified_at ? new Date(r.email_verified_at).toISOString() : null,
  };
}
function rowToPayment(r: any): ProcessedPayment {
  return {
    key: r.key, userId: r.user_id, tierId: r.tier_id,
    orderId: r.order_id ?? undefined, captureId: r.capture_id ?? undefined,
    amount: r.amount, currency: r.currency,
    processedAt: new Date(r.processed_at).toISOString(),
  };
}

export class PgStore implements AppStore {
  readonly kind = 'postgres' as const;
  private pool: PoolLike;

  constructor(connectionString?: string, pool?: PoolLike) {
    this.pool = pool ?? (new Pool({
      connectionString: connectionString || process.env.DATABASE_URL,
      // Managed Postgres (Render/Neon/etc.) requires TLS; local dev may not.
      ssl: process.env.PGSSLMODE === 'disable' ? undefined : { rejectUnauthorized: false },
      max: 10,
    }) as unknown as PoolLike);
  }

  async init(): Promise<void> { await this.pool.query(MIGRATIONS); }
  async healthCheck(): Promise<boolean> {
    try { await this.pool.query('SELECT 1'); return true; } catch { return false; }
  }

  async getAccountByEmail(email: string): Promise<Account | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM accounts WHERE email = $1', [email.toLowerCase()]);
    return rows[0] ? rowToAccount(rows[0]) : undefined;
  }
  async getAccount(id: string): Promise<Account | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM accounts WHERE id = $1', [id]);
    return rows[0] ? rowToAccount(rows[0]) : undefined;
  }
  async createAccount(account: Account): Promise<void> {
    await this.pool.query(
      'INSERT INTO accounts (id, email, password_hash, email_verified_at, created_at) VALUES ($1,$2,$3,$4,$5)',
      [account.id, account.email.toLowerCase(), account.passwordHash, account.emailVerifiedAt ?? null, account.createdAt],
    );
  }
  async getSubscription(userId: string): Promise<UserSubscription | undefined> {
    const { rows } = await this.pool.query('SELECT data FROM subscriptions WHERE user_id = $1', [userId]);
    return rows[0]?.data as UserSubscription | undefined;
  }
  async setSubscription(userId: string, sub: UserSubscription): Promise<void> {
    await this.pool.query(
      `INSERT INTO subscriptions (user_id, data) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [userId, JSON.stringify(sub)],
    );
  }
  async updateSubscription(userId: string, mutate: (sub: UserSubscription) => void): Promise<UserSubscription | undefined> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT data FROM subscriptions WHERE user_id = $1 FOR UPDATE', [userId]);
      if (!rows[0]) { await client.query('ROLLBACK'); return undefined; }
      const sub = rows[0].data as UserSubscription;
      mutate(sub);
      await client.query('UPDATE subscriptions SET data = $2, updated_at = now() WHERE user_id = $1',
        [userId, JSON.stringify(sub)]);
      await client.query('COMMIT');
      return sub;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { client.release(); }
  }
  async addGeneration(userId: string, result: ReadmeGenerationResult): Promise<void> {
    await this.pool.query('INSERT INTO saved_generations (user_id, data) VALUES ($1,$2)',
      [userId, JSON.stringify(result)]);
    await this.pool.query(
      `DELETE FROM saved_generations WHERE user_id = $1 AND id NOT IN
       (SELECT id FROM saved_generations WHERE user_id = $1 ORDER BY id DESC LIMIT 20)`, [userId]);
  }
  async getProcessedPayment(key: string): Promise<ProcessedPayment | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM processed_payments WHERE key = $1', [key]);
    return rows[0] ? rowToPayment(rows[0]) : undefined;
  }
  async setPendingOrder(o: PendingOrder): Promise<void> {
    await this.pool.query("DELETE FROM pending_orders WHERE created_at < now() - interval '7 days'");
    await this.pool.query(
      `INSERT INTO pending_orders (order_id, user_id, tier_id, amount, currency, test_mode, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (order_id) DO NOTHING`,
      [o.orderId, o.userId, o.tierId, o.amount, o.currency, o.testMode, o.createdAt],
    );
  }
  async getPendingOrder(orderId: string): Promise<PendingOrder | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM pending_orders WHERE order_id = $1', [orderId]);
    if (!rows[0]) return undefined;
    const r = rows[0];
    return {
      orderId: r.order_id, userId: r.user_id, tierId: r.tier_id, amount: r.amount,
      currency: r.currency, testMode: r.test_mode,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }
  async addUnclaimedPayment(p: UnclaimedPayment): Promise<void> {
    await this.pool.query(
      `INSERT INTO unclaimed_payments (capture_id, tier_id, amount, currency, payer_email, received_at)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (capture_id) DO NOTHING`,
      [p.captureId, p.tierId, p.amount, p.currency, p.payerEmail ?? null, p.receivedAt],
    );
  }
  async getUnclaimedPayment(captureId: string): Promise<UnclaimedPayment | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM unclaimed_payments WHERE capture_id = $1', [captureId]);
    if (!rows[0]) return undefined;
    const r = rows[0];
    return {
      captureId: r.capture_id, tierId: r.tier_id, amount: r.amount, currency: r.currency,
      payerEmail: r.payer_email ?? undefined,
      receivedAt: new Date(r.received_at).toISOString(),
    };
  }
  async createEmailToken(t: EmailVerificationToken): Promise<void> {
    await this.pool.query(
      'DELETE FROM email_verification_tokens WHERE account_id = $1 AND used_at IS NULL', [t.accountId]);
    await this.pool.query(
      'INSERT INTO email_verification_tokens (token_hash, account_id, expires_at) VALUES ($1,$2,$3)',
      [t.tokenHash, t.accountId, t.expiresAt],
    );
  }
  async consumeEmailToken(tokenHash: string): Promise<string | null> {
    // Single atomic UPDATE: single-use + expiry enforced by the database.
    const { rows } = await this.pool.query(
      `UPDATE email_verification_tokens SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING account_id`, [tokenHash]);
    if (!rows[0]) return null;
    await this.pool.query(
      'UPDATE accounts SET email_verified_at = now() WHERE id = $1 AND email_verified_at IS NULL',
      [rows[0].account_id]);
    return rows[0].account_id as string;
  }

  async activatePayment(userId: string, sub: UserSubscription, payments: ProcessedPayment[]):
    Promise<{ alreadyProcessed: boolean; priorUserId?: string }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const p of payments) {
        const { rows } = await client.query(
          `INSERT INTO processed_payments (key, user_id, tier_id, order_id, capture_id, amount, currency, processed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING key`,
          [p.key, p.userId, p.tierId, p.orderId ?? null, p.captureId ?? null, p.amount, p.currency, p.processedAt],
        );
        if (rows.length === 0) {
          await client.query('ROLLBACK');
          const prior = await this.getProcessedPayment(p.key);
          return { alreadyProcessed: true, priorUserId: prior?.userId };
        }
      }
      await client.query(
        `INSERT INTO subscriptions (user_id, data) VALUES ($1,$2)
         ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [userId, JSON.stringify(sub)],
      );
      await client.query('COMMIT');
      return { alreadyProcessed: false };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { client.release(); }
  }

  async claimQr(captureId: string, userId: string, email: string, sub: UserSubscription, payment: ProcessedPayment):
    Promise<{ status: 'claimed' | 'not_found' | 'email_mismatch' | 'already_processed' }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        'SELECT * FROM unclaimed_payments WHERE capture_id = $1 FOR UPDATE', [captureId]);
      if (!rows[0]) { await client.query('ROLLBACK'); return { status: 'not_found' }; }
      const payer = (rows[0].payer_email as string | null) || '';
      if (!payer || payer.toLowerCase() !== email.toLowerCase()) {
        await client.query('ROLLBACK');
        return { status: 'email_mismatch' };
      }
      const ins = await client.query(
        `INSERT INTO processed_payments (key, user_id, tier_id, order_id, capture_id, amount, currency, processed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING key`,
        [payment.key, payment.userId, payment.tierId, payment.orderId ?? null,
         payment.captureId ?? null, payment.amount, payment.currency, payment.processedAt],
      );
      if (ins.rows.length === 0) { await client.query('ROLLBACK'); return { status: 'already_processed' }; }
      await client.query('DELETE FROM unclaimed_payments WHERE capture_id = $1', [captureId]);
      await client.query(
        `INSERT INTO subscriptions (user_id, data) VALUES ($1,$2)
         ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [userId, JSON.stringify(sub)],
      );
      await client.query('COMMIT');
      return { status: 'claimed' };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { client.release(); }
  }
}

