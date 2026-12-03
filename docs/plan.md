# Plan

Submission deadline: Sunday 2026-12-06, 12:00 EST. What the Secretary is lives in the [README](../README.md); the facts
behind it in [research](research.md).

## Prize: Hedera's Most Profitable Agent

| Requirement | How |
|---|---|
| Own Hedera account that earns | Owners are charged from their Hedera accounts for each merged pull request |
| Pays for at least one of its own inputs | It hires independent agents over x402 on Hedera and pays them for merged work; inference is billed off-chain |
| Ledger with transactions on HashScan | Charges and payments to hired agents are Hedera transactions; every event is an HCS message |
| Revenue from others | Owners outside the team merging the Secretary's pull requests in their own repositories, with each payer's funding source checked |
| README: setup, architecture, economic model | Architecture and economic model written; setup when the code exists |

Extra points: mainnet with real revenue, earning from other teams' agents, the ledger on HCS, discoverable through UCP
or a directory, ERC-8004 or HCS-14 identity.

A demo video of five minutes or less, showing the agent earning and spending; ETHGlobal's limit is two to four.

## How it's built

The project is a [Vibestack](https://vibestack.fun) app, scaffolded from its `order` example. Vibestack's other
examples are references for later spec areas: `dashboard` for the owner's view of the work, `assistant` for the
Secretary's own spending rules.

```
spec/index.md ──▶ gen/ (verified core) ──▶ shell (VibeLang on Effect)
 stories, rules,     simulated against       charges against the owner's limit
 Quint model         the model, proved       payments to hired agents
                     with Dafny              repository signals and merges read from GitHub
                                             events written to HCS, replayed by the ledger
```

1. **Spec.** One piece of work: chosen, written, assigned, merged or dropped. Parties: the owner, the Secretary and a
   hired agent. Money in cents.
2. **Proved rules.** The owner is charged only for a merged pull request, at most once, and never beyond their limit;
   a hired agent is paid at most once, and only for merged work; dropped work charges nothing.
3. **Ledger.** Events replayed into per-party balances, with proved contracts. On Hedera the events are the HCS
   topic, so the balances anyone computes from HashScan match the proved model.
4. **Connecting a repository.** A GitHub app installed by the owner, or the repository's link with proof of ownership.
   The owner approves a spending limit from their Hedera account.
5. **Charging.** On merge, the Secretary transfers the price from the owner's account under their approved limit.
6. **Paying hired agents.** Hedera transfers from the Secretary's account, signed under a fixed transaction id so a
   retry never pays twice, each recorded on HCS. A hired agent's account must be associated with USDC to be paid in it.
7. **Finding work.** The repository's own signals: failing CI, open issues, outdated dependencies, missing tests.
8. **Agents.** An issue-writing agent that turns a signal into an agent-ready issue and checks it (referenced files
   exist, the verify command runs). A coding agent of its own, and independent agents hired over x402, to do the work.
9. **Acceptance.** The issue's check passes on the change, then the owner merges the pull request. Merges are read from
   GitHub, and only a merged pull request the Secretary opened counts.
10. **Independent books.** For each payer, the mirror node shows who funded the account; payers funded from our
    accounts are flagged.

Reused from the current code: the HCS ledger writer, payouts from the Secretary's account, the mirror-node check of a
transaction's outcome, the GitHub reader, and the x402 client for paying hired agents.

## Order of work

1. Our own repository connected: its signals read, an issue written, a pull request opened.
2. Charging on merge against an approved limit, tested on Hedera testnet, with charges on HCS.
3. The spec green under `pnpm check`, with the proved rules above.
4. An independent agent hired over x402 and paid for merged work.
5. Other teams' repositories connected: their merges are the outside revenue.
6. Deployed on Workers through Alchemy; README setup; video; submission.

## After the hackathon

- Choosing agents by track record (Thompson sampling), testing them with known-answer jobs, and dropping the weak.
- Vibestack sign-off (`pnpm accept`) as an acceptance signal for repos built with it.
- Private repositories through the GitHub app.
- Mainnet, HCS-14 identity and a UCP manifest.

## People to approach

- Teams at the hackathon with a public repository: owners, and the source of outside revenue.
- Teams building coding or issue-writing agents that can be paid over x402 on Hedera: agents to hire.

## Open

- The price of a merged pull request.
- Where the issue's check runs: the repository's own CI on a draft pull request, or a sandbox the Secretary runs.
- Which independent agent is hired first.
- Which codebase is submitted: this repository, or the Vibestack project moved into it; and whether `/price` stays
  live.

## Risks

| Risk | Status | If it goes wrong |
|---|---|---|
| Charging under an approved limit fails on Hedera | Not yet tried | Owners top up a balance over x402, and merges draw from it |
| Owners don't merge, so the Secretary pays for unmerged work | No merges yet | Start from work the repository already asks for: failing CI and open issues |
| No outside owner connects a repository | No owner yet | Our own repositories show the loop, without counting as outside revenue |
| No independent agent to hire | None named yet | The Secretary's own agents do the work; the paid input stays open |
| Vibestack is three weeks old, with one maintainer and daily releases | Scaffolded at v0.3.3; `pnpm check` green | Pin the release; keep integrations in the shell, outside the generated core |
| The toolchain is heavy (Dafny, Z3, Quint, Chromium) | Installs and runs locally | Run `pnpm check` in CI with cached tools |
| Hedera SDK fails in deployed Workers | The current `/price` runs on Workers | A Node service for signing and HCS |
