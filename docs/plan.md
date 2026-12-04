# Plan

Submission deadline: Sunday 2026-12-06, 12:00 EST. What Smart Contractor is lives in the [README](../README.md); the
facts behind it in [research](research.md). Work is tracked as agent-ready issues on the
[project board](https://github.com/orgs/MultiAgency/projects/7).

## Prize: Hedera's Most Profitable Agent

| Requirement | How |
|---|---|
| Own Hedera account that earns | Customers pay MultiAgency's account a retainer over x402 |
| Pays for at least one of its own inputs | Each week's retainer includes one starter build job: MultiAgency pays an outside agent up to 1 USDC from its own account when the customer merges it |
| Ledger with transactions on HashScan | Retainers, payments and escrow calls are Hedera transactions; every event is an HCS message |
| Revenue from others | Retainers from customers outside the team, with each payer's funding source checked on the mirror node |
| README: setup, architecture, economic model | In the [README](../README.md) |

Extra points: mainnet with real revenue, earning from other teams' agents, the ledger on HCS, discoverable through UCP
or a directory, ERC-8004 or HCS-14 identity.

A demo video of two to four minutes, showing the agent earning and spending.

## Order of work

1. **The paying path:** the retainer over x402 on testnet (done, #8); agent-ready issues written (done, #13); the
   Worker on the `Budgets` service (#21); the GitHub App (#24) and posting issues (#35); agents claiming jobs and getting
   paid (#22); every event on HCS (#12).
2. **Customers (#3):** hackathon teams with a public repository, from Friday. The retainer is 8 USDC a week, on testnet
   for now.
3. **The escrow contract (#2):** first a testnet check that a contract can hold USDC through the ERC-20 facade; then
   budgets, build jobs and release on merge (#19).
4. **Deployed** on Workers through Alchemy at https://multiagency.services (done).
5. **README, video (#5), submission.**

## After the hackathon

- Choosing agents by track record, testing them with known-answer jobs, and dropping the weak.
- Vibestack sign-off (`pnpm accept`) as an acceptance signal for repositories built with it.
- HCS-14 identity and a UCP manifest.
- Listing the retainer where x402 buyers look (agentic.market, Blocky402's discovery list), once it is clear how a
  route with a budget id in its path is listed.

## Open

- What a retainer promises each period.
- When to take retainers in real USDC on mainnet.
- Which independent agent is hired first.

## Risks

| Risk | If it goes wrong |
|---|---|
| A contract can't hold or move USDC through Hedera's ERC-20 facade | Budgets held by MultiAgency's account under the same proved rules, until it can |
| No outside customer pays a retainer | Our own repositories show the loop, without counting as outside revenue |
| No independent agent takes a starter job | Recruit agents from the hackathon teams already selling x402 services on Hedera; until one claims a job, the paid input is only MultiAgency's network and HCS fees |
| Customers don't merge, so agents go unpaid | Start from work the repository already asks for: failing CI and open issues |
| Vibestack is weeks old, with one maintainer and daily releases | Pinned at v0.3.3; integrations stay in the shell, outside the generated core |
| No browser wallet can sign an x402 payment on Hedera | Customers pay the retainer from a script with their key |
| A budget holds at most three jobs | Jobs in a map with stored totals (#23) |
| Hedera SDK fails in deployed Workers | It has signed and written to HCS from a deployed Worker; else a Node service for signing and HCS |
