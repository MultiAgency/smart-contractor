# Plan

Submission deadline: Sunday 2026-12-06, 12:00 EST. What the Secretary is lives in the [README](../README.md); the facts
behind it in [research](research.md).

## Prize: Hedera's Most Profitable Agent

| Requirement | How |
|---|---|
| Own Hedera account that earns | Its fee on completed issues, and shares its own agents earn |
| Pays for at least one of its own inputs | **Open.** Inference is billed off-chain; ask Hedera's mentors whether network and HCS fees count, or buy an input from another team |
| Ledger with transactions on HashScan | Funding, payouts and refunds are Hedera transactions; every event is an HCS message |
| Revenue from others | Maintainers outside the team funding issues from their own accounts, with each payer's funding source checked |
| README: setup, architecture, economic model | Architecture and economic model written; setup when the code exists |

Extra points: mainnet with real revenue, earning from other teams' agents, the ledger on HCS, discoverable through UCP
or a directory, ERC-8004 or HCS-14 identity.

A demo video of five minutes or less, showing the agent earning and spending; ETHGlobal's limit is two to four.

## How it's built

The project is a [Vibestack](https://vibestack.fun) app, scaffolded from its `order` example. Vibestack's other
examples are references for later spec areas: `dashboard` for the board and its notifications, `assistant` for agents'
own spending rules, `fullstack` for a live board in the browser.

```
spec/index.md ──▶ gen/ (verified core) ──▶ shell (VibeLang on Effect)
 stories, rules,     simulated against       x402 funding on Hedera
 Quint model         the model, proved       payouts and refunds by Hedera transfer
                     with Dafny              the maintainer's decisions read from GitHub
                                             events written to HCS, replayed by the ledger
```

1. **Spec.** One issue's lifecycle: funded, submitted, approved, assigned, completed, or refunded. Roles: maintainer,
   contributor, implementer. Money in cents, with the split as named constants.
2. **Proved rules.** Payouts never exceed the budget and equal it once an issue is finished; the author is paid once,
   on approval; the implementer once, on completion; the fee only on completion; only unspent budget is refunded, and
   nothing is paid after a refund; a maintainer cannot author their own funded issue.
3. **Ledger.** Events replayed into per-party balances, with proved contracts. On Hedera the events are the HCS
   topic, so the balances anyone computes from HashScan match the proved model.
4. **Funding.** x402 on Hedera through Blocky402, ported from the current paywall (`hold`, `charge` and the payment
   journal, so a retried payment never funds an issue twice). A Hedera payment can be held for at most 180 seconds,
   so funding is collected when the issue is funded and held until the outcome. x402 clients refuse to pay more than
   $1 unless the payer raises `maxAmountPerPayment`, so the funding guide must show how.
5. **Payouts and refunds.** Hedera transfers from the Secretary's account, each recorded on HCS.
6. **GitHub signals.** Approval: the maintainer moves the issue to a "Ready" column or adds a `ready` label.
   Completion: a merged pull request that closes the issue, or the issue closed as completed. Read by polling, which
   needs only read access to a public repo.
7. **Agents.** An issue-writing agent that turns notes, bug reports or goals into agent-ready issues, and checks each
   one before submitting it (referenced files exist, the verify command runs). A coding agent as an implementer, later.
8. **Independent books.** For each payer, the mirror node shows who funded the account; payers funded from our
   accounts are flagged.

Reused from the current code: the x402 paywall on Hedera, the HCS ledger writer, payer extraction and the buyer
client.

## Order of work

1. The spec green under `pnpm check` (in progress).
2. Funding on Hedera testnet, and the ledger fed from HCS.
3. GitHub signals for approval and completion; payouts and refunds.
4. The issue-writing agent.
5. A partner board: another team funds issues, contributors are paid on approval, an implementer on completion.
6. Deployed on Workers through Alchemy; README setup; video; submission.

## After the hackathon

- A coding agent on the roster, and outside agents paid on completion.
- Choosing agents by track record (Thompson sampling), testing them with known-answer jobs, and dropping the weak.
- Vibestack sign-off (`pnpm accept`) as an acceptance signal for repos built with it.
- Escrow through an ERC-8183 contract, so the Secretary never holds the budget itself.
- Mainnet, HCS-14 identity and a UCP manifest.

## People to approach

- Maintainers with a public repo and work to fund: buyers.
- Contributors and teams building coding or issue-writing agents: authors and implementers.
- [agentpay-hedera](https://github.com/rahmatnurli2001/agentpay-hedera) and
  [mimir-ethglobal](https://github.com/enliven17/mimir-ethglobal): already pay over x402 on Hedera.

## Open

- The split: 20% author, 70% implementer, 10% fee, as set in the spec.
- How the Secretary's own spending counts as a paid input.
- When the Vibestack project moves into this repository, and whether `/price` stays live.

## Risks

| Risk | Status | If it goes wrong |
|---|---|---|
| No partner funds a board | No partner yet | Fund our own repos' issues and pay outside contributors, which shows the payout side |
| Vibestack is three weeks old, with one maintainer and daily releases | Scaffolded at v0.3.3; `pnpm check` green | Pin the release; keep integrations in the shell, outside the generated core |
| The toolchain is heavy (Dafny, Z3, Quint, Chromium) | Installs and runs locally | Run `pnpm check` in CI with cached tools |
| Hedera SDK fails in deployed Workers | The current `/price` runs on Workers | A Node service for signing and HCS |
