# AI usage

The hackathon rules require documenting where and how AI tools were used. Planning artifacts live in `docs/` and are
part of the submission.

**Tools:** AI coding agents.

All code is written with AI coding agents under the team's direction. The team owns it, decides what is built and how, sets
the rules it follows, and reviews and approves every change.

| Date | What | AI role | Human role |
|---|---|---|---|
| 2026-12-02 – 12-03 | Research: the submission rules, the agentic.market catalog, Hedera's x402 sellers and price sources, the Hedera SDK in a local Worker (`docs/research.md`) | Read repositories and pages, wrote throwaway scripts and a test Worker outside the repo, queried the sources, drafted and verified the findings | Chose what to investigate; reviewed the conclusions |
| 2026-12-03 | Product and plan (`README.md`, `docs/plan.md`) | Evaluated the strategy against the prize, laid out options and their risks when asked, and drafted both files to the decisions made | Set the product: an agent that finds the work in a repository itself, so the customer gives nothing but the repository; the agency keeps what the customer pays and hires independent agents and agencies to do the work; work is accepted when it passes the issue's check and the owner merges it; owners connect by a GitHub link or app; our own repository is the first test. Chose the prize, the name and the deadline; reviewed the drafts and sent them back with changes |
| 2026-12-03 | Build: the x402 paywall on Hedera, `/price` and a `/jobs` route on a testnet Worker, the HCS ledger, the payment journal, and a buyer guide (`src/`, `test/`, `scripts/`, `docs/buyers.md`) | Wrote and tested the code, deployed it, made paid test calls on Hedera testnet, reviewed another x402 facilitator for lessons, and removed `/jobs` once the product changed | Chose what to build and the job defaults; set the engineering rules the code follows (verify before claiming, reproduce before fixing, no dead code, shared paths over duplication); funded the testnet account; approved creating the test issue |
