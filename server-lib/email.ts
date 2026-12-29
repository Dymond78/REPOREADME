// Verified email ownership (Phase 3). QR payment claims require the account
// email to be proven owned: a single-use, expiring token is emailed to the
// address; only its SHA-256 hash is stored. The raw token never touches disk.
import crypto from 'crypto';

export const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function newEmailToken(): { token: string; tokenHash: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  return {
    token,
    tokenHash: hashEmailToken(token),
    expiresAt: new Date(Date.now() + EMAIL_TOKEN_TTL_MS).toISOString(),
  };
}

export function hashEmailToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface Mailer {
  readonly configured: boolean;
  sendVerificationEmail(email: string, verifyUrl: string): Promise<void>;
}

// Test/dev outbox: populated only outside production so tests can complete
// the flow without a real mailbox. Never exposed over HTTP.
export const mailOutbox: { email: string; verifyUrl: string }[] = [];

class OutboxMailer implements Mailer {
  readonly configured = false;
  async sendVerificationEmail(email: string, verifyUrl: string): Promise<void> {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Email delivery is not configured (set MAIL_WEBHOOK_URL)');
    }
    mailOutbox.push({ email, verifyUrl });
    console.log(`[email] Verification link for ${email} queued in local outbox (non-production only)`);
  }
}

// Production delivery via an HTTPS mail webhook (any transactional provider
// or relay that accepts a JSON POST). Keeps provider choice an owner/env
// decision without hard-coding credentials or an SDK.
class WebhookMailer implements Mailer {
  readonly configured = true;
  constructor(private url: string, private bearer?: string) {}
  async sendVerificationEmail(email: string, verifyUrl: string): Promise<void> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}),
      },
      body: JSON.stringify({
        to: email,
        subject: 'Verify your Readme App email',
        text: `Confirm this email address for your Readme App account (link expires in 24 hours): ${verifyUrl}`,
      }),
    });
    if (!res.ok) throw new Error(`Mail webhook failed (${res.status})`);
  }
}

export function createMailer(): Mailer {
  const url = (process.env.MAIL_WEBHOOK_URL || '').trim();
  if (url) return new WebhookMailer(url, (process.env.MAIL_WEBHOOK_TOKEN || '').trim() || undefined);
  return new OutboxMailer();
}
