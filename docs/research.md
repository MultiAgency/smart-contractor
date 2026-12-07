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
  (testnet, last seen March). None of these choose the work themselves.

## How maintainers receive AI pull requests

Maintainers are closing outside pull requests they did not ask for. Godot's maintainers call AI-generated submissions
draining ([The Register](https://www.theregister.com/2026/02/18/godot_maintainers_struggle_with_draining/)); Ghostty
and tldraw are reported to have restricted or auto-closed outside pull requests; GitHub added settings to turn pull
requests off, limit them to collaborators, or cap open pull requests from outside contributors
([The Register](https://www.theregister.com/2026/02/03/github_kill_switch_pull_requests_ai/)). One developer reports
30% of 238 pull requests sent by an agent across 50 repositories were merged: a single anecdote, not a benchmark.

What this means: the Contractor works only on a customer's own repository, starts from work the repository already
asks for, and keeps pull requests small.

## Choosing the chain

- **x402 sellers are on Base.** agentic.market: 4 of 4,966 services accept Hedera, all alongside Base. Blocky402's
  discovery list for Hedera: 4 testnet resources, all demos or `localhost`, and 2 mainnet.
- Every piece the Contractor needs is plain EVM: an EIP-3009 authorization for the retainer over x402, the client
  account and the ERC-8183 kernel, an allowance for write and starter fees, and the books as contract events. None
  needs a chain's own SDK, a mirror node, or an account associated with a token before it can be paid.
- USDC is `0x036CbD53842c5426634e7929541eC2318f3dCF7e` on Base Sepolia and `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
  on Base, 6 decimals; its EIP-712 domain is named `USDC` on Base Sepolia and `USD Coin` on Base, version `2`.

## Vibestack

- `vibestack` 0.3.3 is published from [lalalune/vibestack](https://github.com/lalalune/vibestack); its shell language,
  VibeLang 0.0.13, from [smithersai/vibelang](https://github.com/smithersai/vibelang).
