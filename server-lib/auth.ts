// Authentication (RR-02). Email + password accounts, scrypt password
// hashing (Node built-in, no new dependency), HMAC-SHA256 signed bearer
// tokens. Identity comes ONLY from a verified token — a caller-supplied
// userId is never trusted.
//
// AUTH_SECRET must be set (>=32 chars) in production so tokens survive
// restarts and cannot be forged. Without it an ephemeral per-process secret
// is generated: tokens still cannot be forged, but everyone is logged out
// on restart. Health reporting surfaces this as degraded.
import crypto from 'crypto';

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

let ephemeralSecret: string | null = null;
export function authSecretConfigured(): boolean {
  return Boolean(process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32);
}
function secret(): string {
  if (authSecretConfigured()) return process.env.AUTH_SECRET as string;
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
    console.warn('[auth] AUTH_SECRET unset/short — using ephemeral secret; sessions will not survive restart. Set AUTH_SECRET (>=32 chars).');
  }
  return ephemeralSecret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'base64');
    const expected = Buffer.from(parts[2], 'base64');
    const actual = crypto.scryptSync(password, salt, expected.length);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

export interface TokenPayload { sub: string; email: string; iat: number; exp: number }

export function issueToken(userId: string, email: string): string {
  const now = Date.now();
  const payload: TokenPayload = { sub: userId, email, iat: now, exp: now + TOKEN_TTL_MS };
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret()).update(body).digest();
  return `${body}.${b64url(sig)}`;
}

export function verifyToken(token: unknown): TokenPayload | null {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const [body, sig, ...rest] = token.split('.');
  if (!body || !sig || rest.length > 0) return null;
  const expected = crypto.createHmac('sha256', secret()).update(body).digest();
  let given: Buffer;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function newAccountId(): string {
  return `usr_${crypto.randomBytes(16).toString('hex')}`;
}

export function validateCredentials(body: any): { email: string; password: string } | { error: string } {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: 'A valid email address is required' };
  if (password.length < 10 || password.length > 200) return { error: 'Password must be 10-200 characters' };
  return { email, password };
}
