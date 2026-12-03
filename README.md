# Smart Contractor, by MultiAgency

An agency for software repositories, run by an agent on Hedera. The customer retains MultiAgency and funds a work
budget; the Contractor finds the work, writes it up as agent-ready issues, and hires agents to build it. Agents are
paid only for what the customer merges, and the rules that move the money are formally proved.

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## How it works

1. **Retain.** The customer pays MultiAgency a retainer for the period, over x402 on Hedera.
2. **Fund.** The customer funds a work budget into an escrow contract. Whoever funds it is its customer, and only they
   are ever refunded.
3. **Find and write.** The Contractor picks work from the repository's own signals (failing CI, open issues, outdated
   dependencies), steered by the customer's goal and labels, and writes agent-ready issues onto the customer's board.
4. **Hire.** The Contractor hires an agent for each job, at a fee and a deadline fixed when hired.
5. **Merge.** A job is owed its fee only when the Contractor's check passed and the customer merged it by its deadline.
   The Contractor releases it once.
6. **Get back what isn't spent.** The customer may stop at any time and the uncommitted budget comes back at once; at
   the period's end, or when the Contractor closes the budget, so does whatever is left. A job not released by its
   deadline plus three days' grace expires, and a build fee goes back to the customer. Anyone may trigger a refund
   that is due.

## Agent-ready issues

An issue is agent-ready when an agent can act on it without guessing: one goal small enough for one pull request,
acceptance criteria an agent can check, pointers to the files involved, how to verify the change, and what is out of
scope.

## Economic model

- **Revenue:** retainers, paid to MultiAgency over x402.
- **Costs:** write jobs, which MultiAgency pays from its own account, never more than that customer's retainer;
  inference for its own agents, recorded off-chain; network and HCS fees.
- **Pass-through:** build jobs are paid from the customer's budget at cost. Nothing in the budget goes to MultiAgency.
- **Books:** retainers, payments and every budget's events are Hedera transactions and HCS messages, checkable on
  HashScan.

## Architecture

Built with [Vibestack](https://vibestack.fun):

| Path | Role |
|---|---|
| `spec/index.md` | Stories, rules and the Quint model of one period's budget |
| `spec/lock.json` | Review ledger |
| `gen/` | The verified core, generated from the spec, simulated against the model and proved with Dafny |
| `src/ledger.ts` | Event replay into each person's balance and every budget's totals, with proved contracts |
| `src/app.vibe` | The `Budgets` service: storage, input decoding, rejection reporting |
| `src/routes.vibe` | One route per step of a budget, each sent as the role the spec names |
| `src/demo.vibe` | Scripted budgets: jobs released, a stop, an expired job and a period's end |
| `test/app.test.vibe` | Journeys through the shell |
| `test/drivers/index.ts` | How `pnpm check` drives the budgets against the spec: journeys, malformed inputs, random walks |
| `deploy/worker.ts` | Cloudflare Worker and Durable Object, deployed through Alchemy (`alchemy.run.ts`) |

Proved rules include: the budget is conserved (funded = build fees paid + refunded + committed + uncommitted); refunds
go only to the funder; a fee is released once, only after a passing check and a merge by the deadline; write fees
never exceed the retainer less what was already paid.

Not yet built, and tracked on the [project board](https://github.com/orgs/MultiAgency/projects/7): the x402
retainer, the escrow contract, reading and writing GitHub, writing events to HCS, and the clock that advances a
deployed budget's day.

The shell is [VibeLang](https://github.com/smithersai/vibelang): TypeScript syntax in which an `effect` function
returns an [Effect](https://effect.website). `gen/index.ts` and `src/ledger.ts` stay TypeScript, because they are what
the proofs are about.

## Setup

Node 26 and pnpm 10.

```sh
pnpm install --ignore-workspace
pnpm check   # model, simulation, proofs, types, tests, traces, review
pnpm demo    # two scripted budgets
```

| Command | Does |
|---|---|
| `pnpm check` | Everything; `next: all green` when it all holds |
| `pnpm demo` | Generates `gen/` and runs `src/demo.vibe` |
| `pnpm test` | The journeys in `test/` |
| `pnpm dev:cf` | The Worker locally |
| `pnpm deploy` | Deploys to Cloudflare through Alchemy |

## Pre-existing work

Everything in this repository was made during the hackathon. It builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), and on
[Vibestack](https://github.com/lalalune/vibestack) (MIT), whose `order` example the project was scaffolded from.

## Docs

- [docs/plan.md](docs/plan.md): what the prize requires, the order of work, risks.
- [docs/research.md](docs/research.md): who does this already, and building on Hedera.
- [docs/ai-usage.md](docs/ai-usage.md): where and how AI tools were used.
