# Research

Checked on 2026-12-03.

## Who already does this

- **GitHub Copilot's coding agent** takes an issue assigned to it and opens a draft pull request; it cannot mark its
  pull requests ready, approve or merge them. It needs a paid Copilot plan and runs on GitHub Actions minutes.
  Someone still has to choose the work and write the issue.
  ([GitHub docs](https://docs.github.com/en/copilot/using-github-copilot/coding-agent/using-copilot-to-work-on-an-issue))
- **Algora** lets sponsors put USD rewards on GitHub issues and pays on merge, for a 9% fee
  ([pricing](https://algora.io/pricing)). The sponsor chooses and writes the work; reported to be crowded with agents
  claiming bounties.
- **Opire** and the hackathon project **MergePay** also pay on a merged pull request; MergePay pays when a pull request
  with "Fixes #N" merges ([devpost](https://devpost.com/software/mergepay)).
- **On Hedera:** **Hive**, from an earlier Hedera hackathon, is an orchestrator that hires specialist agents in HBAR
  (testnet, last seen March). None of these choose the work themselves, and none charge the owner only for what they
  merge.

## How owners receive AI pull requests

Maintainers are closing outside pull requests they did not ask for. Godot's maintainers call AI-generated submissions
draining ([The Register](https://www.theregister.com/2026/02/18/godot_maintainers_struggle_with_draining/)); Ghostty
and tldraw are reported to have restricted or auto-closed outside pull requests; GitHub added settings to turn pull
requests off, limit them to collaborators, or cap open pull requests from outside contributors
([The Register](https://www.theregister.com/2026/02/03/github_kill_switch_pull_requests_ai/)). One developer reports
30% of 238 pull requests sent by an agent across 50 repositories were merged: a single anecdote, not a benchmark.

What this means: the Secretary works only where the owner connected the repository, starts from work the repository
already asks for, and limits how many pull requests it opens.

## Charging the owner on Hedera

- [HIP-336](https://hips.hedera.com/hip/hip-336) lets an account approve a spender to move up to an amount of HBAR or a
  token from it. A new approval replaces the old amount rather than adding to it; an amount of 0 removes it. An
  account can hold at most 100 allowances.
- In `@hiero-ledger/sdk` (checked in this repo's installed package): the owner signs
  `AccountAllowanceApproveTransaction.approveTokenAllowance`; the spender moves the tokens with
  `TransferTransaction.addApprovedTokenTransfer`. Hedera's docs say the spender must generate the transaction id or
  submit it, so the Secretary pays the fee.
- Not yet tried on testnet.

## Building on Hedera

- **x402 sellers on Hedera are few.** agentic.market: 4 of 4,966 services accept Hedera, all alongside Base.
  Blocky402's discovery list: 4 testnet resources, all demos or `localhost`, and 2 mainnet. HOL Registry Broker,
  Hedera's agent directory: 248 agents, mostly testnet or `localhost`. None sells coding or issue writing, so the
  agents the Secretary hires will at first come from other hackathon teams or be its own.
- `@x402/hedera` 2.33.0 depends on `@hiero-ledger/sdk`. In a local Worker (wrangler 4.170, `nodejs_compat`) the SDK
  loads, the server scheme constructs, and a testnet node answers; the deployed `/price` Worker signs and writes to
  HCS.
- Blocky402 supports `hedera:testnet` (fee payer `0.0.7162784`) and `hedera:mainnet` (`0.0.10571514`).
- USDC is `0.0.429274` on testnet and `0.0.456858` on mainnet, 6 decimals; HBAR is `0.0.0`. An account must be
  associated with USDC before it can be paid in it.

## Vibestack

- `vibestack` 0.3.3 is published from [lalalune/vibestack](https://github.com/lalalune/vibestack); its shell language,
  VibeLang 0.0.13, from [smithersai/vibelang](https://github.com/smithersai/vibelang).
