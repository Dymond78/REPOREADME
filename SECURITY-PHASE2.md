# Phase 2 security remediation — REPOREADME (2026-12-07)

Branch: `phase2/security-remediation-2026-12-07`. Not merged, not deployed.
Tests: `npm test` (sandbox/test doubles only, no live PayPal/Gemini calls).

## Vulnerability IDs
- **RR-01 (Critical)** PayPal capture/verify-session did not verify amount, currency or
  custom_id tier/account binding — pay Starter, claim Pro Annual. Fixed: server-side
  pending-order binding at create-order + `verifyPaymentBinding` against PayPal's record
  (status COMPLETED, exact catalogue amount, USD, custom_id = tier|account) before activation.
- **RR-02 (Critical)** No authentication; caller-supplied `userId`, frontend hardcoded
  `default-user` (one shared trial/quota/tier, mintable identities). Fixed: email+password
  accounts (scrypt), HMAC-signed bearer tokens, `requireAuth` on subscription/generate/
  rewrite/payment routes, frontend sign-in/register modal, no `userId` sent by client.
- **RR-03 (High)** In-memory-only state wiped paid tiers on restart, unbounded growth.
  Fixed: durable JSON store (`server-lib/store.ts`, atomic writes, bounded generations/
  processed payments) behind a small interface. **Production requires DATA_FILE on
  persistent disk or a DATABASE_URL-backed implementation — owner decision.**
- **RR-04 (High)** Replay/double activation reset usage (capture + webhook). Fixed:
  processed-payment records keyed by order/capture; replay returns existing subscription
  without resetting usage. QR payments (no account binding) are stored unclaimed and only
  activated via payer-email-matched claim — never auto-activated to a shared user.
- **RR-05 (High)** Unbounded/unvalidated AI input (10 MB body, malformed analysis → 500).
  Fixed: 256 KB body cap, strict size/shape validation, 400 on malformed/oversized input.
- **RR-06 (High)** `/api/health` unconditional ok, Gemini outage invisible. Fixed: truthful
  degraded status (503) when Gemini key or AUTH_SECRET missing; last Gemini success/error
  timestamps; `geminiConfigured` in /api/config. No key material exposed.
- **RR-07 (Medium)** Trial never expired. Fixed: trial expiry enforced.
- **RR-08 (Low)** `.env.example` PAYPAL_MODE default contradiction; unencoded orderId.
  Fixed: fail-safe sandbox default in code + docs; orderId validated/encoded.
  **Production must set PAYPAL_MODE=live explicitly or checkout stays in sandbox.**

## Required before deploy (owner actions)
1. Set `AUTH_SECRET` (>=32 random chars) in Render.
2. Set `PAYPAL_MODE=live` explicitly in Render (new fail-safe default is sandbox).
3. Decide persistent storage: Render persistent disk for `DATA_FILE`, or managed
   Postgres via DATABASE_URL implementation of the Store interface. Without one,
   accounts/paid tiers are still lost on redeploy.
4. Existing `default-user` state (in-memory on the live server) does not migrate;
   anyone who paid via QR/direct checkout before this change needs manual tier grant
   after registering (check PayPal records). No live data was touched by this branch.
5. QR buyers must register with the same email they paid with, then claim with the
   PayPal capture ID (`POST /api/paypal/claim-qr`); a claim UI is not yet built.

## Known limits / not in this pass
- No email verification, password reset, or account recovery (needs mail service decision).
- No login lockout beyond per-IP rate limiting; no 2FA.
- Gemini health is configuration + last-observed outcome, not an active probe
  (probing would spend quota).
- PR #1 (Aikido headers) not merged; HSTS/CSP tightening left for separate review.
- Dependency CVE audit not run; dual lockfiles and broken QR script untouched.
