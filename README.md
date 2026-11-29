# Readme App

**AI GitHub README & API Docs Generator** — paste a repo, get a polished README and API docs in seconds.

Live: **https://readme-app-opbo.onrender.com**

## What it does

- Generates a complete README from any public GitHub repository — project summary, features, tech stack, setup, usage, badges.
- Extracts API documentation from the codebase — endpoints, functions, types.
- Auto-detects the tech stack and adds Shields.io dynamic badges.
- Mermaid architecture diagrams on Pro plans.
- Edit sections, rewrite with AI, and export Markdown.

## Pricing

| Plan | Price | Builds | Rewrites |
| --- | --- | --- | --- |
| Trial | Free | 1 | 0 |
| Starter | $2.99/mo | 5 / month | 3 / month |
| Pro | $9.99/mo | 15 / month | 10 / month |
| Pro Annual | $93.99/yr | 20 / month | 15 / month |

Payments via PayPal (QR scan-to-pay or in-app checkout).

## Run it yourself

Requirements: Node.js 24+

```bash
npm install
npm run build
npm start
```

Then open http://localhost:3000

## Configuration

| Variable | What it is |
| --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key — powers generation |
| `PAYPAL_CLIENT_ID` | PayPal REST app client ID (Live) |
| `PAYPAL_CLIENT_SECRET` | PayPal REST app client secret (Live) |
| `PAYPAL_MODE` | `live` or `sandbox` (defaults to `live`) |
| `PAYPAL_WEBHOOK_ID` | PayPal webhook ID, for QR payments to auto-activate plans |
| `APP_URL` | Public URL of this deployment |
| `PAYPAL_TEST_MODE` | Never `true` in production — test orders would grant tiers without payment |

For QR-link payments to auto-activate, create a webhook in the PayPal developer dashboard pointing at `<APP_URL>/api/paypal/webhook`, subscribed to `CHECKOUT.ORDER.COMPLETED` and `PAYMENT.CAPTURE.COMPLETED`, and set `PAYPAL_WEBHOOK_ID`. Direct PayPal checkout works without it.

## Tech stack

React 19 · Vite 6 · Tailwind CSS 4 · TypeScript · Express · Google Gemini (`gemini-3.8-flash`) · PayPal REST

## Notes

- Subscriptions are stored in memory in the current version, so a server restart or redeploy resets paid tiers. A database-backed store is planned.
- The hosted service runs on Render (free tier) — the first request after idle can take a while to spin up.

## License

MIT — see [LICENSE](LICENSE).
