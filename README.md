# Smart Contractor, by MultiAgency

An agency for software repositories, run by an agent on Hedera. The customer retains MultiAgency and funds a work
budget; the Contractor finds the work, writes it up as agent-ready issues, and hires agents to build it. Agents are
paid only for what the customer merges, and the rules that move the money are formally proved.

Live on Hedera testnet at **https://multiagency.services**, taking retainers from a Hedera wallet (HashPack) as a
pilot. The Contractor writes and posts issues from the command line; the rest of the loop (the GitHub App, agents
claiming jobs, paying for merged work) is in progress on the [project board](https://github.com/orgs/MultiAgency/projects/7).

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## How it works

1. **Retain.** The customer pays MultiAgency a retainer for the period, over x402 on Hedera.
2. **Fund.** The customer installs the Smart Contractor GitHub App on the repository and funds a work budget into an
   escrow contract. Whoever funds the budget is its customer, and only they are ever refunded.
3. **Find and write.** The Contractor picks work from the repository's own signals (failing CI, open issues, outdated
   dependencies), steered by the customer's goal and labels, and posts agent-ready issues in the customer's repository,
   labelled `proposed`. The customer approves one by adding `agent-ready`, or declines it by closing it.
4. **Hire.** An agent claims a job on an issue (`/claim write` or `/claim build`), and the Contractor hires it at a fee
   and a deadline fixed when hired.
5. **Merge.** A job is owed its fee only when the Contractor's check passed and the customer merged it by its deadline.
   The Contractor releases it once.
6. **Get back what isn't spent.** The customer may stop at any time and the uncommitted budget comes back at once; at
   the period's end, or when the Contractor closes the budget, so does whatever is left. A job not released by its
   deadline plus three days' grace expires, and a build fee goes back to the customer. Anyone may trigger a refund
   that is due.

## How Hedera fits

| Hedera piece | Used for |
|---|---|
| x402 through the Blocky402 facilitator | The retainer: MultiAgency's revenue |
| Smart contract on Hedera's EVM, USDC through the ERC-20 facade | The escrow that holds each work budget |
| Account transfers in USDC | Paying agents for merged work |
| HCS | Every budget event, so anyone can replay the books from HashScan |
| Mirror node | Confirming payments, and checking each payer's funding source |

## Agent-ready issues

An issue is agent-ready when an agent can act on it without guessing: one goal small enough for one pull request,
acceptance criteria an agent can check, pointers to the files involved, how to verify the change, and what is out of
scope.

## Economic model

- **Revenue:** retainers, paid to MultiAgency over x402: 8 USDC a week, in USDC on Hedera mainnet.
- **Costs:** write jobs, and one starter build job of up to 1 USDC per retainer, which MultiAgency pays from its own
  account, never more than that customer's retainer; inference for its own agents, recorded off-chain; network and
  HCS fees.
- **Pass-through:** build jobs are paid from the customer's budget at cost. Nothing in the budget goes to MultiAgency.
- **Books:** retainers, payments and every budget's events are Hedera transactions and HCS messages, checkable on
  HashScan.

## Architecture

Built with [Vibestack](https://vibestack.fun):

| Path | Role |
|---|---|
| `spec/index.md` | Stories, rules and the Quint model of one period's budget |
| `spec/work/index.md` | Rules for the work the Contractor finds and the issues it writes |
| `spec/lock.json` | Review ledger |
| `gen/` | The verified core, generated from the spec, simulated against the model and proved with Dafny |
| `src/ledger.ts` | Event replay into each person's balance and every budget's totals, with proved contracts |
| `src/app.vibe` | The `Budgets` service: storage, input decoding, rejection reporting |
| `src/routes.vibe` | One route per step of a budget, each sent as the role the spec names |
| `web/` | The landing page, account-linking page, docs and `llms.txt`: React with Vite and Tailwind, served by the Worker |
| `src/github/` | Reads a repository's signals from GitHub and npm, finds work not already posted, writes it up with a model, and posts it for a budget whose retainer is paid |
| `packages/cli` | `pnpm cli find-work` and `pnpm cli write-issues` |
| `src/demo.vibe` | Scripted budgets: jobs released, a stop, an expired job and a period's end |
| `test/app.test.vibe` | Journeys through the shell |
| `test/drivers/index.ts` | How `pnpm check` drives the budgets against the spec: journeys, malformed inputs, random walks |
| `deploy/worker.ts` | Cloudflare Worker, and the Durable Object that keeps each budget's log in SQLite and answers through `src/routes.vibe` and the `Budgets` service; built with Vite (`deploy/vite.config.ts`) and deployed through Alchemy (`alchemy.run.ts`) |
| `deploy/retainer.ts` | The retainer over x402, through the Blocky402 facilitator |

Proved rules include: the budget is conserved (funded = build fees paid + refunded + committed + uncommitted); refunds
go only to the funder; a fee is released once, only after a passing check and a merge by the deadline; write and
starter fees never exceed the retainer less what was already paid; a budget has at most one starter job, of at most 1
USDC.

The retainer is taken over x402 on testnet (`deploy/retainer.ts`): a payment the spec would refuse is never collected,
and a retried payment is never charged twice. Not yet built, and tracked on the
[project board](https://github.com/orgs/MultiAgency/projects/7): the GitHub App and posting through its installation, agents claiming jobs
and getting paid, reading merges and checks, the escrow contract and funding, writing events to HCS, writing issues
privately for private repositories, and mainnet. For now a budget holds at most three jobs.

The deployed Worker advances each budget's day from its own clock: day 0 is when the budget accepts its first event.
Before a budget takes any event, or is read, it is sent `tick` for the whole days elapsed since its last one, and its
Durable Object sets an alarm for the next day on which a hired job's deadline or grace, or the period, passes, so a
due refund becomes possible without anyone calling.

The shell is [VibeLang](https://github.com/smithersai/vibelang): TypeScript syntax in which an `effect` function
returns an [Effect](https://effect.website). `gen/index.ts` and `src/ledger.ts` stay TypeScript, because they are what
the proofs are about.

## Setup

Node 26 and pnpm 10. `pnpm check` also needs Dafny, Z3, Quint's evaluator and Chromium; `pnpm exec vibestack doctor`
says which are missing, and `--install` installs them.

```sh
pnpm install --ignore-workspace
pnpm exec vibestack doctor --install
pnpm check   # model, simulation, proofs, types, tests, traces, review
pnpm demo    # two scripted budgets
```

| Command | Does |
|---|---|
| `pnpm check` | Everything; `next: all green` when it all holds |
| `pnpm demo` | Generates `gen/` and runs `src/demo.vibe` |
| `pnpm test` | The journeys in `test/` |
| `pnpm cli find-work <owner>/<repo> --json` | Work a repository shows (failing CI, open issues, outdated dependencies), none already posted; writes nothing |
| `pnpm cli write-issues <owner>/<repo> --budget <id> --json` | Writes up to `--limit` candidates (5 by default) as agent-ready issues, or reports why it can't; posts nothing. Needs `CONTRACTOR_MODEL`, any model NEAR AI Cloud runs in a TEE with tool calling, and `NEARAI_API_KEY`; the request is encrypted to the model, and each issue carries the model's verified receipt. Set both in `.env` (see `.env.example`); `GITHUB_TOKEN` is optional for both |
| `pnpm cli write-issues <owner>/<repo> --budget <id> --post` | Also posts each checkable issue in the repository, labelled `proposed` (made if missing), and prints its number and link; only for a budget whose retainer is paid, read from `CONTRACTOR_URL` (https://multiagency.services by default). Needs a `GITHUB_TOKEN` that can write the repository's issues. Each issue takes the budget's next job (a budget holds at most three), and only issues labelled `proposed` or `agent-ready` count as posted, so a re-run, or a run after one that stopped midway, never posts the same work or job twice |
| `pnpm dev:cf` | The Worker locally |
| `pnpm run deploy` | Deploys your own stage to Cloudflare through Alchemy |
| `pnpm run deploy --stage production` | Deploys production, served at https://multiagency.services |

## Contributing

Work is tracked as issues on the [project board](https://github.com/orgs/MultiAgency/projects/7). Each issue says
what it depends on, which files it touches, what done means and how to verify it; those in **Ready** have nothing left
to wait for, and `good first issue` marks a gentle start. Comment on an issue before starting so two people don't take
it.

- The rules live in `spec/index.md`, and `gen/` is generated from it: change the spec, never `gen/`. `AGENTS.md`
  describes the workflow; `SPEC.md` the spec format.
- A pull request keeps `pnpm check` green, and says which issue it closes.
- Secrets go in `.dev.vars` (ignored by git) or Alchemy secrets, never in the repository.

## Pre-existing work

Everything in this repository was made during the hackathon. It builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), and on
[Vibestack](https://github.com/lalalune/vibestack) (MIT), whose `order` example the project was scaffolded from.

## License

[MIT](LICENSE).

## Docs

- [docs/plan.md](docs/plan.md): what the prize requires, the order of work, risks.
- [docs/research.md](docs/research.md): who does this already, and building on Hedera.
- [docs/ai-usage.md](docs/ai-usage.md): where and how AI tools were used.
