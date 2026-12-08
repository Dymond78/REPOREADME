# Phase 3 security verification & integration — REPOREADME

Base: GitHub HEAD 505a47222385aea2649088497e43551fa404aade. Local baseline
4706a57 blob-SHA matched HEAD for all 23 baseline files (byte-level
reconciliation; bun.lock + public/ exist at HEAD, unchanged, excluded).

- Verified email ownership: single-use 24h tokens, SHA-256 hash stored only,
  resend invalidates prior token; QR claim requires verified account email
  matching payer email (403 EMAIL_NOT_VERIFIED otherwise). Delivery via
  MAIL_WEBHOOK_URL JSON POST; non-production test outbox only.
- PostgreSQL production store (DATABASE_URL): migrations for accounts
  (unique email), subscriptions, processed_payments (PK + unique order/
  capture indexes), pending_orders, unclaimed_payments,
  email_verification_tokens, saved_generations. Payment activation and QR
  claim are single transactions; concurrent replay cannot double-activate.
  JSON store is local-dev/test fallback; production health degraded without
  DATABASE_URL unless ALLOW_JSON_STORE=true (persistent disk, owner call).
- HSTS in production; CSP production-only (Vite HMR), other headers always.
- Payments remain sandbox/test-mode until verified. Actual PayPal sandbox
  round-trip NOT run: no sandbox credentials configured in this environment
  (names-only check) — blocker, live credentials must not be substituted.
- Scans: see Phase 3 report in repo-fixes record. npm audit endpoint returned
  403 in this environment; OSV dependency check + source/secret pattern scans
  recorded there with coverage limits.
