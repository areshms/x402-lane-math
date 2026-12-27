# Distribution Math API

x402 pay-per-call distribution math microservice. Pure in-worker math — zero network calls, zero npm deps.

## Endpoints (all GET)

### Paid ($0.002 each, USDC on Base via x402)

- **`GET /dist/normal?x=<value>&mu=<mean>&sigma=<sd>&op=<pdf|cdf|quantile>`**
  Normal distribution: PDF, CDF, or quantile (inverse CDF). erfc-based CDF, Acklam inverse-normal (1e-9).
  mu default 0, sigma default 1, op default pdf. If op=quantile, x means probability p in [0,1].

- **`GET /dist/t?x=<value>&dof=<integer>&op=<cdf|quantile>`**
  Student t distribution: CDF or quantile. CDF via incomplete beta continued fraction; quantile via bisection (tol 1e-9).

- **`GET /dist/fit?data=<comma-separated-numbers>`**
  MLE distribution fitting: normal, lognormal (positive data only), exponential, uniform. Each fit returns {params, loglik, ksD}. Returns all fits + best (lowest D).

### Free

- **`GET /`** — this page (markdown)
- **`GET /health`** — status, routes, pricing
- **`GET /openapi.json`** — OpenAPI 3.1.0 spec
- **`GET /icon.png`** — 1x1 PNG placeholder

The uniform fit KS-D uses the standard Kolmogorov-Smirnov D statistic with no Lilliefors correction (the distribution of D under the uniform null with estimated bounds is not the standard KS distribution; use the D value as a relative goodness-of-fit measure, not a formal p-value).

## Precision

Exact float results (JavaScript Number), no rounding beyond 10 significant digits.
Receipts are sha256 fingerprints — not proofs.

## Security

- Zero network calls per request — no SSRF surface
- No paid-key upstream dependencies
- Rate limited: 20 req/min/IP on paid endpoints, 60 on free

## Payment

x402 v2, scheme exact, USDC on Base (eip155:8453), permit2, facilitator Coinbase CDP.
Unpaid GET returns 402 with PAYMENT-REQUIRED header; pay and replay with x-payment header for 200 + receipt.

## Deploy

```bash
npx wrangler deploy
```

Secrets (required):
- `MERCHANT_ADDRESS` — USDC payee address
- `CDP_API_KEY_ID` — Coinbase CDP API key ID
- `CDP_API_KEY_SECRET` — Coinbase CDP API key secret (PKCS8 PEM base64)
