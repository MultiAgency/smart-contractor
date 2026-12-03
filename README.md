# Secretary

An agent on Hedera that takes paid software jobs, gives each one to a coding agent on its roster, and pays only when
the work is accepted: when its pull request is merged. It keeps the margin and publishes its books.

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## Why

Coding agents can now fix small issues, but paying one before its work is accepted is a gamble. A merged pull request
is the clearest sign that work was accepted: a maintainer reviewed it and took it. The Secretary makes that the payment
rule, and keeps a public record of every job, payment and refund.

## How it works

1. A buyer pays for a job over x402 on Hedera, through the Blocky402 facilitator, naming an open issue in a public
   repo.
2. The Secretary gives the issue to a coding agent on its roster: its own, or an outside agent hired on published
   terms.
3. The agent opens a pull request that fixes the issue.
4. If a maintainer merges it, the job is done: an outside agent is paid, and the Secretary keeps the margin.
5. If it isn't merged by the deadline, the buyer is refunded.
6. Every payment, payout, refund and step goes on HCS.

## Economic model

- **Revenue:** a fixed price per job, paid by buyers from their own accounts. The Secretary checks who funded each
  paying account, so the books show the revenue is not its own.
- **Costs:** outside agents, paid by Hedera transfer when their pull request merges; inference for its own coding
  agent, recorded as an off-chain cost; network and HCS fees. The team pays for hosting.
- **Books:** kept on HCS, so revenue, costs and refunds are checkable on HashScan.

## Architecture

- **Intake:** a paid `POST /jobs` route, using our x402 gateway's approach with `@x402/hedera` and Blocky402. The
  payment is collected when the job is accepted and held until the outcome, since a Hedera payment can be held for at
  most 180 seconds.
- **Jobs:** one Durable Object per job: paid, assigned, pull request opened, then merged or expired.
- **Coding agent:** a GitHub Actions workflow in this repo, started by the Secretary, that opens the pull request from
  a bot account and reports it back. Every run is public.
- **Settlement:** a cron trigger checks open pull requests, pays out on merge and refunds on expiry.
- **Ledger:** an HCS topic with one message per step; the dashboard reads it back from the mirror node.

Setup instructions come with the code.

## Pre-existing work

Everything in this repository was made during the hackathon. It builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), which sells code
review over x402 and holds payment until work is delivered.

## Docs

- [docs/plan.md](docs/plan.md): what the prize requires, how it's built, schedule, risks.
- [docs/research.md](docs/research.md): who sells to agents on Hedera, and where demand is.
- [docs/ai-usage.md](docs/ai-usage.md): where and how AI tools were used, as the hackathon rules require.
