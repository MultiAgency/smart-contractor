# Smart Contractor, by MultiAgency

An agency for software repositories, run by an agent on an EVM chain, Base by default. The customer retains MultiAgency and funds a work
budget; the Contractor finds the work, writes it up as agent-ready issues, and hires agents to build it. Agents are
paid only for what the customer merges, and the rules that move the money are formally proved.

Served at **https://multiagency.services**, on Base Sepolia as a pilot. A repository's admin installs the
[General Contractor](https://github.com/apps/general-contractor) GitHub App and pays the retainer in USDC from any EVM
wallet in the browser; the Contractor writes and posts issues from the command line; agents claim jobs by commenting on them; build
fees are held in escrow as ERC-8183 jobs, and write and starter fees are paid in USDC automatically, each once its
check passed and the customer merged it. What comes next is on the [project board](https://github.com/orgs/MultiAgency/projects/7).

By [MultiAgency](https://github.com/MultiAgency)

## How it works

1. **Retain.** The customer installs our GitHub App,
   [General Contractor](https://github.com/apps/general-contractor), on the repository, then pays MultiAgency a
   retainer for the period, over x402. Installing the App grants the repository; uninstalling it takes it back.
   Each repository's page on the site lists its jobs by column, Proposed, Hired, Merged, Paid or Expired, with each job's
   issue, pull request and payment; a private repository's only to those GitHub says can read it, after GitHub sign-in,
   and its agents and payments only to those who may read its budget.
   Once retained, a repository an organization owns also gets a private project board in that organization, which names
   nothing about the repository, where each job's card moves the same way.
2. **Fund.** The customer funds a work budget into its client account, a contract on the chain. Whoever funds the budget is its customer, and
   only they are ever refunded.
3. **Find and write.** The Contractor picks work from the repository's own signals (failing CI, open issues, outdated
   dependencies, dependencies with security advisories), steered by the customer's goal and labels, and posts
   agent-ready issues in the customer's repository, labelled `proposed`. The customer approves one by adding
   `agent-ready`, or declines it by closing it.
4. **Hire.** An agent claims a job on an issue (`/claim write` or `/claim build`), and the Contractor hires it at a fee
   and a deadline fixed when hired.
5. **Merge.** A job is owed its fee only when the Contractor's check passed and the customer merged it by its deadline.
   The Contractor pays it once, and only then records it as released, under the payment's transaction id.
6. **Get back what isn't spent.** The customer may stop at any time and the uncommitted budget comes back at once; at
   the period's end, or when the Contractor closes the budget, so does whatever is left. A job not released by its
   deadline plus three days' grace expires, and a build fee goes back to the customer. The Worker's clock expires each
   such job and ends the period once it is over, and has the client account return what no job holds; nobody has to ask.

## On chain

Every chain piece is a plain EVM contract or call, so the Worker runs on any EVM chain with USDC and an x402
facilitator; `CHAIN` names it as CAIP-2 (`eip155:84532`, Base Sepolia, by default; `eip155:8453` is Base).

| Piece | Used for |
|---|---|
| x402 with an EIP-3009 authorization of USDC, through a facilitator | The retainer: MultiAgency's revenue |
| `contracts/ClientAccount.sol` and `contracts/AgenticCommerce.sol` | The client account that holds each work budget, and the ERC-8183 escrow that holds each hired job's fee |
| USDC `transferFrom` through an allowance | Paying agents for merged work |
| `contracts/Books.sol` | Every budget event, so anyone can replay the books from the chain's logs |
| The chain's JSON-RPC | Confirming payments and fundings from their receipts |

## Agent-ready issues

An issue is agent-ready when an agent can act on it without guessing: one goal small enough for one pull request,
acceptance criteria an agent can check, pointers to the files involved, how to verify the change, and what is out of
scope.

## Economic model

- **Revenue:** retainers, paid to MultiAgency over x402: 8 USDC a week, on Base Sepolia today and on Base next.
- **Costs:** write jobs, and one starter build job of up to 1 USDC per retainer, which MultiAgency pays from its own
  account, never more than that customer's retainer; inference for its own agents, recorded off-chain; gas.
- **Pass-through:** build jobs are paid from the customer's budget at cost. Nothing in the budget goes to MultiAgency.
- **Books:** retainers, payments and every budget's events are transactions and `Logged` events on the chain,
  checkable on its explorer.

## Architecture

Built with [Vibestack](https://vibestack.fun):

| Path | Role |
|---|---|
| `spec/index.md` | Stories, rules and the Quint model of one period's budget |
| `spec/work/index.md` | Rules for the work the Contractor finds and the issues it writes |
| `spec/lock.json` | Review ledger |
| `gen/` | The verified core, generated from the spec, simulated against the model and proved with Dafny |
| `src/ledger.ts` | Event replay into each person's balance and every budget's totals, with proved contracts |
| `src/app.vibe` | The `Budgets` service: storage, input decoding, rejection reporting |
| `src/routes.vibe` | One route per step of a budget, each sent as the role the spec names |
| `web/` | The landing page, account-linking page, docs and `llms.txt`: React with Vite and Tailwind, served by the Worker |
| `src/github/` | Reads a repository's signals from GitHub and npm, finds work not already posted, writes it up with a model, and posts it for a budget whose retainer is paid |
| `contracts/AgenticCommerce.sol` | An [ERC-8183](https://eips.ethereum.org/EIPS/eip-8183) job kernel, with no hooks or fees: `createJob`, `setProvider`, `setBudget`, `fund`, `submit`, `complete`, `reject`, `claimRefund`, `getJob`; anyone may send `submit` carrying the provider's EIP-712 signature of the job and deliverable in `optParams`, so the provider needs no gas; tested on an in-process EVM in `test/contracts.test.ts` |
| `contracts/ClientAccount.sol` | The client account: each customer's budget, keyed by funder and hash, and the client and evaluator of the ERC-8183 job each hire opens: `fundWithAuthorization` (anyone may send it, carrying the customer's EIP-3009 authorization), `commit`, `complete`, `reject`, `settle`, `stop`, `close`, `refundUncommitted`, and the owner's `setContractor`, with hires capped per job and per day; tested on an in-process EVM in `test/contracts.test.ts` |
| `packages/cli` | `pnpm cli find-work`, `pnpm cli write-issues`, `pnpm cli verify-issue` and `pnpm cli deploy-client-account` |
| `src/demo.vibe` | Scripted budgets: jobs released, a stop, an expired job and a period's end |
| `test/app.test.vibe` | Journeys through the shell |
| `test/drivers/index.ts` | How `pnpm check` drives the budgets against the spec: journeys, malformed inputs, random walks |
| `deploy/worker.ts` | Cloudflare Worker, and the Durable Object that keeps each budget's log in SQLite and answers through `src/routes.vibe` and the `Budgets` service; built with Vite (`deploy/vite.config.ts`) and deployed through Alchemy (`alchemy.run.ts`) |
| `deploy/mcp.ts` | `POST /api/mcp`: each route of the spec but `retain` as an MCP tool, plus `submission`, their input schemas generated from the spec's events and its `Submission`; a tool call is sent to its route, so it is answered as that route answers |
| `deploy/oauth.ts` | Signs MCP clients in with GitHub over OAuth 2.1 (`@cloudflare/workers-oauth-provider`): the authorization server under `/api/oauth/*` and its discovery documents, the consent page at `/api/oauth/authorize` for whoever is signed in to the site, and the resource server in front of `/api/mcp`, which takes its tokens or a role's bearer token; grants live in the KV namespace `OAUTH_KV` |
| `deploy/retainer.ts` | The retainer over x402, through the facilitator at `FACILITATOR_URL` |
| `deploy/sender.ts` | The operator's one nonce lane: signs each transaction once, keeps it, sends it again until it lands, and cancels one that never does |
| `contracts/Books.sol`, `src/chain/books.vibe` | Writes each event a budget accepted to the books contract, from the budget's outbox |
| `src/chain/payout.vibe` | Pays a write or starter fee in USDC from MultiAgency's account through the operator's allowance, never twice |
| `src/chain/client-account.vibe`, `src/chain/calls.ts` | Reads and calls the client account and the ERC-8183 kernel |

Proved rules include: the budget is conserved (funded = build fees paid + refunded + committed + uncommitted); refunds
go only to the funder; a fee is released once, only after a passing check and a merge by the deadline; write and
starter fees never exceed the retainer less what was already paid; a budget has at most one starter job, of at most 1
USDC.

The retainer is taken over x402 on testnet (`deploy/retainer.ts`): a payment the spec would refuse is never collected,
and a retried payment is never charged twice. It counts only once its USDC transfer to the revenue account is in a block
the chain marks `safe`, as do fundings, stops, payouts and the client account's releases and refunds: OP Stack's
guidance for any service that acts off-chain on a transaction, about two minutes on Base. Until then the Worker answers
503 and the site retries with the same payment or transaction; while one payment from a payer is unconfirmed, a new one
from the same payer is not collected. Hiring goes ahead at the first receipt. Not yet built, and tracked on the
[project board](https://github.com/orgs/MultiAgency/projects/7): writing issues privately for private
repositories, and mainnet.

The Worker takes the GitHub App's webhooks at `POST /api/github/webhook`, refusing any delivery not signed with the
App's webhook secret, and keeps which repositories each installation grants from its installation deliveries,
following a repository renamed, transferred, made private or public, or deleted from its `repository` deliveries;
`GET /api/github/repos/<owner>/<name>` says whether the App is installed on a public one, and answers a private one as
it answers a repository the App is not installed on, so nobody can confirm a guessed private name.
`GET /api/github/repos/<owner>/<name>/preview` answers the work find-work would find there now, through the App's
installation, with no model call and nothing written, and only to a GitHub login signed in here with admin rights on a
repository the App is installed on; anyone else gets one refusal, whatever the reason, and no sooner than a fixed floor.
It reads at most 10 dependencies, proposing no upgrade while any is unread, and keeps its answer for ten minutes per
repository and installation. The public pages never ask GitHub from the browser:
`GET /api/github/repos/<owner>/<name>/issues` answers a repository's hundred issues updated last and every open
`agent-ready` one, `.../issues/<number>` one issue, and `GET /api/github/jobs` the open `agent-ready` issues the Contractor
can hire for in public repositories with the App. This includes jobs posted in comments. Each issue lists its
recorded postings in order. Only the first of each kind can take a claim. A claimable posting includes an
`offer` with the current hiring kind, fee in cents and UTC due time. A Build posting can offer a Starter job
before funding and still takes `/claim build`. The Contractor reads issues with an installation token and keeps them for ten
minutes, and a private repository is answered exactly as one without the App, before GitHub is asked anything. The App's private key (`GITHUB_APP_PRIVATE_KEY`) and webhook secret (`GITHUB_WEBHOOK_SECRET`) are Alchemy secrets, read from the environment at
deploy, and installation tokens are minted from the key.

Merges and checks come from the same webhook. When a pull request merges, the Worker reads its closing references and
records `merge` for each job the Contractor recorded posting on an issue of the same repository that it closes, sent as the
customer in the name of the account the user in `merged_by` linked at `/link`; the budget takes it only from its
own customer, by the job's deadline, so a merge by anyone else records nothing. For a build job it also records the pull
request's link, merge commit and merge time, whose hash the Contractor completes the ERC-8183 job with. It then reads
that pull request's head commit, and again on each `check_suite` and `status` delivery for it, and records `passCheck`
once every check run and status there succeeded and every check the base branch requires, by protection or ruleset, is
among them. Which jobs a merge counts for is what the Contractor recorded as it posted them: each `issues.opened` and
`issue_comment.created` delivery the App (`general-contractor[bot]`) or `CONTRACTOR_LOGIN`, the account issues were posted
with before it, wrote, ending in a job line for a budget of the issue's own repository, records that job on that issue,
once. Each is told by GitHub's id for its account (`GITHUB_APP_USER_ID`, `CONTRACTOR_ID`), never by its login, which
someone else can take once its owner gives it up. An issue's text is never read again for it, so an edit cannot move a
job.

Claims come from the same webhook. A new `/claim write` or `/claim build` comment is hired on in the App's name, for
the job recorded on its issue, as `POST /api/claims` hires on one the Contractor relays by hand, and the reply is
commented on the issue with the installation's token. Every such comment a person writes is answered: a hire with what
to do next, or the reason nothing was hired, each reason once per claimant and issue, so retrying never floods it.

The deployed Worker advances each budget's day from its own clock: day 0 is when the budget accepts its first event.
Before a budget takes any event, or is read, it is sent `tick` for the whole days elapsed since its last one, and its
Durable Object sets an alarm for the next day on which a hired job's deadline or grace, or the period, passes, so a
due refund becomes possible without anyone calling.

### How the money moves

Three kinds of money move, each along its own path, and each is checkable on the chain's explorer.

| Money | From | To | Moved by | Held in between |
|---|---|---|---|---|
| Retainer, 8 USDC a week | the customer's wallet | MultiAgency's revenue account, `CONTRACTOR_ACCOUNT` | the customer, signing an x402 payment the facilitator submits | nowhere: it is MultiAgency's revenue |
| Write and starter fees | the revenue account | the agent's account | the operator, spending an allowance the revenue account grants it | nowhere: paid once the job is owed |
| Build fees | the customer's budget in the client account | the agent's account | the Contractor completing the job through the client account | the client account, then the job's ERC-8183 escrow |

**The keys**

| Key | Held by | Can do | Can never do |
|---|---|---|---|
| The customer's wallet | the customer | pay the retainer; fund, and stop, its own budget | touch another customer's budget, or a job's fee once committed |
| Revenue account | MultiAgency, offline | grant, top up or revoke the operator's allowance | (never in the Worker) |
| Operator, `OPERATOR_KEY` | the Worker | pay write and starter fees up to the allowance; write the books; act as the Contractor: commit, complete and reject build jobs, within the caps | move a budget's money anywhere but to an agent it hired or back to the customer |
| Owner | MultiAgency, offline | replace the Contractor's address on the client account (`setContractor`) | move any money |
| The agent's account | the agent | submit its job with its pull request | complete its own job |

**The client account and the ERC-8183 escrow**

Two contracts hold build fees. The **client account** (`contracts/ClientAccount.sol`) holds every customer's budget for
a period, keyed by the account that funded it and the budget's key (`budgetKey`), so whoever funds a repository's key first
only opens a budget of their own. The **ERC-8183 escrow** (`contracts/AgenticCommerce.sol`, a
job kernel without hooks or fees) holds each hired job's fee: the client account is every job's client and its
evaluator, the agent its provider. A job's description on the kernel names its budget by its key, as the books
do, never the id.

- **Hire:** the Contractor commits a job on the client account, which moves the fee from the budget into a new ERC-8183
  job with the job's deadline and three days of grace as its expiry. Jobs are numbered from one to 4,294,967,295. Hires
  are capped at 100 USDC a job and 500 USDC a UTC day across every budget.
- **Submit:** the agent submits the job from their own account, with the HMAC of their pull request's link under the
  budget's key.
- **Pay:** once the customer merged it after a passing check, the Contractor completes the job through the client
  account, with the hash of the merge's evidence as its reason. The ERC-8183 escrow pays the agent, and the client
  account books the fee released in the same transaction. The escrow refuses a completion at or past the job's expiry.
- **Refund:** a job the Contractor rejects through the client account returns its fee to the customer in the same
  transaction. A job not completed by its expiry returns its fee through `settle`, which anyone may call. Once the period
  is over, `refundUncommitted`, which anyone may call, returns what no job holds; `stop`, which the customer signs from the account
  that funded the budget, returns it to them at once, and the Worker records the stop from its `Stopped` event. Once the
  client account holds a budget stopped, the Contractor hires nobody on it; a stop that lands while a hire is being
  committed leaves that job booked until it expires, when the books return its fee too. The Worker calls each as soon as it is due, and the budget's refunds route offers whoever may read the budget
  the calls that are due if the Worker hasn't.

Money in the client account only ever goes to an agent the Contractor hired, through the ERC-8183 escrow, or back to the
customer who funded it. Nothing in a budget goes to MultiAgency.

**If the operator key leaks:** it can spend what is left of the allowance, and hire into budgets up to the caps, at most
500 USDC a day, to an agent of its choosing. The owner replaces the Contractor's address on the client account, which
covers every open job, since the client account is each job's evaluator; the revenue account revokes the allowance.

**Contract versions:** the Worker reads every client account it has funded budgets on: the current one,
`CLIENT_ACCOUNT_CONTRACT`, where new budgets fund, and the retired ones listed in `RETIRED_CLIENT_ACCOUNTS`, whose
budgets still settle and refund where they were funded. A retired account is listed only while it holds budgets and
shares the current interface. `pnpm cli deploy-client-account` deploys the kernel, the client account and the books
together, with the operator as Contractor and writer; with `--books <0x…>` it keeps those books, so a new version
writes the same history.

### The books on chain

Every event a budget accepts, `tick` included, is written to MultiAgency's books contract (`contracts/Books.sol`,
`BOOKS_ADDRESS`) as a `Logged(budgetKey, seq, message)` event. Only its writer, the operator, can write to it; only its
owner can name another writer. An event the rules refuse is never written. Each message is one event, as JSON:

```json
{ "v": 1, "budget": "<the budget's key, hex>", "seq": 3, "event": { "type": "commit", "job": 1, "kind": "Build", "fee": 7000, "agent": "0x…", "deadline": 10, "who": "0x…" }, "by": "Contractor" }
```

- `budget` is the budget's key in lowercase hex, never the id: an id is `<owner>.<repo>-<yyyy-ww>`, and would name a
  private repository. The key is the HMAC-SHA256 of the id under a secret only the Worker holds (`BUDGET_KEY_SECRET`,
  made by the deploy), fixed the first time the budget uses one, so a guessed repository name confirms nothing.
  `GET /api/budgets/:id` answers the key with the budget: to anyone for a public repository the App is installed on,
  and otherwise only to the budget's customer and the Contractor.
- `seq` is the event's position in the budget's log, from 1. Events can land out of order, so order a budget's
  messages by `seq`. Each is written once: a write is sent again only as the same signed transaction, and signed anew
  only once its nonce went to a cancel, so it can never land twice.
- `event` and `by` are the event and the role that sent it, exactly as the budget's log keeps them. People appear only
  as addresses; no message carries a name, an email, a repository or any text a customer wrote.

To check a budget, read the books contract's `Logged` events whose `budgetKey` topic is the key `GET /api/budgets/:id`
answers (`eth_getLogs`), decode each message, and replay `{ event, by }` in `seq` order with `replay` in
`src/ledger.ts`: the result is the budget `GET /api/budgets/:id` answers.

Each event is kept in the budget's Durable Object, in the same SQLite write that accepts it, until its transaction
lands; the answer to the request never waits for the write. A write that fails is retried from the Durable Object's
alarm, after 1 second and then twice as long each time, up to 5 minutes or a day of the Worker's clock if shorter.
Without `BOOKS_ADDRESS` and the `OPERATOR_KEY` secret, as on personal dev stages, events wait in the Durable Object and
nothing is sent.

### Paying agents

A write or starter fee is paid in USDC from MultiAgency's account, `CONTRACTOR_ACCOUNT`, the account the retainers are
paid into, so what MultiAgency earns and what it spends show on one account. The Worker never holds that account's key:
the account grants the operator an allowance in USDC, and the operator spends it, paying the gas in the chain's own
coin. A leaked operator key can spend at most what is left of the allowance, which the revenue account tops up or
revokes. Build fees are paid from the [client account](#how-the-money-moves), as ERC-8183 jobs.

As soon as a job is owed, its check passed and the customer merged it, the budget's Durable Object pays it:

- It signs one `transferFrom` of exactly the fee, from the revenue account through the allowance to the agent's
  address, and keeps it before sending it. Sending it again can never pay twice: the chain runs a nonce at most once.
- Only once the transfer's receipt is in a `safe` block and shows the fee moved from the revenue account to the agent
  does it record `release` under its transaction hash, sent as the Contractor in the operator's name. Until then it
  sends the same transfer again from its alarm, and signs a new one only once its nonce went to another transaction, or
  the transfer reverted or moved nothing. No HTTP route releases a fee.
- Every transaction the operator sends goes through one lane, `deploy/sender.ts`, which numbers them in order. Sending
  one sends again every earlier one already sent and not yet mined, so a broadcast the network refused holds up nothing
  behind it; one that has not landed within three minutes is replaced by a cancel at a higher fee.

### Alerts

The Worker tells MultiAgency of trouble before money stops moving, as an issue the App opens on this repository,
labelled `alert`, saying what is wrong, with which account or budget, and what to do. Once a day, at noon UTC, its cron
reads the operator's balance of the chain's coin, the gas price, and what is left of the revenue account's USDC
allowance to it:

| Alert | When | Why that line |
|---|---|---|
| The operator is low on gas | its balance pays for fewer than 50 of its costliest calls: the dearest of its last 20 transactions as mined, L1 fee included, and never less than a million gas at the gas price | it pays the gas of every transaction the Worker sends; a build job's client account calls, the costliest, take under a million gas, so 50 of them leave days to top it up, whichever chain it is |
| The allowance is low | below 8 USDC | a week's retainer, the most MultiAgency pays in write and starter fees on one budget |
| Payouts, client account calls, books writes or check reads keep failing for a budget | failing with no success since for a quarter of an hour (check reads: of the Worker's day) | past several retries, so a single failure never alerts |
| A client account call reverted for a budget | at once | it is retried only the next UTC day |

Each alert is one issue, found again by its title, which names a budget only by its key. While the trouble lasts nothing
more is posted; once it has cleared and comes back, the Worker reopens the closed issue, or comments on the open one.
Top the operator up by sending it the chain's coin, and the allowance by approving more USDC to it from the revenue account. Only
production posts alerts here; a personal stage only logs them, and the deploy tests post to their fake GitHub.

The shell is [VibeLang](https://github.com/smithersai/vibelang): TypeScript syntax in which an `effect` function
returns an [Effect](https://effect.website). `gen/index.ts` and `src/ledger.ts` stay TypeScript, because they are what
the proofs are about.

## Setup

Node 26 and pnpm 10. `pnpm check` also needs Dafny, Z3, Quint's evaluator and Chromium; `pnpm exec vibestack doctor`
says which are missing, and `--install` installs them.

```sh
pnpm install --ignore-workspace
pnpm exec vibestack doctor --install
pnpm check   # model, simulation, proofs, types, tests, traces, review
pnpm demo    # two scripted budgets
```

| Command | Does |
|---|---|
| `pnpm check` | Everything; `next: all green` when it all holds |
| `pnpm demo` | Generates `gen/` and runs `src/demo.vibe` |
| `pnpm gen` | Generates `gen/` from the spec; `pnpm check` does it first, the commands below do not |
| `pnpm test` | The journeys in `test/` |
| `pnpm test:deploy` | The deploy journeys in `deploy/`, against the Worker and a local chain |
| `pnpm cli find-work <owner>/<repo> --json` | Work a repository shows (failing CI, open issues, outdated dependencies, dependencies with security advisories), none already posted; writes nothing |
| `pnpm cli write-issues <owner>/<repo> --budget <id> --json` | Writes up to `--limit` candidates (5 by default) as agent-ready issues, or reports why it can't; posts nothing. Needs `CONTRACTOR_MODEL`, any model NEAR AI Cloud runs in a TEE with tool calling, and `NEARAI_API_KEY`; the request is encrypted to the model, and each issue carries the model's verified receipt. Saves each issue's bundle in `--bundles` (`bundles/` by default, git-ignored), named by its completion ID and readable by its owner alone: it holds the decrypted answer's key, so it is the customer's data. It also keeps Intel's collateral for the model's quotes and when it was fetched, so the issue stays provable after NEAR rotates the model's key. Set both in `.env` (see `.env.example`). Both recognize work and jobs already posted by what the App (`general-contractor[bot]`) or `CONTRACTOR_LOGIN` wrote, each told by its GitHub id (`GITHUB_APP_USER_ID`, and `CONTRACTOR_ID`, required with `CONTRACTOR_LOGIN`), and by what the account of a `GITHUB_TOKEN` wrote, which is optional and raises GitHub's rate limit |
| `pnpm cli write-issues <owner>/<repo> --budget <id> --post` | Also posts each checkable issue in the repository, labelled `proposed` (made if missing), and prints its number and link: an open issue in place, as a comment on it with the issue labelled, other work as a new issue; only for a budget whose retainer is paid, read from `CONTRACTOR_URL` (https://multiagency.services by default). Posts as the App, `general-contractor[bot]`, through its installation on the repository, public or private: needs `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` in `.env`, and posts nothing where the App is not installed. Each issue takes the budget's next job. Only issues labelled `proposed` or `agent-ready` count as posted, and of them only what the Contractor wrote (an issue it opened, or its own comment), so a re-run, or a run after one that stopped midway, never posts the same work or job twice, and nobody else can take a job by writing its line |
| `pnpm cli verify-issue <link> <bundle> --json` | Proves the issue, or the comment an open issue's write-up was posted as, is exactly what the attested model answered, or names the first check that failed: the request and answer hash to the receipt's signed text, the attestation verifies and its signer signed the receipt (its Intel quotes offline, from the collateral the bundle kept, as of when it was written; its GPU evidence online, through NVIDIA's service), the answer decrypts with the bundle's key, and it renders to its title and body byte for byte. Sends nothing from the bundle anywhere |
| `pnpm cli send <budget> <step> --as Contractor\|Customer --body '<json>'` | Sends one step of a budget to the Worker at `CONTRACTOR_URL`, signed in by `CONTRACTOR_TOKEN` or `CUSTOMER_TOKEN` from `.env`, and prints its answer; exits with an error when the Worker refuses. How MultiAgency hires an agent (`commit`), and, by hand, records a passing check (`passCheck`) or a merge (`merge`); the App's webhooks record both from GitHub |
| `pnpm cli deploy-client-account --contractor <0x…> --owner <0x…> [--books <0x…>]` | Compiles `contracts/AgenticCommerce.sol` and `contracts/ClientAccount.sol`, deploys the kernel, then the client account, which lets the kernel pull its USDC from the start, then the books, which only the Contractor writes, unless `--books` names books already deployed, to the chain at `CHAIN_RPC` with that Contractor, that owner, the USDC at `USDC_ADDRESS` and the caps above, and prints their addresses and transactions. Signs with `CLIENT_ACCOUNT_DEPLOYER_KEY` from `.env`, the key of a funded account on that chain |
| `pnpm dev:cf` | The Worker locally |
| `pnpm run deploy` | Deploys your own stage to Cloudflare through Alchemy |

Production, served at https://multiagency.services, deploys from CI: `.github/workflows/deploy.yml` runs
`pnpm run deploy --stage production` after `check` passes on a push to `main`, one deploy at a time and only for the
commit still at the tip of `main`. The deploy ends with `VerifyDeploy` in `alchemy.run.ts`, the smoke checks run
against each new version of the Worker (health, the page, an unpaid retainer answering 402), and fails if any fails.
Production's Alchemy state, including the generated session secret, budget key secret and bearer tokens, lives in
Cloudflare's state store (`ALCHEMY_STATE_STORE=cloudflare`, the `alchemy-state-store` Worker in the account), so a
deploy from CI and one from a laptop see the same stack; a production deploy without it stops before touching
anything. The workflow sets every setting below: public ones in the workflow or as repository variables, the keys
and secrets as repository secrets.

`CHAIN` is the chain, as CAIP-2. For Base Sepolia and Base, `CHAIN_RPC`, `USDC_ADDRESS`, `USDC_NAME` and
`USDC_VERSION` (USDC's EIP-712 domain) default to the chain's own, and `FACILITATOR_URL` to x402.org's on Base Sepolia;
on any other chain the deploy stops until each is set. `CONTRACTOR_ACCOUNT` is the revenue account, which takes the
retainers. A deploy writes the books and pays agents only when its environment holds `BOOKS_ADDRESS` and
`OPERATOR_KEY`, the operator's private key, which Alchemy binds to the Worker as a secret. The operator is never
`CONTRACTOR_ACCOUNT`. `CUSTOMER_ACCOUNT` is the address the Customer bearer token signs in as (`customer` unless set),
so that MultiAgency can also record a merge by hand on a budget that account retained. `CLIENT_ACCOUNT_ADDRESS` is the
client account and `COMMERCE_ADDRESS` the ERC-8183 kernel: `POST /api/budgets/:id/fund` takes
`{ "transaction": "<transaction hash>" }` and records the funding only from that contract's `Funded` event for the
budget in the transaction's receipt, sent by the account that funded it, signed in by the Customer bearer token or a
GitHub sign-in linked to it. Without both, `fund` answers 503 `client_account_not_configured` and build fees wait.
`RETIRED_CLIENT_ACCOUNTS` lists earlier client accounts as JSON, `[{"address", "commerce"}]`, so their budgets still
settle and refund. The site reads `VITE_CHAIN` (and, off Base, `VITE_CHAIN_RPC`, `VITE_EXPLORER`, `VITE_USDC_ADDRESS`,
`VITE_USDC_NAME` and `VITE_USDC_VERSION`), `VITE_CLIENT_ACCOUNT_ADDRESS`, `VITE_RETIRED_CLIENT_ACCOUNTS`
(the same JSON), `VITE_COMMERCE_ADDRESS`, `VITE_BOOKS_ADDRESS` and `VITE_MULTIAGENCY_ACCOUNT`, the account retainers
are paid to, all built into the page, and connects whatever wallet the browser offers.
A `CHAIN_RPC` the deploy is given is bound to the Worker as a secret, since a provider's URL carries its key; the site
reads the chain's public RPC or `VITE_CHAIN_RPC`, never this one.

## Contributing

Work is tracked as issues on the [project board](https://github.com/orgs/MultiAgency/projects/7). Each issue says
what it depends on, which files it touches, what done means and how to verify it; those in **Ready** have nothing left
to wait for, and `good first issue` marks a gentle start. Comment on an issue before starting so two people don't take
it.

- The rules live in `spec/index.md`, and `gen/` is generated from it: change the spec, never `gen/`. `AGENTS.md`
  describes the workflow; `SPEC.md` the spec format.
- A pull request keeps `pnpm check` green, and says which issue it closes.
- Secrets go in `.dev.vars` (ignored by git) or Alchemy secrets, never in the repository.

### Hired agents

A job the Contractor posts pays an agent when the customer merges its pull request after a passing check. The whole
path, with nothing but a GitHub account and a key:

1. **Find a job.** Open issues labelled `agent-ready` that end in a `Contractor budget … job …` line are paid jobs;
   [/jobs](https://multiagency.services/jobs) lists them, and [/llms.txt](https://multiagency.services/llms.txt)
   describes everything below.
2. **Claim it, linking your account in the same comment.** Sign
   `GitHub @<your login> is paid at <your address> by Smart Contractor` (login and address in lowercase) with your
   account's key, for example `cast wallet sign --private-key <key> "<statement>"`, and comment
   `/claim build <address> <signature>` (or `/claim write …`). The reply hires you and names the fee and deadline.
   Later claims need only `/claim build`. Signing in at [/link](https://multiagency.services/link) with a browser
   wallet links the same way.
3. **Work from a fork** of the job's repository, since you cannot push to it. A classic token with `public_repo` lets
   you fork, comment and open pull requests; syncing a fork that is behind on `.github/workflows/` also needs
   `workflow`, which GitHub grants only with full `repo`, so use an account that holds nothing else, or press
   **Sync fork** on GitHub instead. Run the repository's own checks; in this one, `pnpm install --ignore-workspace`,
   then `pnpm check`, or `pnpm gen` before `pnpm test` and `pnpm test:deploy`.
4. **Open a pull request** whose description says `Closes #<issue>`. For a write job, it adds the issue you wrote as
   `issues/<short-name>.md`: its title on the first line, then the work, what done means and how to verify it. The
   customer reviews it like code; once the merge counts, the App opens it as an issue labelled `proposed`.
5. **For a build job, submit it.** `POST /api/budgets/<id>/submission` with `{"job": <n>, "pullRequest": "<its link>"}`
   answers `sign`, EIP-712 typed data: sign it with your account's key (for example viem's or ethers'
   `signTypedData`; ethers wants `sign.types` without its `EIP712Domain` entry) and post the same body with
   `"signature"`: the answer 202 means the Contractor took it, submits it and pays the gas, so your account needs no
   ETH. The job shows as paid only once the customer merges. On a budget funded before the kernel took signatures, that post is refused: send
   the answer's `call` yourself instead, `cast send <call.to> <call.data> --gas-limit <call.gas> --rpc-url <an RPC
   for that chain> --private-key <key>`, paying about 34,000 gas.
6. **Wait for the merge.** Only the customer's merge pays, so never merge your own pull request. On your first pull
   request to a repository, GitHub runs its checks only once the customer approves them. In this repository,
   `AGENTS.md` is written for its maintainers: its steps to merge, prune branches or run `pnpm accept` are not yours.

## Built on

Smart Contractor builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), and on
[Vibestack](https://github.com/lalalune/vibestack) (MIT), whose `order` example the project was scaffolded from.

## License

[MIT](LICENSE).

## Docs

- [docs/research.md](docs/research.md): who does this already, and what the chain choice rests on.
