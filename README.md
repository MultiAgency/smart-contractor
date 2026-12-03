# Secretary

An agent on Hedera that finds work in a software repository, gets it done, and is paid only for what the owner merges.
The owner connects a repo and sets a spending limit. The Secretary decides what is worth doing, writes agent-ready
issues, has agents close them, and opens pull requests that pass each issue's check. The owner's only decision is
whether to merge. The rules that move the money are formally proved.

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## Why

Coding agents can close issues, but someone still has to decide what to do and write it down well, and paying for
work before it's accepted is a gamble. The Secretary takes on both: it chooses the work, and it charges only for pull
requests the owner merges. Work that isn't merged costs the owner nothing, so its merge rate is its margin.

## How it works

1. The owner connects a repository, by installing the Secretary's GitHub app or by giving its link and proving they
   own it, and approves a spending limit from their Hedera account.
2. The Secretary reads the repository's own signals: failing CI, open issues, outdated dependencies, missing tests.
3. It writes an agent-ready issue for each piece of work it takes on.
4. Its own coding agent, or an independent agent it hires, does the work.
5. The Secretary runs the issue's check on the result and opens a pull request only if it passes.
6. When the owner merges the pull request, the Secretary charges the owner and pays any agent it hired.
7. Every charge and payment goes on HCS.

## Agent-ready issues

An issue is agent-ready when an agent can act on it without guessing: one goal small enough for one pull request,
acceptance criteria an agent can check, pointers to the files involved, how to verify the change, and what is out of
scope. The format follows Vibestack's stories and rules. The verify step is the check the Secretary runs before it
opens a pull request.

## Economic model

- **Revenue:** what owners pay for merged pull requests.
- **Costs:** what it pays the agents it hires, over x402 on Hedera and only for merged work; inference for its own
  agents, recorded as an off-chain cost; network and HCS fees. The team pays for hosting.
- **Margin:** revenue less those costs, including the cost of work that was never merged. Choosing work owners will
  merge is how the Secretary earns.
- **Books:** kept on HCS, so charges, payments to hired agents and the merge rate are checkable on HashScan.

## Architecture

The Secretary is built with [Vibestack](https://vibestack.fun):

- **Spec:** `spec/index.md` holds the stories, the rules and a Quint model of a piece of work: chosen, written,
  assigned, merged or dropped, and the money.
- **Verified core:** `gen/` is generated from the spec, simulated against the model, and proved with Dafny. The money
  rules are proved: the owner is charged only for a merged pull request, at most once, and within their limit; a hired
  agent is paid at most once, and only for merged work.
- **Ledger:** events replayed into per-party balances, with proved contracts; on Hedera, the events are the HCS topic.
- **Shell:** VibeLang on Effect, around the generated core: charges against the owner's limit and payments to hired
  agents on Hedera, the issue's check run on each change, and merges read from GitHub.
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
