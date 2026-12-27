# Distribution Math API — Buyer Story

## WHAT THIS DOES

An agent that needs a p-value, quantile, or distribution fit mid-pipeline — without spinning up a Python runtime — sends a GET request and gets the answer back in ~50ms.

**Example:** A trading analyst agent with a t-statistic of 2.09 and 18 degrees of freedom needs a two-tailed p-value. One GET to `/dist/t?x=2.09&dof=18&op=cdf` returns `{value: 0.974, ...}`; the two-tailed p-value is `2 * (1 - 0.974) ≈ 0.052`.

**Other routes:**
- `/dist/normal?x=1.96&op=cdf` → about 0.975 (standard normal CDF)
- `/dist/fit?data=2.1,1.9,2.3,2.0,2.2,1.8,2.4,2.1,2.0,2.2` → fits normal, uniform, (log)exponential, returns the best-fit distribution by KS D

## BEFORE / AFTER

| Route | Before (competitor) | After (this API) |
|-------|---------------------|-------------------|
| **Normal CDF/quantile** | `openverbs Student-t`: 6 total calls, 5 payers, $0.004/call (broadest payer print in this family on 2026-12-27). Account + API key + minimum commitment required. | One USDC transfer, no account, $0.002/call, agent-native x402, live in one call. |
| **t CDF/quantile** | `0ex normal-dist`: 2 calls, 1 payer, $0.001/call. Also `QuantOracle`: $0.002-0.008/call range, variable pricing. Both require account setup and API key management. | Same $0.002 flat, same zero-account flow. |
| **Distribution fitting** | `0ex dist-fit`: 2 calls, 1 payer, $0.002/call. Also `zeroexternal mirrors`: indirect access via paywalled wrappers. No direct MLE fit API at this price point. | $0.002 flat, returns MLE params + KS D for 4 distributions in one call. |

**Same-day spawn wave (2026-12-27):** 5+ providers registered in the `dist-math` / `statistics` family in the same 12-hour window — a provider frenzy in a zero-upstream category. Being cheap ($0.002 flat) and zero-upstream (no key dependencies) is the differentiator.

## PRICE DECISION

$0.002 flat on all three paid routes.

- **Anchor:** Matches the floor of the `0ex` pair ($0.001-0.002) and undercuts `openverbs Student-t` ($0.004) and `QuantOracle` ($0.002-0.008).
- **Rationale:** Pure computation with no upstream API costs. Margin is 100% minus the x402 facilitator fee. Pricing below the category median ($0.003) ensures rank advantage in usage-bound discovery.
- **No variable pricing:** All routes identical cost simplifies client logic (no route-aware budgeting).

## COMPETITIVE POSITIONING

| Attribute | Competitors | This API |
|-----------|------------|----------|
| Upstream cost | $0.001-0.008 per call (paid API keys) | $0 — pure local math |
| Account needed | Yes (API key, sometimes credit check) | No (x402 settle per call) |
| Dependency | Python/NumPy/SciPy or paid API | Pure JS worker, no deps |
| Route count | 1-2 per provider | 3 (normal, t, fit) |
| KS D in fit output | Rarely exposed | Always returned |
| Receipt fingerprint | None | sha256 canonical receipt per call |
