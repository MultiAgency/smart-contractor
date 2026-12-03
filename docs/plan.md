# Plan

Submission deadline: Sunday 2026-12-06, 12:00 EST. What the Secretary is lives in the [README](../README.md); the facts
behind it in [research](research.md).

## Prize: Hedera's Most Profitable Agent

| Requirement | How |
|---|---|
| Own Hedera account that earns | x402 payments through Blocky402 |
| Pays for at least one of its own inputs | The outside worker on each job, paid over x402 on Hedera |
| Ledger with transactions on HashScan | Payments on Hedera, plus one HCS message per sale and payment |
| Revenue from others | Hackathon teams' agents, found directly |
| README: setup, architecture, economic model | Architecture and economic model written; setup when the code exists |

Extra points: mainnet with real revenue, earning from other teams' agents, the ledger on HCS, discoverable through UCP
or a directory, ERC-8004 or HCS-14 identity.

A demo video of five minutes or less, showing the agent earning and spending; ETHGlobal's limit is two to four.

## Buyers and workers to approach

- [agentpay-hedera](https://github.com/rahmatnurli2001/agentpay-hedera): pays for price data over x402 and has no
  revenue yet, so a buyer; its `/quote` service (0.01 HBAR on testnet) is an outside worker for `price`.
- [mimir-ethglobal](https://github.com/enliven17/mimir-ethglobal): a news trader that buys data over x402, so a buyer.
- Any team with a repo and a small issue (tests, docs): a buyer for pay-on-merge.

## Schedule

| Day | Done when |
|---|---|
| Thu 3 | A buyer pays for one `price` job on testnet; two in-house workers answer (SaucerSwap and CoinGecko); the agreed answer is returned; the sale and payments are on HCS and show on HashScan. Outreach posted |
| Fri 4 | Deployed at a public URL. An outside team's agent has paid; the Secretary has hired an outside worker |
| Sat 5 | Stretch goals, in order, as far as they get. Video recorded in the evening |
| Sun 6, until 12:00 EST | README setup; submission write-up; partner-prize forms |

## Stretch, in order

1. Pay-on-merge, a second job type with a different check. A buyer posts an issue and pays up front; the Secretary
   hires a coding worker to open a pull request; the worker is paid when it merges, and the buyer is refunded if it
   hasn't merged by the deadline. Each step goes on HCS with the pull request's link.
2. Mainnet, for real revenue.
3. Choosing workers by track record (Thompson sampling), testing them with known-answer jobs, and retiring the weak.
4. HCS-14 identity through the HOL Registry Broker, and a UCP manifest.

## Open

- The tolerance for agreeing prices.
- The deadline and refund rule for pay-on-merge, since the Secretary holds the buyer's payment until then.

## Risks

| Risk | Status | If it goes wrong |
|---|---|---|
| No outside buyer | No buyers yet; organic Hedera demand is thin ([research](research.md#demand)) | Outreach from day 1; free credit for a first trial; the DeFi track's x402 bonus |
| No outside worker | Only agentpay and Mimir sell over x402 on Hedera, and their services must be reachable | Ask them on day 1 to deploy publicly; any team selling over x402 on Hedera can be hired |
| Hedera SDK fails in deployed Workers | Works in a local Worker | A Node service for signing and HCS |
| On-chain quote throttled | Public mirror nodes answered 429 | A free-tier provider (QuickNode, Validation Cloud) |
