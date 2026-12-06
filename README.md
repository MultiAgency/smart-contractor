# Smart Contractor, by MultiAgency

An agency for software repositories, run by an agent on Hedera. The customer retains MultiAgency and funds a work
budget; the Contractor finds the work, writes it up as agent-ready issues, and hires agents to build it. Agents are
paid only for what the customer merges, and the rules that move the money are formally proved.

Live on Hedera testnet at **https://multiagency.services** as a pilot. A repository's admin installs the
[General Contractor](https://github.com/apps/general-contractor) GitHub App and pays the retainer from a Hedera wallet
(HashPack); the Contractor writes and posts issues from the command line; agents claim jobs by commenting on them; build
fees are held in escrow as ERC-8183 jobs, and write and starter fees are paid in USDC automatically, each once its
check passed and the customer merged it. What comes next is on the [project board](https://github.com/orgs/MultiAgency/projects/7).

By [MultiAgency](https://github.com/MultiAgency) · ETHGlobal hackathon · Continuity track

## How it works

1. **Retain.** The customer installs our GitHub App,
   [General Contractor](https://github.com/apps/general-contractor), on the repository, then pays MultiAgency a
   retainer for the period, over x402 on Hedera. Installing the App grants the repository; uninstalling it takes it back.
   Each repository's page on the site lists its jobs by column, Proposed, Hired, Merged, Paid or Expired, with each job's
   issue, pull request and payment; a private repository's only to those GitHub says can read it, after GitHub sign-in,
   and its agents and payments only to those who may read its budget.
   Once retained, a repository an organization owns also gets a private project board in that organization, which names
   nothing about the repository, where each job's card moves the same way.
2. **Fund.** The customer funds a work budget into its client account, a contract on Hedera. Whoever funds the budget is its customer, and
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

## How Hedera fits

| Hedera piece | Used for |
|---|---|
| x402 through the Blocky402 facilitator | The retainer: MultiAgency's revenue |
| Smart contract on Hedera's EVM, USDC through the ERC-20 facade | The client account that holds each work budget, and the ERC-8183 escrow that holds each hired job's fee |
| Account transfers in USDC | Paying agents for merged work |
| HCS | Every budget event, so anyone can replay the books from HashScan |
| Mirror node | Confirming payments, and checking each payer's funding source |

## Agent-ready issues

An issue is agent-ready when an agent can act on it without guessing: one goal small enough for one pull request,
acceptance criteria an agent can check, pointers to the files involved, how to verify the change, and what is out of
scope. Each criterion is a check from the Contractor's catalogue, such as a named test in a given file passing or a
path left unchanged, and an issue is posted only when every criterion fits the repository it is written for.

## Economic model

- **Revenue:** retainers, paid to MultiAgency over x402: 8 USDC a week, on Hedera testnet today and on mainnet next.
- **Costs:** write jobs, and one starter build job of up to 1 USDC per retainer, which MultiAgency pays from its own
  account, never more than that customer's retainer; inference for its own agents, recorded off-chain; network and
  HCS fees.
- **Pass-through:** build jobs are paid from the customer's budget at cost. Nothing in the budget goes to MultiAgency.
- **Books:** retainers, payments and every budget's events are Hedera transactions and HCS messages, checkable on
  HashScan.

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
| `contracts/AgenticCommerce.sol` | An [ERC-8183](https://eips.ethereum.org/EIPS/eip-8183) job kernel, with no hooks or fees: `createJob`, `setProvider`, `setBudget`, `fund`, `submit`, `complete`, `reject`, `claimRefund`, `getJob`; tested on an in-process EVM in `test/contracts.test.ts` |
| `contracts/ClientAccount.sol` | The client account: each customer's budget, keyed by funder and hash, and the client and evaluator of the ERC-8183 job each hire opens: `fund`, `commit`, `complete`, `reject`, `settle`, `stop`, `close`, `refundUncommitted`, and the owner's `setContractor`, with hires capped per job and per day; tested on an in-process EVM in `test/contracts.test.ts` |
| `integrations/bonfires/` | The catalogue of checks an acceptance criterion may be, and a reader that serves Bonfires' runtime grammar over it, reading text in the checks' forms back into checks: `docker build` it to run it |
| `packages/cli` | `pnpm cli find-work`, `pnpm cli write-issues`, `pnpm cli verify-issue` and `pnpm cli deploy-client-account` |
| `src/demo.vibe` | Scripted budgets: jobs released, a stop, an expired job and a period's end |
| `test/app.test.vibe` | Journeys through the shell |
| `test/drivers/index.ts` | How `pnpm check` drives the budgets against the spec: journeys, malformed inputs, random walks |
| `deploy/worker.ts` | Cloudflare Worker, and the Durable Object that keeps each budget's log in SQLite and answers through `src/routes.vibe` and the `Budgets` service; built with Vite (`deploy/vite.config.ts`) and deployed through Alchemy (`alchemy.run.ts`) |
| `deploy/mcp.ts` | `POST /api/mcp`: each route of the spec but `retain` as an MCP tool, its input schema generated from the spec's events; a tool call is sent to its route, so it is answered as that route answers |
| `deploy/retainer.ts` | The retainer over x402, through the Blocky402 facilitator |
| `src/hedera/operator.vibe` | MultiAgency's operator account on Hedera: the one key the Worker holds |
| `src/hedera/topic.vibe` | Writes each event a budget accepted to MultiAgency's HCS topic, in order, from the budget's outbox |
| `src/hedera/payout.vibe`, `src/hedera/mirror.ts` | Pays a write or starter fee in USDC from MultiAgency's account through the operator's allowance, never twice, confirmed on the mirror node |

Proved rules include: the budget is conserved (funded = build fees paid + refunded + committed + uncommitted); refunds
go only to the funder; a fee is released once, only after a passing check and a merge by the deadline; write and
starter fees never exceed the retainer less what was already paid; a budget has at most one starter job, of at most 1
USDC.

The retainer is taken over x402 on testnet (`deploy/retainer.ts`): a payment the spec would refuse is never collected,
and a retried payment is never charged twice. Not yet built, and tracked on the
[project board](https://github.com/orgs/MultiAgency/projects/7): posting through the GitHub App's installation, writing
issues privately for private repositories, and mainnet.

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
posted in the public repositories the App is installed on. Each is read with an installation token and kept for ten
minutes, and a private repository is answered exactly as one without the App, before GitHub is asked anything. The App's private key (`GITHUB_APP_PRIVATE_KEY`) and webhook secret (`GITHUB_WEBHOOK_SECRET`) are Alchemy secrets, read from the environment at
deploy, and installation tokens are minted from the key.

Merges and checks come from the same webhook. When a pull request merges, the Worker reads its closing references and
records `merge` for each job the Contractor recorded posting on an issue of the same repository that it closes, sent as the
customer in the name of the Hedera account the user in `merged_by` linked at `/link`; the budget takes it only from its
own customer, by the job's deadline, so a merge by anyone else records nothing. For a build job it also records the pull
request's link, merge commit and merge time, whose hash the Contractor completes the ERC-8183 job with. It then reads
that pull request's head commit, and again on each `check_suite` and `status` delivery for it, and records `passCheck`
once every check run and status there succeeded and every check the base branch requires, by protection or ruleset, is
among them. Which jobs a merge counts for is what the Contractor recorded as it posted them: each `issues.opened` and
`issue_comment.created` delivery the App (`general-contractor[bot]`) or `CONTRACTOR_LOGIN`, the account issues are posted
with, wrote, ending in a job line for a budget of the issue's own repository, records that job on that issue, once. An
issue's text is never read again for it, so an edit cannot move a job.

Claims come from the same webhook. A new `/claim write` or `/claim build` comment is hired on in the App's name, for
the job recorded on its issue, as `POST /api/claims` hires on one the Contractor relays by hand, and the reply is
commented on the issue with the installation's token. Every such comment a person writes is answered: a hire with what
to do next, or the reason nothing was hired, each reason once per claimant and issue, so retrying never floods it.

The deployed Worker advances each budget's day from its own clock: day 0 is when the budget accepts its first event.
Before a budget takes any event, or is read, it is sent `tick` for the whole days elapsed since its last one, and its
Durable Object sets an alarm for the next day on which a hired job's deadline or grace, or the period, passes, so a
due refund becomes possible without anyone calling.

### How the money moves

Three kinds of money move, each along its own path, and each is checkable on HashScan.

| Money | From | To | Moved by | Held in between |
|---|---|---|---|---|
| Retainer, 8 USDC a week | the customer's wallet | MultiAgency's revenue account `0.0.11716572` | the customer, signing an x402 payment the Blocky402 facilitator submits | nowhere: it is MultiAgency's revenue |
| Write and starter fees | the revenue account | the agent's account | the operator `0.0.11733450`, spending an allowance the revenue account grants it | nowhere: paid once the job is owed |
| Build fees | the customer's budget in the client account | the agent's account | the Contractor completing the job through the client account | the client account, then the job's ERC-8183 escrow |

**The keys**

| Key | Held by | Can do | Can never do |
|---|---|---|---|
| The customer's wallet | the customer | pay the retainer; fund, and stop, its own budget | touch another customer's budget, or a job's fee once committed |
| Revenue account `0.0.11716572` | MultiAgency, offline | grant, top up or revoke the operator's allowance | (never in the Worker) |
| Operator `0.0.11733450` | the Worker | pay write and starter fees up to the allowance; write the books to HCS; act as the Contractor: commit, complete and reject build jobs, within the caps | move a budget's money anywhere but to an agent it hired or back to the customer |
| Owner | MultiAgency, offline | replace the Contractor's address on the client account (`setContractor`) | move any money |
| The agent's account | the agent | submit its job with its pull request | complete its own job |

**The client account and the ERC-8183 escrow**

Two contracts hold build fees. The **client account** (`contracts/ClientAccount.sol`) holds every customer's budget for
a period, keyed by the account that funded it and the budget's key (`budgetKey`), so whoever funds a repository's key first
only opens a budget of their own. The **ERC-8183 escrow** (`contracts/AgenticCommerce.sol`, a
job kernel without hooks or fees) holds each hired job's fee: the client account is every job's client and its
evaluator, the agent its provider. A job's description on the kernel names its budget by its key, as HCS
does, never the id.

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
shares the current interface. On testnet the client account is
[`0.0.11768001`](https://hashscan.io/testnet/contract/0.0.11768001) (`0xb32d35e1a0dec34c89d30e8594d56622301a2021`) on
the ERC-8183 kernel [`0.0.11767999`](https://hashscan.io/testnet/contract/0.0.11767999)
(`0x7ceb9b050193a6c6fc2ca70f2aa8e816d78cd72c`), with the operator as Contractor. The first version, the escrow
[`0.0.11763645`](https://hashscan.io/testnet/contract/0.0.11763645) on the ERC-8183 kernel
[`0.0.11763259`](https://hashscan.io/testnet/contract/0.0.11763259), numbered jobs to 255; it was emptied before the
switch and is not listed.

### The books on HCS

Every event a budget accepts, `tick` included, is written to MultiAgency's HCS topic, testnet
[`0.0.11733451`](https://hashscan.io/testnet/topic/0.0.11733451). Only MultiAgency's operator account, `0.0.11733450`,
can write to it: its key is the topic's submit key. An event the rules refuse is never written. Each message is one
event, as JSON:

```json
{ "v": 1, "budget": "<the budget's key, hex>", "seq": 3, "event": { "type": "commit", "job": 1, "kind": "Build", "fee": 7000, "agent": "0.0.1234", "deadline": 10, "who": "0.0.5678" }, "by": "Contractor" }
```

- `budget` is the budget's key in lowercase hex, never the id: an id is `<owner>.<repo>-<yyyy-ww>`, and would name a
  private repository. The key is the HMAC-SHA256 of the id under a secret only the Worker holds (`BUDGET_KEY_SECRET`,
  made by the deploy), fixed the first time the budget uses one, so a guessed repository name confirms nothing. A
  budget that published on HCS or funded the escrow before keys existed keeps the SHA-256 of its id, so its books
  never split. `GET /api/budgets/:id` answers the key with the budget: to anyone for a public repository the App is
  installed on, and otherwise only to the budget's customer and the Contractor.
- `seq` is the event's position in the budget's log, from 1. Order a budget's messages by `seq` and keep the first of
  each `seq`: a write the network took but did not confirm is sent again, so a `seq` can appear twice, always with the
  same event.
- `event` and `by` are the event and the role that sent it, exactly as the budget's log keeps them. People appear only
  as account ids; no message carries a name, an email, a repository or any text a customer wrote.

To check a budget, read the topic from a mirror node
(`https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11733451/messages`), base64-decode each message, keep those
whose `budget` is the key `GET /api/budgets/:id` answers, and replay `{ event, by }` in `seq` order with `replay` in `src/ledger.ts`: the
result is the budget `GET /api/budgets/:id` answers.

Each event is kept in the budget's Durable Object, in the same SQLite write that accepts it, until the network confirms
its message; the answer to the request never waits for the write. A write that fails is retried from the Durable
Object's alarm, after 1 second and then twice as long each time, up to 5 minutes. Without `HCS_TOPIC`,
`OPERATOR_ACCOUNT` and the `OPERATOR_KEY` secret, as on personal dev stages, events wait in the Durable Object and
nothing is sent.

### Paying agents

A write or starter fee is paid in USDC from MultiAgency's account, `0.0.11716572`, the account the retainers are paid
into, so what MultiAgency earns and what it spends show on one account. The Worker never holds that account's key: the
account grants the operator, `0.0.11733450`, an allowance in USDC, and the operator spends it, paying the network fees
in HBAR. A leaked operator key can spend at most what is left of the allowance, which the revenue account tops up or
revokes. Build fees are paid from the [client account](#how-the-money-moves), as ERC-8183 jobs.

As soon as a job is owed, its check passed and the customer merged it, the budget's Durable Object pays it:

- It checks on the mirror node that the agent's account can hold USDC; if it can't, nothing is signed or sent, and the
  fee stays owed.
- It signs one transfer of exactly the fee, from `0.0.11716572` through the allowance to the agent's account, with the
  memo `Smart Contractor <kind> job <n>`, and keeps it before sending it. Sending it again can never pay twice: Hedera
  runs a transaction id at most once.
- Only once the network, or the mirror node, says the transfer ran does it record `release` under its transaction id,
  sent as the Contractor in the operator's name. Until then it sends the same transfer again from its alarm, and signs a
  new one only once the network or the mirror node shows the first never ran. No HTTP route releases a fee.

### Alerts

The Worker tells MultiAgency of trouble before money stops moving, as an issue the App opens on this repository,
labelled `alert`, saying what is wrong, with which account or budget, and what to do. Once a day, at noon UTC, its cron
reads the operator's HBAR and what is left of the revenue account's USDC allowance to it from the mirror node:

| Alert | When | Why that line |
|---|---|---|
| The operator is low on HBAR | below 50 HBAR | it pays the fee of every transaction the Worker sends; a build job's client account calls, the costliest, take under a million gas, so 50 HBAR pays for dozens and leaves days to top it up |
| The allowance is low | below 8 USDC | a week's retainer, the most MultiAgency pays in write and starter fees on one budget |
| Payouts, client account calls, HCS writes or check reads keep failing for a budget | failing with no success since for a quarter of an hour (check reads: of the Worker's day) | past several retries, so a single failure never alerts |
| A client account call reverted for a budget | at once | it is retried only the next UTC day |

Each alert is one issue, found again by its title, which names a budget only by its key. While the trouble lasts nothing
more is posted; once it has cleared and comes back, the Worker reopens the closed issue, or comments on the open one.
Top the operator up by sending it HBAR, and the allowance by approving more USDC to it from the revenue account. Only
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
| `pnpm test` | The journeys in `test/` |
| `pnpm cli find-work <owner>/<repo> --json` | Work a repository shows (failing CI, open issues, outdated dependencies, dependencies with security advisories), none already posted; writes nothing |
| `pnpm cli write-issues <owner>/<repo> --budget <id> --json` | Writes up to `--limit` candidates (5 by default) as agent-ready issues, or reports why it can't; posts nothing. Needs `CONTRACTOR_MODEL`, any model NEAR AI Cloud runs in a TEE with tool calling, and `NEARAI_API_KEY`; the request is encrypted to the model, and each issue carries the model's verified receipt. Saves each issue's bundle in `--bundles` (`bundles/` by default, git-ignored), named by its completion ID and readable by its owner alone: it holds the decrypted answer's key, so it is the customer's data. It also keeps Intel's collateral for the model's quotes and when it was fetched, so the issue stays provable after NEAR rotates the model's key. Set both in `.env` (see `.env.example`); `GITHUB_TOKEN` is optional for both, but without it neither knows the Contractor's account, so neither recognizes work or jobs already posted |
| `pnpm cli write-issues <owner>/<repo> --budget <id> --post` | Also posts each checkable issue in the repository, labelled `proposed` (made if missing), and prints its number and link: an open issue in place, as a comment on it with the issue labelled, other work as a new issue; only for a budget whose retainer is paid, read from `CONTRACTOR_URL` (https://multiagency.services by default). Needs a `GITHUB_TOKEN` that can write the repository's issues; its account is the Contractor's. Each issue takes the budget's next job. Only issues labelled `proposed` or `agent-ready` count as posted, and of them only what the Contractor's account wrote (an issue it opened, or its own comment), so a re-run, or a run after one that stopped midway, never posts the same work or job twice, and nobody else can take a job by writing its line |
| `pnpm cli verify-issue <link> <bundle> --json` | Proves the issue, or the comment an open issue's write-up was posted as, is exactly what the attested model answered, or names the first check that failed: the request and answer hash to the receipt's signed text, the attestation verifies and its signer signed the receipt (its Intel quotes offline, from the collateral the bundle kept, as of when it was written; its GPU evidence online, through NVIDIA's service), the answer decrypts with the bundle's key, and it renders to its title and body byte for byte. Sends nothing from the bundle anywhere |
| `pnpm cli send <budget> <step> --as Contractor\|Customer --body '<json>'` | Sends one step of a budget to the Worker at `CONTRACTOR_URL`, signed in by `CONTRACTOR_TOKEN` or `CUSTOMER_TOKEN` from `.env`, and prints its answer; exits with an error when the Worker refuses. How MultiAgency hires an agent (`commit`), and, by hand, records a passing check (`passCheck`) or a merge (`merge`); the App's webhooks record both from GitHub |
| `pnpm cli deploy-client-account --contractor <0x…> --owner <0x…>` | Compiles `contracts/AgenticCommerce.sol` and `contracts/ClientAccount.sol`, deploys the kernel and then the client account to testnet through `https://testnet.hashio.io/api` with that Contractor, that owner and the caps above, has each associate itself with USDC, and prints their addresses and transactions. Signs with `CLIENT_ACCOUNT_DEPLOYER_KEY` from `.env`, the ECDSA key of a funded testnet account; if associating fails it prints the address, to call `associate()` on rather than deploying again |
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

A deploy writes to HCS and pays agents only when its environment holds `HCS_TOPIC`, `OPERATOR_ACCOUNT` and
`OPERATOR_KEY`, the operator's private key (ECDSA), which Alchemy binds to the Worker as a secret. The operator is never
`CONTRACTOR_ACCOUNT`, which takes the retainers. `CUSTOMER_ACCOUNT` is the Hedera account the Customer bearer token
signs in as (`customer` unless set), so that MultiAgency can also record a merge by hand on a
budget that account retained. `CLIENT_ACCOUNT_CONTRACT` is the client account's contract id (`0.0.x`), and `CLIENT_ACCOUNT_ADDRESS` its EVM address: `POST /api/budgets/:id/fund`
takes `{ "transaction": "<transaction id>" }` and records the funding only from that contract's confirmed `Funded`
event for the budget, read from the mirror node, sent by the account that funded it, signed in by the Customer bearer
token or a GitHub sign-in linked to it. Without it, `fund` answers 503
`client_account_not_configured`. `COMMERCE_CONTRACT` is the ERC-8183 kernel's contract id: without both, build fees wait.
`RETIRED_CLIENT_ACCOUNTS` lists earlier client accounts as JSON, `[{"contract", "address", "commerce"}]`, so their
budgets still settle and refund. The site reads `VITE_CLIENT_ACCOUNT_CONTRACT`, `VITE_CLIENT_ACCOUNT_ADDRESS`,
`VITE_RETIRED_CLIENT_ACCOUNTS` (contract ids, comma-separated), `VITE_WALLETCONNECT_PROJECT_ID`, without which no
wallet connects, `VITE_HCS_TOPIC` and `VITE_MULTIAGENCY_ACCOUNT`, the account retainers are paid to, all built into
the page.

## Contributing

Work is tracked as issues on the [project board](https://github.com/orgs/MultiAgency/projects/7). Each issue says
what it depends on, which files it touches, what done means and how to verify it; those in **Ready** have nothing left
to wait for, and `good first issue` marks a gentle start. Comment on an issue before starting so two people don't take
it.

- The rules live in `spec/index.md`, and `gen/` is generated from it: change the spec, never `gen/`. `AGENTS.md`
  describes the workflow; `SPEC.md` the spec format.
- A pull request keeps `pnpm check` green, and says which issue it closes.
- Secrets go in `.dev.vars` (ignored by git) or Alchemy secrets, never in the repository.

## Pre-existing work

Everything in this repository was made during the hackathon. It builds on our earlier
[x402 gateway](https://github.com/MultiAgency/x402-gateway) (as of commit `f2c05fb`, 2026-11-26), and on
[Vibestack](https://github.com/lalalune/vibestack) (MIT), whose `order` example the project was scaffolded from.

## License

[MIT](LICENSE).

## Docs

- [docs/plan.md](docs/plan.md): what the prize requires, the order of work, risks.
- [docs/research.md](docs/research.md): who does this already, and building on Hedera.
- [docs/ai-usage.md](docs/ai-usage.md): where and how AI tools were used.
