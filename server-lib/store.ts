// Durable JSON-file store (RR-03). Replaces in-memory-only state so paid
// tiers, accounts and processed-payment records survive a restart/redeploy
// of the process, as long as DATA_FILE lives on persistent disk.
//
// Production note: on an ephemeral filesystem (e.g. Render free tier without
// a persistent disk) this file is still lost on redeploy. The Store class is
// the seam for a DATABASE_URL-backed implementation; that choice (managed
// Postgres vs persistent disk) is an owner decision, not made here.
//
// Writes are atomic (tmp file + rename) and synchronous: the dataset is
// small and correctness (no lost activation) beats throughput here.
import fs from 'fs';
import path from 'path';
import type { UserSubscription, ReadmeGenerationResult, PlanTierId } from '../src/types';

export interface Account {
  id: string;
  email: string; // lower-cased
  passwordHash: string; // scrypt$<saltB64>$<hashB64> — never returned to clients
  createdAt: string;
  emailVerifiedAt?: string | null; // Phase 3: QR claims require verified ownership
}

export interface EmailVerificationToken {
  tokenHash: string; // SHA-256 of the emailed token; raw token never stored
  accountId: string;
  expiresAt: string;
  usedAt?: string | null;
}

export interface ProcessedPayment {
  key: string; // order:<id> and/or capture:<id>
  userId: string;
  tierId: PlanTierId;
  orderId?: string;
  captureId?: string;
  amount: string;
  currency: string;
  processedAt: string;
}

export interface PendingOrder {
  orderId: string;
  userId: string;
  tierId: PlanTierId;
  amount: string;
  currency: string;
  testMode: boolean;
  createdAt: string;
}

export interface UnclaimedPayment {
  captureId: string;
  tierId: PlanTierId;
  amount: string;
  currency: string;
  payerEmail?: string;
  receivedAt: string;
}

interface StoreData {
  version: 1;
  accounts: Record<string, Account>; // by id
  accountIdByEmail: Record<string, string>;
  subscriptions: Record<string, UserSubscription>; // by account id
  savedGenerations: Record<string, ReadmeGenerationResult[]>;
  processedPayments: Record<string, ProcessedPayment>;
  pendingOrders: Record<string, PendingOrder>;
  unclaimedPayments: Record<string, UnclaimedPayment>;
  emailTokens: Record<string, EmailVerificationToken>; // by tokenHash
}

const MAX_SAVED_PER_USER = 20;
const MAX_PROCESSED_PAYMENTS = 10000;
const MAX_UNCLAIMED = 1000;
const PENDING_ORDER_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function emptyData(): StoreData {
  return {
    version: 1,
    accounts: {},
    accountIdByEmail: {},
    subscriptions: {},
    savedGenerations: {},
    processedPayments: {},
    pendingOrders: {},
    unclaimedPayments: {},
    emailTokens: {},
  };
}

export class Store {
  readonly filePath: string;
  private data: StoreData;

  constructor(filePath?: string) {
    this.filePath = filePath || process.env.DATA_FILE || path.join(process.cwd(), 'data', 'store.json');
    this.data = this.load();
  }

  private load(): StoreData {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1) return { ...emptyData(), ...parsed };
      console.error('[store] Unrecognised store format; starting empty (original file preserved on disk until next write)');
    } catch (err: any) {
      if (err?.code !== 'ENOENT') console.error('[store] Failed to load store:', err?.message);
    }
    return emptyData();
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  // ---- accounts ----
  getAccountByEmail(email: string): Account | undefined {
    const id = this.data.accountIdByEmail[email.toLowerCase()];
    return id ? this.data.accounts[id] : undefined;
  }
  getAccount(id: string): Account | undefined {
    return this.data.accounts[id];
  }
  createAccount(account: Account): void {
    this.data.accounts[account.id] = account;
    this.data.accountIdByEmail[account.email.toLowerCase()] = account.id;
    this.save();
  }

  // ---- subscriptions ----
  getSubscription(userId: string): UserSubscription | undefined {
    return this.data.subscriptions[userId];
  }
  setSubscription(userId: string, sub: UserSubscription): void {
    this.data.subscriptions[userId] = sub;
    this.save();
  }
  /** Mutate a subscription in place and persist. */
  updateSubscription(userId: string, mutate: (sub: UserSubscription) => void): UserSubscription | undefined {
    const sub = this.data.subscriptions[userId];
    if (!sub) return undefined;
    mutate(sub);
    this.save();
    return sub;
  }

  // ---- saved generations (bounded) ----
  addGeneration(userId: string, result: ReadmeGenerationResult): void {
    const list = this.data.savedGenerations[userId] || [];
    list.unshift(result);
    this.data.savedGenerations[userId] = list.slice(0, MAX_SAVED_PER_USER);
    this.save();
  }

  // ---- payment idempotency (RR-04) ----
  getProcessedPayment(key: string): ProcessedPayment | undefined {
    return this.data.processedPayments[key];
  }
  recordProcessedPayment(p: ProcessedPayment): void {
    this.data.processedPayments[p.key] = p;
    const keys = Object.keys(this.data.processedPayments);
    if (keys.length > MAX_PROCESSED_PAYMENTS) {
      const sorted = keys.sort((a, b) => this.data.processedPayments[a].processedAt.localeCompare(this.data.processedPayments[b].processedAt));
      for (const k of sorted.slice(0, keys.length - MAX_PROCESSED_PAYMENTS)) delete this.data.processedPayments[k];
    }
    this.save();
  }

  // ---- pending orders (server-side binding created at create-order) ----
  setPendingOrder(o: PendingOrder): void {
    const cutoff = Date.now() - PENDING_ORDER_TTL_MS;
    for (const [id, p] of Object.entries(this.data.pendingOrders)) {
      if (new Date(p.createdAt).getTime() < cutoff) delete this.data.pendingOrders[id];
    }
    this.data.pendingOrders[o.orderId] = o;
    this.save();
  }
  getPendingOrder(orderId: string): PendingOrder | undefined {
    return this.data.pendingOrders[orderId];
  }

  // ---- unclaimed QR payments (no custom_id: never auto-activate) ----
  addUnclaimedPayment(p: UnclaimedPayment): void {
    this.data.unclaimedPayments[p.captureId] = p;
    const keys = Object.keys(this.data.unclaimedPayments);
    if (keys.length > MAX_UNCLAIMED) {
      const sorted = keys.sort((a, b) => this.data.unclaimedPayments[a].receivedAt.localeCompare(this.data.unclaimedPayments[b].receivedAt));
      for (const k of sorted.slice(0, keys.length - MAX_UNCLAIMED)) delete this.data.unclaimedPayments[k];
    }
    this.save();
  }
  getUnclaimedPayment(captureId: string): UnclaimedPayment | undefined {
    return this.data.unclaimedPayments[captureId];
  }
  removeUnclaimedPayment(captureId: string): void {
    delete this.data.unclaimedPayments[captureId];
    this.save();
  }

  // ---- email verification (Phase 3) ----
  markEmailVerified(accountId: string): void {
    const a = this.data.accounts[accountId];
    if (a && !a.emailVerifiedAt) { a.emailVerifiedAt = new Date().toISOString(); this.save(); }
  }
  createEmailToken(t: EmailVerificationToken): void {
    // One live token per account: issuing a new one invalidates the old.
    for (const [h, x] of Object.entries(this.data.emailTokens)) {
      if (x.accountId === t.accountId && !x.usedAt) delete this.data.emailTokens[h];
    }
    this.data.emailTokens[t.tokenHash] = t;
    this.save();
  }
  /** Atomically consume a token: single-use + expiry enforced here. */
  consumeEmailToken(tokenHash: string): string | null {
    const t = this.data.emailTokens[tokenHash];
    if (!t || t.usedAt || new Date(t.expiresAt).getTime() <= Date.now()) return null;
    t.usedAt = new Date().toISOString();
    const a = this.data.accounts[t.accountId];
    if (a && !a.emailVerifiedAt) a.emailVerifiedAt = t.usedAt;
    this.save();
    return t.accountId;
  }

  // ---- atomic payment activation / QR claim (Phase 3) ----
  // Synchronous + single save: in the JSON store this is the transaction.
  // The PostgreSQL implementation uses BEGIN/COMMIT + unique constraints.
  activatePaymentSync(userId: string, sub: UserSubscription, payments: ProcessedPayment[]):
    { alreadyProcessed: boolean; priorUserId?: string } {
    for (const p of payments) {
      const prior = this.data.processedPayments[p.key];
      if (prior) return { alreadyProcessed: true, priorUserId: prior.userId };
    }
    this.data.subscriptions[userId] = sub;
    for (const p of payments) this.data.processedPayments[p.key] = p;
    this.save();
    return { alreadyProcessed: false };
  }
  claimQrSync(captureId: string, userId: string, email: string, sub: UserSubscription, payment: ProcessedPayment):
    { status: 'claimed' | 'not_found' | 'email_mismatch' | 'already_processed' } {
    const unclaimed = this.data.unclaimedPayments[captureId];
    if (!unclaimed) return { status: 'not_found' };
    if (!unclaimed.payerEmail || unclaimed.payerEmail.toLowerCase() !== email.toLowerCase()) {
      return { status: 'email_mismatch' };
    }
    if (this.data.processedPayments[payment.key]) return { status: 'already_processed' };
    delete this.data.unclaimedPayments[captureId];
    this.data.subscriptions[userId] = sub;
    this.data.processedPayments[payment.key] = payment;
    this.save();
    return { status: 'claimed' };
  }
}

// ---- Async store interface (Phase 3) ----
// Production uses PostgreSQL (server-lib/pg-store.ts, DATABASE_URL).
// The JSON store is a local-dev/test fallback only and is refused in
// production unless ALLOW_JSON_STORE=true is set explicitly (owner decision,
// e.g. persistent-disk deployment).
export interface AppStore {
  readonly kind: 'postgres' | 'json';
  init(): Promise<void>;
  healthCheck(): Promise<boolean>;
  getAccountByEmail(email: string): Promise<Account | undefined>;
  getAccount(id: string): Promise<Account | undefined>;
  createAccount(account: Account): Promise<void>;
  getSubscription(userId: string): Promise<UserSubscription | undefined>;
  setSubscription(userId: string, sub: UserSubscription): Promise<void>;
  updateSubscription(userId: string, mutate: (sub: UserSubscription) => void): Promise<UserSubscription | undefined>;
  addGeneration(userId: string, result: ReadmeGenerationResult): Promise<void>;
  getProcessedPayment(key: string): Promise<ProcessedPayment | undefined>;
  setPendingOrder(o: PendingOrder): Promise<void>;
  getPendingOrder(orderId: string): Promise<PendingOrder | undefined>;
  addUnclaimedPayment(p: UnclaimedPayment): Promise<void>;
  getUnclaimedPayment(captureId: string): Promise<UnclaimedPayment | undefined>;
  createEmailToken(t: EmailVerificationToken): Promise<void>;
  consumeEmailToken(tokenHash: string): Promise<string | null>;
  activatePayment(userId: string, sub: UserSubscription, payments: ProcessedPayment[]):
    Promise<{ alreadyProcessed: boolean; priorUserId?: string }>;
  claimQr(captureId: string, userId: string, email: string, sub: UserSubscription, payment: ProcessedPayment):
    Promise<{ status: 'claimed' | 'not_found' | 'email_mismatch' | 'already_processed' }>;
}

export class JsonStore implements AppStore {
  readonly kind = 'json' as const;
  constructor(readonly inner: Store = new Store()) {}
  async init(): Promise<void> { /* file loaded in constructor */ }
  async healthCheck(): Promise<boolean> { return true; }
  async getAccountByEmail(email: string) { return this.inner.getAccountByEmail(email); }
  async getAccount(id: string) { return this.inner.getAccount(id); }
  async createAccount(account: Account) { this.inner.createAccount(account); }
  async getSubscription(userId: string) { return this.inner.getSubscription(userId); }
  async setSubscription(userId: string, sub: UserSubscription) { this.inner.setSubscription(userId, sub); }
  async updateSubscription(userId: string, mutate: (sub: UserSubscription) => void) {
    return this.inner.updateSubscription(userId, mutate);
  }
  async addGeneration(userId: string, result: ReadmeGenerationResult) { this.inner.addGeneration(userId, result); }
  async getProcessedPayment(key: string) { return this.inner.getProcessedPayment(key); }
  async setPendingOrder(o: PendingOrder) { this.inner.setPendingOrder(o); }
  async getPendingOrder(orderId: string) { return this.inner.getPendingOrder(orderId); }
  async addUnclaimedPayment(p: UnclaimedPayment) { this.inner.addUnclaimedPayment(p); }
  async getUnclaimedPayment(captureId: string) { return this.inner.getUnclaimedPayment(captureId); }
  async createEmailToken(t: EmailVerificationToken) { this.inner.createEmailToken(t); }
  async consumeEmailToken(tokenHash: string) { return this.inner.consumeEmailToken(tokenHash); }
  async activatePayment(userId: string, sub: UserSubscription, payments: ProcessedPayment[]) {
    return this.inner.activatePaymentSync(userId, sub, payments);
  }
  async claimQr(captureId: string, userId: string, email: string, sub: UserSubscription, payment: ProcessedPayment) {
    return this.inner.claimQrSync(captureId, userId, email, sub, payment);
  }
}
