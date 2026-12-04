# AI usage

The hackathon rules require documenting where and how AI tools were used. Planning artifacts live in `docs/` and are
part of the submission.

**Tools:** AI coding agents.

All code is written with AI coding agents under the team's direction. The team owns it, decides what is built and how, sets
the rules it follows, and reviews and approves every change.

| Date | What | AI role | Human role |
|---|---|---|---|
| 2026-12-02 – 12-03 | Research: the submission rules, the agentic.market catalog, Hedera's x402 sellers, the Hedera SDK in a Worker, earlier pay-on-merge services (`docs/research.md`) | Read repositories and pages, wrote throwaway scripts outside the repo, drafted and verified the findings | Chose what to investigate; reviewed the conclusions |
| 2026-12-03 | Product and plan (`README.md`, `docs/plan.md`) | Evaluated the strategy against the prize, laid out options and their risks when asked, and drafted both files to the decisions made | Set the product: an agency on Hedera that finds the work in a customer's repository, writes agent-ready issues and hires agents to build them; a retainer over x402 as revenue; a work budget in an escrow contract, refunded only to its funder; agents paid at cost only for what the customer merges; write jobs paid from MultiAgency's own account. Chose the prize, the name, the vocabulary and the deadline; reviewed the drafts and sent them back with changes |
| 2026-12-03 | Hedera building blocks: an x402 paywall through Blocky402, payouts that never pay twice, the HCS ledger writer, tested on a testnet Worker (commit `858d9ea`) | Wrote and tested the code, deployed it, made paid test calls on Hedera testnet | Chose what to build; set the engineering rules the code follows (verify before claiming, reproduce before fixing, no dead code, shared paths over duplication); funded the testnet account |
| 2026-12-03 | The proved core: the spec, model, shell, ledger and Worker (`spec/`, `src/`, `test/`, `deploy/`, `alchemy.run.ts`), scaffolded from Vibestack's `order` example | Wrote the spec and the code around the generated core, got the proofs through, ran `pnpm check` until green, and drafted the agent-ready issues on the board | Set the money rules and the escrow design; reviewed the rules and the issues |
| 2026-12-04 | The retainer over x402 (#30), the custom domain and production stage (#31), the wallet signing fix and dependency patches (#32); review and merge of the team's pull requests (#26–#29, #27); the first testnet payment through the live page | Wrote and tested the code, found and reproduced bugs before fixing them (a payment reusable across budgets; the wallet signing bytes the SDK never submits), resolved merge conflicts, reviewed each pull request, drafted and consolidated the issues on the board | Decided the testnet-first retainer of 8 USDC a week, the domain, consolidating the board, and fixing teammates' pull requests rather than sending them back; merged every pull request; made the first payment with HashPack |
