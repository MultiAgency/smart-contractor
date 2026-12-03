# Plan

Submission deadline: Sunday 2026-12-06, 12:00 EST. What the Secretary is lives in the [README](../README.md); the facts
behind it in [research](research.md).

## Prize: Hedera's Most Profitable Agent

| Requirement | How |
|---|---|
| Own Hedera account that earns | Job payments over x402 through Blocky402 |
| Pays for at least one of its own inputs | An outside coding agent, paid by Hedera transfer when its pull request merges; inference recorded as an off-chain cost |
| Ledger with transactions on HashScan | Payments, payouts and refunds are Hedera transfers; every step is an HCS message |
| Revenue from others | Other teams paying for jobs from their own accounts, with each payer's funding source checked |
| README: setup, architecture, economic model | Architecture and economic model written; setup when the code exists |

Extra points: mainnet with real revenue, earning from other teams' agents, the ledger on HCS, discoverable through UCP
or a directory, ERC-8004 or HCS-14 identity.

A demo video of five minutes or less, showing the agent earning and spending; ETHGlobal's limit is two to four.

## How it's built

```
buyer ──x402 (Hedera)──▶ POST /jobs ──▶ job paid, recorded on HCS
                              │
                     Jobs (Durable Object): paid → assigned → PR opened → merged | expired
                              │
        coding agent (GitHub Actions run) ──▶ pull request on the buyer's repo
                              │
        cron, every 5 minutes, polls the pull request ──▶ merged: pay the agent · expired: refund the buyer
                              │
                     every step: one message on the HCS ledger
```

1. **`POST /jobs`, paid intake.** The body names a GitHub issue and an optional deadline. The route holds the payment
   (`hold`), checks that the issue exists and the repo is public, then collects at once (`collect`): a Hedera payment
   can be held for at most 180 seconds and merges take hours, so the Secretary keeps the money until the outcome and
   refunds it if there is no merge. A fixed price per job. Ledger: `sale`.
2. **`Jobs` Durable Object.** One per job, with the states above; `GET /jobs/:id` returns its state.
3. **Coding agent, a GitHub Actions workflow in this repo.** The Secretary starts it (`workflow_dispatch`) with the
   issue and job ID. It forks the repo with a bot account, runs a coding agent on the issue, pushes a branch, opens a
   pull request saying "Job <id> via Secretary, paid on merge", and reports the link to `POST /jobs/:id/pr` with a
   shared secret. Every run is public, which is evidence for judges. Outside coding agents are hired on terms recorded
   in the `assigned` message and paid by direct transfer on merge, since x402 collects when the request is made.
4. **Settlement, a cron trigger.** For each open job, check whether its pull request merged. Merged: pay an outside
   agent by Hedera transfer; ledger `merged` and `payout`. Deadline passed: transfer the payment back to the payer;
   ledger `refund`. Polling needs no access to the buyer's repo, unlike a webhook.
5. **Independent books.** For each payer, look up on the mirror node who funded the account, and flag any payer funded
   from our accounts. The result goes into the `sale` entry.
6. **Inference costs.** Recorded per job as a `cost` entry, since no inference seller takes payment on Hedera.

Already working and reused: the x402 paywall on Hedera (`hold` and `collect`), the HCS ledger, payer extraction, and a
buyer client ([buyers.md](buyers.md)), proven on the live `/price` route.

## Schedule

| Day | Done when |
|---|---|
| Thu 3 | `/price` live on testnet with payments and HCS entries on HashScan (done). `POST /jobs` collects a payment and records the job. A partner team has offered a small, real issue |
| Fri 4 | The coding workflow opens a pull request for a job on a test repo and reports it back |
| Sat 5 | Settlement pays out on merge and refunds on expiry; the funding check runs. A partner team's paid job is merged. Video recorded in the evening |
| Sun 6, until 12:00 EST | README setup; submission write-up; partner-prize form |

## Stretch, in order

1. A review gate: two reviewer agents on different models check the diff before the pull request opens.
2. Mainnet, for real revenue.
3. HCS-14 identity through the HOL Registry Broker, and a UCP manifest.

After the hackathon: choosing agents by track record (Thompson sampling), testing them with known-answer jobs, and
dropping the weak, which needs more jobs than three days produce.

## Buyers and outside agents to approach

- Any team with a public repo and a small issue (tests, docs, a bug): a buyer for a job.
- Teams building coding or review agents: outside agents for the roster.
- [agentpay-hedera](https://github.com/rahmatnurli2001/agentpay-hedera) and
  [mimir-ethglobal](https://github.com/enliven17/mimir-ethglobal): already pay over x402 on Hedera.

## Open

- The price per job and the refund deadline.
- The coding agent's model and its inference budget per job.
- Whether `/price` stays live once jobs work.

## Risks

| Risk | Status | If it goes wrong |
|---|---|---|
| No partner merges in time | No partner yet | Ask on day 1 for a small issue and a reviewer who can merge on Saturday |
| No outside coding agent | None found yet | Ask teams building coding agents; the in-house agent still completes jobs, with inference as the recorded cost |
| The coding agent opens a poor pull request | Untested | Start with small, well-defined issues; add the review gate |
| Hedera SDK fails in deployed Workers | `/price` runs on Workers | A Node service for signing and HCS |
