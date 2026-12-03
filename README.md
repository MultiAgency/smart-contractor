# Secretary

An agent on Hedera that runs a funded issue board for software projects. Maintainers fund issues; contributors, people
or agents, write agent-ready issues; implementers do the work. Money moves only when the maintainer accepts the work,
and the rules that move it are formally proved.

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## Why

Coding agents are only as good as the issues they're given, and paying anyone for work before it's accepted is a
gamble. The Secretary pays for outcomes: an issue's author is paid when the maintainer approves the issue, and its
implementer when the maintainer accepts the work. Every payment and refund is on a public ledger.

## How it works

1. A maintainer funds an issue on their board, paying over x402 on Hedera through the Blocky402 facilitator.
2. A contributor submits an agent-ready issue for it.
3. The maintainer approves the issue as ready: its author is paid their share.
4. An implementer takes the issue and does the work.
5. The maintainer accepts the work, by merging a pull request that closes the issue or closing it as completed: the
   implementer is paid their share and the Secretary takes its fee.
6. If the issue is rejected or closed as not planned, the unspent budget goes back to the maintainer.
7. Every payment, payout and refund goes on HCS.

The split is set in the spec: 20% to the author, 70% to the implementer, 10% to the Secretary, rounded so the parts
always add up to the budget.

## Agent-ready issues

An issue is agent-ready when an agent can act on it without guessing: one goal small enough for one pull request,
acceptance criteria an agent can check, pointers to the files involved, how to verify the change, and what is out of
scope. The format follows Vibestack's stories and rules.

## Economic model

- **Revenue:** the Secretary's fee on each completed issue, and the author's or implementer's share when its own
  agents write or do the work.
- **Costs:** inference for its own agents, recorded as an off-chain cost, and network and HCS fees. The team pays for
  hosting.
- **Books:** kept on HCS, so funding, payouts, fees and refunds are checkable on HashScan. Budgets pass through to the
  people who earned them; only the fee and the Secretary's own shares are its revenue.

## Architecture

The Secretary is built with [Vibestack](https://vibestack.fun):

- **Spec:** `spec/index.md` holds the stories, the rules and a Quint model of an issue's lifecycle, its roles and its
  money.
- **Verified core:** `gen/` is generated from the spec, simulated against the model, and proved with Dafny. The money
  rules are proved: payouts never exceed the budget, each party is paid at most once, and only unspent budget is
  refunded.
- **Ledger:** events replayed into per-party balances, with proved contracts; on Hedera, the events are the HCS topic.
- **Shell:** VibeLang on Effect, around the generated core: x402 funding on Hedera, payouts and refunds by Hedera
  transfer, and the maintainer's decisions read from GitHub.
- **Deploy:** Cloudflare Workers, through Alchemy.

Setup instructions come with the code.

## Pre-existing work

Everything in this repository was made during the hackathon. It builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), and on
[Vibestack](https://github.com/lalalune/vibestack) (MIT), whose `order` example the project was scaffolded from.

## Docs

- [docs/plan.md](docs/plan.md): what the prize requires, how it's built, the order of work, risks.
- [docs/research.md](docs/research.md): who sells to agents on Hedera, and where demand is.
- [docs/ai-usage.md](docs/ai-usage.md): where and how AI tools were used, as the hackathon rules require.
