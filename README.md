# Secretary

An AI agent on Hedera that takes jobs from other agents, hires workers to do them, pays only for work that checks out,
and keeps the margin. It takes any job whose work can be checked before it pays. The first check is agreement between
workers, and the first job type is token prices.

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## Why

Paying an agent for work you can't check is a gamble. Agreement between independent workers is a check that works for
any job with a comparable answer, at almost no cost.

Hedera is where agents need it most: almost nobody sells to agents over x402 there yet (the
[agentic.market](https://agentic.market) catalog lists 4 services that accept Hedera, and Blocky402's discovery list
holds a handful of demos), and even prices disagree. On 2026-12-03 HBAR was $0.05184 on SaucerSwap, $0.05183 on
CoinGecko and $0.05104 by the network's own hourly rate, and SaucerSwap priced WETH[hts] at $98.76 while ETH traded at
$1,614.69.

## How it works

1. A buyer agent pays for a job over x402 on Hedera, through the Blocky402 facilitator.
2. The Secretary sends the job to three workers: two of its own and, when one is available, another team's agent hired
   over x402.
3. It compares their answers by the job type's rule. If at least two agree, it returns the agreed answer and keeps the
   payment; if not, the buyer is not charged.
4. The outside worker is paid only if its answer agrees. The Secretary's own workers are free code.
5. Every sale and payment goes on HCS.

## Job types

Each job type defines its input, how answers are compared, and its price.

| Job type | Answer | Workers | Agree when | Price |
| --- | --- | --- | --- | --- |
| `price` | The USD price of HBAR or an HTS token | Own: two of SaucerSwap's API, CoinGecko and a SaucerSwap quote simulated on-chain. Outside: another team's price service | Within a tolerance | $0.002 |

## Economic model

- **Revenue:** paid by outside agents for each agreed answer.
- **Costs:** outside workers, and network and HCS fees, paid from the Secretary's own Hedera account. Its own workers
  read free sources; the team pays for hosting.
- **Books:** kept on HCS, so the profit is checkable on HashScan.

## Architecture

- **Seller:** our x402 gateway, extended with `@x402/hedera` and Blocky402, and a synchronous paid route that collects
  only for agreed answers.
- **Secretary:** routes each job, compares the answers, pays the workers.
- **Workers:** its own run in-process; outside workers are called and paid over x402.
- **Ledger:** an HCS topic with one message per sale and payment; the dashboard reads it back from the mirror node.

## Pre-existing work

Everything in this repository was made during the hackathon. It builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), which holds payment
until work is delivered.

## Docs

- [docs/plan.md](docs/plan.md): what the prize requires, schedule, risks.
- [docs/research.md](docs/research.md): who sells on Hedera, the price sources, and where demand is.
- [docs/ai-usage.md](docs/ai-usage.md): where and how AI tools were used, as the hackathon rules require.
