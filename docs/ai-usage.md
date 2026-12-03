# AI usage

The hackathon rules require documenting where and how AI tools were used. Planning artifacts live in `docs/` and are
part of the submission.

**Tool:** Claude Code (model `claude-opus-5-5`).

| Date | What | AI role | Human role |
|---|---|---|---|
| 2026-12-02 – 12-03 | Research: the submission rules, the agentic.market catalog, Hedera's x402 sellers and price sources, the Hedera SDK in a local Worker (`docs/research.md`) | Read repositories and pages, wrote throwaway scripts and a test Worker outside the repo, queried the sources, drafted and verified the findings | Chose what to investigate; reviewed the conclusions |
| 2026-12-03 | Product and plan (`README.md`, `docs/plan.md`) | Proposed the product shape and prize strategy, drafted both files | Supplied the prize briefs; chose the product, the name and the deadline |
| 2026-12-03 | Build: the x402 paywall on Hedera, `/price` and a `/jobs` route on a testnet Worker, the HCS ledger, the payment journal, and a buyer guide (`src/`, `test/`, `scripts/`, `docs/buyers.md`) | Wrote and tested the code, deployed it, made paid test calls on Hedera testnet, reviewed another x402 facilitator for lessons, and removed `/jobs` once the product changed | Funded the testnet account; chose what to build and the job defaults, then moved the product to the issue board; approved creating the test issue |
