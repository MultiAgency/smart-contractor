import { DurableObject } from "cloudflare:workers";
import { Cause, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { type Budget, type Column, type JobKind, type JobPost, accountHires, boarded, browsed, budgetShown, chooses, claimDeadline, claimFee, claimable, jobLinksShown, claimed, claimedPost, column, enabled, grace, instances, jobAt, jobsShown, mergedPosts, previewed, issuesShown, type AlertIssue, alertStep, allowanceLow, costliestCallGas, keepsFailing, operatorLow, maxScanRequests, scanTo, strayTold } from "../gen/index.ts";
import { delayedNow, linkAfter, mergeHeld } from "../gen/work.ts";
import { accountShown, instances as accountRoutes } from "../gen/balance__account.ts";
import { type Claim, type Claimant, type NotAClaim, type Posting, claimIn, postedIn, writeUpIn } from "../src/github/claim.ts";
import { type Board, cardOf, columns, ensureBoard, makePrivate, placeCard, setColumn } from "../src/github/board.vibe";
import { CHALLENGE_MS, challengeText, signedBy, statementText } from "../src/chain/link.ts";
import { Backoff, FIRST_RETRY_MS, LAST_RETRY_MS } from "../src/backoff.ts";
import type { Sent } from "../src/ledger.ts";
import type { Rejected } from "../gen/index.effect.vibe";
import { Budgets, type Kept, type Logs, budgetsIn, type NotTheCaller, reason } from "../src/app.vibe";
import { type ClientAccounts, type AccountCall, type ClientAccountConfig, type AccountWriter, type CallOutcome, type Funding, type SignedCall, type Stopping, chainClientAccounts, chainAccountWriter } from "../src/chain/client-account.vibe";
import { type AccountAt, FUNDED, TRANSFER, clientAccountsIn, fundingOf, addressTopic, COMMIT_GAS, COMPLETE_GAS, type ContractCall, ACCOUNT_ACTIVE, EXPIRY_MARGIN_MS, KERNEL, type MergeEvidence, REFUND_GAS, SETTLE_GAS, commitData, completable, completeData, dueRefunds, evidenceOf, isAddress, allowanceData, FUND_GAS, VALID_FROM_SECONDS, type FundingAuthorization, fundData, fundingSigner, fundingTyped, parseEvidence, refundUncommittedData, settleData, weekEnd } from "../src/chain/calls.ts";
import { present } from "../src/present.ts";
import { CHAINS } from "../src/chain/chains.ts";
import guide from "../web/llms.txt?raw";
import { budgetId, isBudgetOf, parseRepository } from "../src/github/repository.ts";
import { ADDRESS, type Log, type Rpc, TRANSACTION_HASH, rpc } from "../src/chain/rpc.ts";
import { EVERY_QUARTER_HOUR } from "./crons.ts";
import type { Lane, Outcome, Sender } from "../src/chain/lane.ts";
import { type OperatorConfig, operatorAddress } from "../src/chain/operator.vibe";
import { NotAnAddress, type Payer, type PayerConfig, type Signed, chainPayer } from "../src/chain/payout.vibe";
import { type Books, type Logged, type Outbox, chainBooks, publish } from "../src/chain/books.vibe";
import { GitHubAccess, NpmRegistry, type Slug, commentOn, ensureLabel, issueTitled, openIssue, proposed, reopenIssue, slugOf as repositorySlug, writtenIssue } from "../src/github/github.vibe";
import { found as findWorkIn, jobLineOf } from "../src/github/find.vibe";
import { checkPassed, issuesMerged } from "../src/github/merges.vibe";
import { idOn } from "../src/kinds/endpoint.vibe";
import { type Issue, type Offer, type PostedIssue, isOpenJob } from "../src/github/issues.ts";
import { posted } from "../src/routes.vibe";
import { type Caller, bearer, checker, clock, funder, merger, payer, paymaster, relayer } from "../src/sign-in.auth.vibe";
import type { SmartContractorEnv } from "../alchemy.run.ts";
import { logError, loggedError } from "./logged.ts";
import { type ChainEnv, onChain } from "./storage.ts";
import { SAFE_ID } from "./mcp.ts";
import { MCP_METADATA, OAUTH_PATHS, authorize, mcp, oauth } from "./oauth.ts";
import { type Held, type PaymentIdentity, type RetainerEnv, heldBefore, hold, retainerCents } from "./retainer.ts";
import { type BodyRead, type Unreadable, carried, isRecord } from "./bodies.ts";
import { type Answer, GITHUB_NOT_CONFIGURED, type Holder, PAYMENTS_TABLE, PaymentDesk, REFUSAL_FLOOR_MS, type Retained, type RetainerVetting, type Transfer, anAdmin, floored, notBefore, notRetainer } from "./payments.ts";
import {
  type Checked,
  type Closed,
  type Commented,
  type GitHubEnv,
  MAX_WEBHOOK_BYTES,
  canRead,
  contractors,
  deliveryOf,
  endSession,
  finishSignIn,
  installUrl,
  installationToken,
  approvedIssues,
  issueComments,
  publicIssue,
  recentIssues,
  SESSION_MS,
  sessionUser,
  signInConfigured,
  signedBy as signedByGitHub,
  slugOf,
  startSignIn,
} from "./github.ts";

export { InstallationsDO } from "./installations.ts";
export { SenderDO } from "./sender.ts";
export { RepositoryAccountDO } from "./accounts.ts";
export { WritersDO } from "./writers.ts";

interface BudgetSnapshot {
  readonly id: string;
  readonly key: string;
  readonly budget: Budget;
  readonly log: readonly Sent[];
  readonly board: string | null;
  readonly written: readonly string[];
  readonly delayed: boolean;
}

interface Place {
  readonly slug: string;
  readonly repository: number;
  readonly installation: number;
  readonly board: string | null | undefined;
  readonly retryAt: number | undefined;
}

interface Card {
  readonly job: number;
  readonly placed: Column | undefined;
}

interface Wanted {
  readonly card: string;
  readonly content: string;
  readonly column: Column;
}

type Arranged =
  | { readonly ok: true; readonly board: string | null; readonly retryAt: number | undefined; readonly settled: readonly string[] }
  | { readonly ok: false };

interface Standing {
  readonly job: number;
  readonly kind: JobKind | null;
  readonly column: string;
  readonly status: string;
  readonly fee: number;
  readonly agent: string | null;
  readonly pullRequest: string | null;
  readonly paid: string | null;
  readonly due: string | null;
  readonly expires: string | null;
  readonly escrow: Escrow | null;
}

interface Escrow {
  readonly chain: string;
  readonly contract: string;
  readonly job: string;
}

interface Posted {
  readonly job: number;
  readonly content: string;
  readonly kind: JobKind;
}

const MAX_BODY_BYTES = 16_384;

const securityHeaders = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
};

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  ...securityHeaders,
};

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, ...headers } });

const inWords = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const llms = (env: SmartContractorEnv): Response => {
  const chain = CHAINS[env.CHAIN]?.name ?? env.CHAIN;
  const contracts = (
    [
      ["the client account", env.CLIENT_ACCOUNT_ADDRESS],
      ["the ERC-8183 kernel", env.COMMERCE_ADDRESS],
      ["the books contract", env.BOOKS_ADDRESS],
    ] as const
  ).flatMap(([what, at]) => (at === undefined ? [] : [`${what} is \`${at.toLowerCase()}\``]));
  const text = guide
    .replace("{{chain}}", `${chain} (\`${env.CHAIN}\`, USDC \`${env.USDC_ADDRESS.toLowerCase()}\`)`)
    .replace(" {{contracts}}", contracts.length === 0 ? "" : ` On ${chain}, ${inWords(contracts)}.`);
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", ...securityHeaders } });
};

type BytesRead =
  | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly status: 400 | 413; readonly error: string };

const readBounded = async (request: Request, maxBytes: number): Promise<BytesRead> => {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, status: 413, error: "request body too large" };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: "no request body" };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "request body too large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "unreadable request body" };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
};

const parseJson = (bytes: Uint8Array<ArrayBuffer>): { readonly ok: true; readonly data: unknown } | undefined => {
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return undefined;
  }
};

const readJsonBounded = async (request: Request, maxBytes: number): Promise<BodyRead> => {
  const read = await readBounded(request, maxBytes);
  if (!read.ok) return read.status === 413 ? read : { ok: false, status: 400, error: "invalid JSON body" };
  return parseJson(read.bytes) ?? { ok: false, status: 400, error: "invalid JSON body" };
};

const FUND_BODY = 'the body names only the transaction that funded the budget: { "transaction": "0x<its 64 hex digits>" }';
const STOP_BODY = 'the body names only the transaction that stopped the budget in the client account: { "transaction": "0x<its 64 hex digits>" }';
const NOT_ITS_STOP = "the transaction stopped no budget its customer funded in the client account that holds this one";
const NOT_LINKED = "link the funding account to a GitHub login at /link first";
const TRANSACTION_UNCONFIRMED = "The chain has not confirmed the transaction yet. Retry with the same transaction: it is never counted twice.";

const accountTransaction = (read: BodyRead): string | undefined => {
  if (!read.ok || !isRecord(read.data) || Object.keys(read.data).length !== 1) return undefined;
  const { transaction } = read.data;
  return typeof transaction === "string" && TRANSACTION_HASH.test(transaction.toLowerCase()) ? transaction.toLowerCase() : undefined;
};

const DAY_LENGTH_MS = /^[1-9][0-9]{0,10}$/;

const dueDays = (budget: Budget): number[] => [
  ...budget.hired
    .map((job) => jobAt(budget, job))
    .filter((job) => job.status === "Committed")
    .flatMap((job) => [job.deadline + 1, job.deadline + grace + 1]),
  ...(budget.status === "Active" ? [budget.periodEnd + 1] : []),
];

const nextDueDay = (budget: Budget): number | undefined => {
  const later = dueDays(budget).filter((day) => day > budget.now);
  return later.length === 0 ? undefined : Math.min(...later);
};

type BudgetEnv = RetainerEnv &
  ClientAccountConfig &
  OperatorConfig &
  PayerConfig &
  RetainerVetting &
  Alerting &
  GitHubReader & {
    readonly BOOKS_ADDRESS?: string;
    readonly SENDER: Senders;
    readonly FUNDINGS: { getByName(name: string): { filed(key: string, id: string): Promise<void> } };
    readonly DAY_LENGTH_MS: string;
    readonly BEARER_TOKENS: string;
    readonly BUDGET_KEY_SECRET: string;
    readonly BOARDS: { getByName(name: string): { arrange(slug: string, repository: number, installation: number, wanted: readonly Wanted[]): Promise<Arranged> } };
    readonly POSTS: { getByName(name: string): { ofBudget(budget: string): Promise<readonly Posted[]> } };
    readonly WRITERS: { getByName(name: string): { due(budget: string, place: Retained): Promise<void> } };
    readonly PAYMENTS: { getByName(name: string): { credit(transfer: Transfer): Promise<void> } };
  };

export interface Alert {
  readonly title: string;
  readonly body: string;
}

type Watched = "payout" | "account" | "books" | "check";

type Senders = { getByName(name: string): Sender };

const LANDING_WAITS = 10;
const LANDING_SPACING_MS = 1_000;

const laneOf = (senders: Senders, operator: string | undefined): Lane | undefined => {
  if (operator === undefined) return undefined;
  const sender = () => senders.getByName("operator");
  const send = (transaction: string) => sender().send(transaction);
  const landed = async (transaction: string, waits = LANDING_WAITS): Promise<Outcome> => {
    const outcome = await send(transaction);
    if (outcome !== "pending" || waits <= 1) return outcome;
    await notBefore(Date.now() + LANDING_SPACING_MS);
    return landed(transaction, waits - 1);
  };
  return { sign: (call) => sender().sign(call), send, landed: (transaction) => landed(transaction) };
};

type Alerting = { readonly ALERTS: { getByName(name: string): { failed(alert: Alert, reverted: boolean): Promise<void>; cleared(title: string): Promise<void> } } };

const WATCHED: Record<Watched, (key: string) => Alert> = {
  payout: (key) => ({
    title: `Payouts keep failing for budget ${key}`,
    body: `The Worker has retried paying a write or starter fee owed on budget \`${key}\` for a quarter of an hour without paying it. Check the operator's coin for gas and what is left of its USDC allowance from the revenue account, and that the chain's RPC answers; the Worker's logs say why under \`payout\`. The fee stays owed and the Worker keeps retrying.`,
  }),
  account: (key) => ({
    title: `Client account calls keep failing for budget ${key}`,
    body: `The Worker has retried a call to the client account, or a read of it, for budget \`${key}\` for a quarter of an hour without it running. Check the operator's coin for gas, and that the chain's RPC answers; the Worker's logs say why under \`account\`. Build fees wait until it runs.`,
  }),
  books: (key) => ({
    title: `Books writes keep failing for budget ${key}`,
    body: `The Worker has retried writing budget \`${key}\`'s events to the books for a quarter of an hour without writing them. Check the operator's coin for gas, and that it is still the books' writer; the Worker's logs say why under \`books\`. The events wait in the budget's outbox and nothing is lost.`,
  }),
  check: (key) => ({
    title: `Check reads keep failing for budget ${key}`,
    body: `The Worker has retried reading the check of a pull request merged for budget \`${key}\` for a quarter of an hour of its day without reading it. Check that GitHub answers and that the App's installation on the repository still grants it; the Worker's logs say why under \`github\`. A job whose check is not read by its grace expires unpaid.`,
  }),
};

const revertTitle = (key: string): string => `A client account call reverted for budget ${key}`;

const revertAlert = (key: string, job: number, step: AccountStep, transaction: string): Alert => ({
  title: revertTitle(key),
  body: `The client account reverted the ${step} call${job > 0 ? ` for job ${job}` : ""} of budget \`${key}\`, transaction \`${transaction}\`. It is tried anew the next UTC day. Look the transaction up on the chain's explorer: the day's hire cap, the job's expiry, or a Contractor address replaced on the client account can each refuse it.`,
});

const heldTitle = (key: string, job: number): string => `Job ${job} of budget ${key} was merged from a pull request its hired login did not open`;

const heldAlert = (key: string, job: number, expires: number): Alert => ({
  title: heldTitle(key, job),
  body: `The customer merged a pull request for job ${job} of budget \`${key}\` that somebody other than the GitHub login hired for it opened, so its fee is held. The Worker's logs name the budget and the pull request under \`merge\`. Settle with the customer whether to pay the hired agent. To pay, send the merge as the Contractor to \`POST /api/budgets/:id/merged\`: the check is then read and the fee paid as for any merge. Otherwise do nothing: the job expires at ${new Date(expires).toISOString()} and pays nobody.`,
});

const operatorAlert = (operator: string, balance: bigint, costliest: bigint): Alert => ({
  title: `The operator ${operator} is low on gas`,
  body: `The operator \`${operator}\` holds ${balance} wei of the chain's coin, which pays for fewer than 50 of its costliest calls at ${costliest} wei each. It pays the gas of every transaction the Worker sends: payouts, client account calls and books writes stop once it runs out. Send it the chain's coin.`,
});

const allowanceAlert = (revenue: string, operator: string, cents: number): Alert => ({
  title: `The allowance from ${revenue} to the operator ${operator} is low`,
  body: `${usdc(cents)} USDC is left of the allowance the revenue account \`${revenue}\` granted the operator \`${operator}\`, below the 8 USDC it should hold. Write and starter fees stop being paid once it runs out. Top it up from the revenue account.`,
});

const units = (value: bigint): string => `${value / 1_000_000n}.${(value % 1_000_000n).toString().padStart(6, "0").replace(/0{1,4}$/, "")}`;

const strayAlert = (revenue: string, { transaction, payer }: Transfer, value: bigint): Alert => ({
  title: `Transfer ${transaction} into ${revenue} matches no retainer`,
  body: `${units(value)} USDC came from \`${payer}\` into the revenue account \`${revenue}\` in transaction \`${transaction}\`, and for a quarter of an hour after the Worker read it, once safe, no retainer was credited with it. If a customer paid it as a retainer, the Worker's logs under \`retain\` and \`retainer\` say why it was not credited: refund it to \`${payer}\` from the revenue account. If MultiAgency sent it, close this issue.`,
});

const fundingsReadAlert = (account: string): Alert => ({
  title: `Reading fundings in ${account} keeps failing`,
  body: `The Worker has tried to read the \`Funded\` events of the client account \`${account}\` for a quarter of an hour of its day without reading them, so a funding whose page never told the Worker stays unrecorded. Check that the chain's RPC answers \`eth_getLogs\`.`,
});

const unfiledAlert = (log: Log, key: string): Alert => ({
  title: `Funding ${log.transactionHash} in ${log.address} is for no budget the Contractor filed`,
  body: `The client account \`${log.address}\` emitted a \`Funded\` event in transaction \`${log.transactionHash}\` for the budget key \`${key}\`, and the Contractor has filed no budget under that key, so it cannot record it. Find whose budget it is, then record it or give the money back.`,
});

const revenueReadAlert = (revenue: string): Alert => ({
  title: `Reading transfers into ${revenue} keeps failing`,
  body: `The Worker has tried to read the USDC transfers into the revenue account \`${revenue}\` for a quarter of an hour of its day without reading them, so a transfer that matches no retainer goes untold. Check that the chain's RPC answers \`eth_getLogs\` and \`eth_getBlockByNumber\`; the Worker's logs say why under \`alert\`. It resumes from the last block it read.`,
});

const owed = (budget: Budget, who: string): number[] =>
  budget.hired.filter(
    (job) => jobAt(budget, job).kind !== "Build" && enabled(budget, { type: "release", job, tx: "unsent", who }, "Contractor"),
  );

const buildJobs = (budget: Budget): number[] =>
  budget.hired.filter((job) => jobAt(budget, job).kind === "Build" && jobAt(budget, job).status === "Committed" && isAddress(jobAt(budget, job).agent));

const owedBuild = (budget: Budget, who: string): number[] =>
  buildJobs(budget).filter((job) => enabled(budget, { type: "release", job, tx: "unsent", who }, "Contractor"));

const UNITS_PER_CENT = 10_000n;

const ACCOUNT_STEPS = ["fund", "commit", "release", "settle", "refund"] as const;
const FUNDING_JOB = 0;
type AccountStep = (typeof ACCOUNT_STEPS)[number];

type AccountCallState = "sent" | "done" | "reverted";
const ACCOUNT_CALL_STATES: readonly AccountCallState[] = ["sent", "done", "reverted"];
const DAY_MS = 86_400_000;
interface AccountFunding {
  readonly job: number;
  readonly funder: string;
  readonly account: string;
  readonly periodEnd: number;
}
const GRACE_MS = 3 * DAY_MS;
const STOP_CHECKS_A_DAY = 96;
const STOP_RETRIES_A_DAY = 1440;

// spec/index.md, "Only the customer who paid the budget's retainer funds it, once, a positive amount for a period that ends after today"
const tooLate = (budget: Budget, account: string, cents: number, periodEnd: number, day: number): string | undefined =>
  day <= budget.now && enabled(budget, { type: "fund", amount: cents, periodEnd: budget.now + 1, who: account }, "Customer")
    ? `this budget's week ends at ${new Date(periodEnd * 1000).toISOString()}, too soon to hire anyone in it; fund next week's budget`
    : undefined;

const hexOf = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

const keyedHash = async (secret: string, text: string): Promise<string> => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hexOf(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
};

const BUDGET_TABLES = [
  "CREATE TABLE IF NOT EXISTS budget_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS budget_clock (id INTEGER PRIMARY KEY CHECK (id = 0), origin_ms INTEGER NOT NULL)",
  PAYMENTS_TABLE,
  "CREATE TABLE IF NOT EXISTS books_written (seq INTEGER PRIMARY KEY REFERENCES budget_events (seq), transaction_id TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS books_signed (seq INTEGER PRIMARY KEY REFERENCES budget_events (seq), transaction_id TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS payouts (job INTEGER PRIMARY KEY, signed TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS fundings (transaction_id TEXT PRIMARY KEY, answer TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS stops (transaction_id TEXT PRIMARY KEY, answer TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS escrow_period (id INTEGER PRIMARY KEY CHECK (id = 0), period_end INTEGER NOT NULL, funder TEXT NOT NULL, account TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS refused_fundings (seq INTEGER PRIMARY KEY AUTOINCREMENT, funder TEXT NOT NULL, account TEXT NOT NULL, period_end INTEGER NOT NULL, UNIQUE (funder, account))",
  "CREATE TABLE IF NOT EXISTS escrow_calls (job INTEGER NOT NULL, step TEXT NOT NULL, signed TEXT NOT NULL, done INTEGER NOT NULL, settled_ms INTEGER, PRIMARY KEY (job, step))",
  "CREATE TABLE IF NOT EXISTS merges (job INTEGER PRIMARY KEY, evidence TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS claimants (job INTEGER PRIMARY KEY, user INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS held_merges (job INTEGER PRIMARY KEY, merge TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS signed_funding (id INTEGER PRIMARY KEY CHECK (id = 0), funding TEXT NOT NULL, signature TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS budget_key (id INTEGER PRIMARY KEY CHECK (id = 0), key TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS key_filed (id INTEGER PRIMARY KEY CHECK (id = 0))",
  "CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY CHECK (id = 0), slug TEXT NOT NULL, repository INTEGER NOT NULL, installation INTEGER NOT NULL, url TEXT, retry_ms INTEGER)",
  "CREATE TABLE IF NOT EXISTS board_cards (job INTEGER PRIMARY KEY, placed TEXT)",
  "CREATE TABLE IF NOT EXISTS writing (id INTEGER PRIMARY KEY CHECK (id = 0), delayed INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS escrow_jobs (job INTEGER PRIMARY KEY, job_id TEXT NOT NULL)",
];

class BudgetStore implements Logs, Outbox {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly dayMs: number,
  ) {}


  delayed(): boolean {
    return this.storage.sql.exec<{ delayed: number }>("SELECT delayed FROM writing WHERE id = 0").toArray()[0]?.delayed === 1;
  }

  delay(delayed: boolean): void {
    this.storage.sql.exec("INSERT INTO writing (id, delayed) VALUES (0, ?) ON CONFLICT (id) DO UPDATE SET delayed = excluded.delayed", delayed ? 1 : 0);
  }

  place(): Place | undefined {
    const [row] = this.storage.sql
      .exec<{ slug: string; repository: number; installation: number; url: string | null; retry_ms: number | null }>("SELECT slug, repository, installation, url, retry_ms FROM board WHERE id = 0")
      .toArray();
    if (row === undefined) return undefined;
    const refused = row.retry_ms !== null && row.retry_ms > Date.now();
    return { slug: row.slug, repository: row.repository, installation: row.installation, board: row.url ?? (refused ? null : undefined), retryAt: refused ? (row.retry_ms ?? undefined) : undefined };
  }

  locate({ slug, id, installation }: Retained): void {
    this.storage.sql.exec(
      "INSERT INTO board (id, slug, repository, installation) VALUES (0, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET slug = excluded.slug, installation = excluded.installation",
      slug,
      id,
      installation,
    );
  }

  boardMade(board: string | null, retryAt: number | undefined): void {
    this.storage.sql.exec("UPDATE board SET url = ?, retry_ms = ? WHERE id = 0", board, retryAt ?? null);
  }

  cards(): Card[] {
    return this.storage.sql
      .exec<{ job: number; placed: string | null }>("SELECT job, placed FROM board_cards ORDER BY job")
      .toArray()
      .map((row) => ({ job: row.job, placed: (row.placed ?? undefined) as Column | undefined }));
  }

  card(job: number): void {
    this.storage.sql.exec("INSERT INTO board_cards (job) VALUES (?) ON CONFLICT DO NOTHING", job);
  }

  carded(job: number, placed: Column): void {
    this.storage.sql.exec("UPDATE board_cards SET placed = ? WHERE job = ?", placed, job);
  }

  accountPeriodEnd(): number | undefined {
    const [row] = this.storage.sql.exec<{ period_end: number }>("SELECT period_end FROM escrow_period WHERE id = 0").toArray();
    return row?.period_end;
  }

  accountFunder(): string | undefined {
    const [row] = this.storage.sql.exec<{ funder: string }>("SELECT funder FROM escrow_period WHERE id = 0").toArray();
    return row?.funder;
  }

  accountContract(): string | undefined {
    const [row] = this.storage.sql.exec<{ account: string }>("SELECT account FROM escrow_period WHERE id = 0").toArray();
    return row?.account;
  }

  fundedUntil(periodEnd: number, funder: string, account: string): void {
    this.storage.sql.exec("INSERT INTO escrow_period (id, period_end, funder, account) VALUES (0, ?, ?, ?) ON CONFLICT DO NOTHING", periodEnd, funder, account);
    this.storage.sql.exec("DELETE FROM refused_fundings WHERE funder = ? AND account = ?", funder, account);
  }

  refusedFunding(periodEnd: number, funder: string, account: string): void {
    if (this.accountFunder() === funder && this.accountContract() === account) return;
    this.storage.sql.exec("INSERT INTO refused_fundings (funder, account, period_end) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", funder, account, periodEnd);
  }

  refusedFundings(): AccountFunding[] {
    return this.storage.sql
      .exec<{ seq: number; funder: string; account: string; period_end: number }>("SELECT seq, funder, account, period_end FROM refused_fundings ORDER BY seq")
      .toArray()
      .map((row) => ({ job: -row.seq, funder: row.funder, account: row.account, periodEnd: row.period_end }));
  }

  accountCall(job: number, step: AccountStep): { readonly signed: SignedCall; readonly state: AccountCallState; readonly settled: number } | undefined {
    const [row] = this.storage.sql
      .exec<{ signed: string; done: number; settled_ms: number | null }>("SELECT signed, done, settled_ms FROM escrow_calls WHERE job = ? AND step = ?", job, step)
      .toArray();
    return row === undefined ? undefined : { signed: JSON.parse(row.signed) as SignedCall, state: ACCOUNT_CALL_STATES[row.done] ?? "sent", settled: row.settled_ms ?? 0 };
  }

  escrowJob(job: number): bigint | undefined {
    const [row] = this.storage.sql.exec<{ job_id: string }>("SELECT job_id FROM escrow_jobs WHERE job = ?", job).toArray();
    return row === undefined ? undefined : BigInt(row.job_id);
  }

  keepEscrowJob(job: number, jobId: bigint): void {
    this.storage.sql.exec("INSERT INTO escrow_jobs (job, job_id) VALUES (?, ?) ON CONFLICT DO NOTHING", job, String(jobId));
  }

  keepAccountCall(job: number, step: AccountStep, signed: SignedCall): void {
    this.storage.sql.exec("INSERT INTO escrow_calls (job, step, signed, done) VALUES (?, ?, ?, 0)", job, step, JSON.stringify(signed));
  }

  settleAccountCall(job: number, step: AccountStep, state: "done" | "reverted"): void {
    this.storage.sql.exec("UPDATE escrow_calls SET done = ?, settled_ms = ? WHERE job = ? AND step = ?", ACCOUNT_CALL_STATES.indexOf(state), Date.now(), job, step);
  }

  holdsReverted(): boolean {
    return this.storage.sql.exec("SELECT 1 FROM escrow_calls WHERE done = ? LIMIT 1", ACCOUNT_CALL_STATES.indexOf("reverted")).toArray().length > 0;
  }

  claimant(job: number): number | undefined {
    const [row] = this.storage.sql.exec<{ user: number }>("SELECT user FROM claimants WHERE job = ?", job).toArray();
    return row?.user;
  }

  claimedBy(job: number, user: number): void {
    this.storage.sql.exec("INSERT INTO claimants (job, user) VALUES (?, ?) ON CONFLICT (job) DO NOTHING", job, user);
  }

  heldMerge(job: number): Merge | undefined {
    const [row] = this.storage.sql.exec<{ merge: string }>("SELECT merge FROM held_merges WHERE job = ?", job).toArray();
    return row === undefined ? undefined : (JSON.parse(row.merge) as Merge);
  }

  holdMerge(merge: Merge): void {
    this.storage.sql.exec("INSERT INTO held_merges (job, merge) VALUES (?, ?) ON CONFLICT (job) DO NOTHING", merge.job, JSON.stringify(merge));
  }

  dropHeldMerge(job: number): void {
    this.storage.sql.exec("DELETE FROM held_merges WHERE job = ?", job);
  }

  signedFunding(): { readonly funding: FundingAuthorization; readonly signature: string } | undefined {
    const [row] = this.storage.sql.exec<{ funding: string; signature: string }>("SELECT funding, signature FROM signed_funding WHERE id = 0").toArray();
    if (row === undefined) return undefined;
    const { units, ...rest } = JSON.parse(row.funding) as Omit<FundingAuthorization, "units"> & { readonly units: string };
    return { funding: { ...rest, units: BigInt(units) }, signature: row.signature };
  }

  signFunding(funding: FundingAuthorization, signature: string): void {
    this.storage.sql.exec("INSERT INTO signed_funding (id, funding, signature) VALUES (0, ?, ?) ON CONFLICT (id) DO UPDATE SET funding = excluded.funding, signature = excluded.signature", JSON.stringify({ ...funding, units: String(funding.units) }), signature);
  }

  dropAccountCall(job: number, step: AccountStep): void {
    this.storage.sql.exec("DELETE FROM escrow_calls WHERE job = ? AND step = ? AND done <> 1", job, step);
  }

  key(): string | undefined {
    const [row] = this.storage.sql.exec<{ key: string }>("SELECT key FROM budget_key WHERE id = 0").toArray();
    return row?.key;
  }

  fixKey(key: string): string {
    this.storage.sql.exec("INSERT INTO budget_key (id, key) VALUES (0, ?) ON CONFLICT (id) DO NOTHING", key);
    return this.key() ?? key;
  }

  keyFiled(): boolean {
    return this.storage.sql.exec("SELECT 1 FROM key_filed WHERE id = 0").toArray().length > 0;
  }

  fileKey(): void {
    this.storage.sql.exec("INSERT INTO key_filed (id) VALUES (0) ON CONFLICT (id) DO NOTHING");
  }

  merge(job: number): MergeEvidence | undefined {
    const [row] = this.storage.sql.exec<{ evidence: string }>("SELECT evidence FROM merges WHERE job = ?", job).toArray();
    return row === undefined ? undefined : (JSON.parse(row.evidence) as MergeEvidence);
  }

  pulls(): Map<number, string> {
    return new Map(
      this.storage.sql
        .exec<{ job: number; evidence: string }>("SELECT job, evidence FROM merges")
        .toArray()
        .map((row) => [row.job, (JSON.parse(row.evidence) as MergeEvidence).pullRequest]),
    );
  }

  merged(job: number, evidence: MergeEvidence): void {
    this.storage.sql.exec("INSERT INTO merges (job, evidence) VALUES (?, ?) ON CONFLICT (job) DO UPDATE SET evidence = excluded.evidence", job, JSON.stringify(evidence));
  }

  answered(kind: "fundings" | "stops", transaction: string): Answer | undefined {
    const [row] = this.storage.sql.exec<{ answer: string }>(`SELECT answer FROM ${kind} WHERE transaction_id = ?`, transaction).toArray();
    return row === undefined ? undefined : (JSON.parse(row.answer) as Answer);
  }

  answer(kind: "fundings" | "stops", transaction: string, answer: Answer): Answer {
    this.storage.sql.exec(`INSERT INTO ${kind} (transaction_id, answer) VALUES (?, ?)`, transaction, JSON.stringify(answer));
    return answer;
  }

  began(origin: number): void {
    this.storage.sql.exec("UPDATE budget_clock SET origin_ms = ? WHERE id = 0", origin);
  }

  payout(job: number): Signed | undefined {
    const [row] = this.storage.sql.exec<{ signed: string }>("SELECT signed FROM payouts WHERE job = ?", job).toArray();
    return row === undefined ? undefined : (JSON.parse(row.signed) as Signed);
  }

  keepPayout(job: number, signed: Signed): void {
    this.storage.sql.exec("INSERT INTO payouts (job, signed) VALUES (?, ?)", job, JSON.stringify(signed));
  }

  dropPayout(job: number): void {
    this.storage.sql.exec("DELETE FROM payouts WHERE job = ?", job);
  }

  private pending(limit: number): Logged[] {
    return this.storage.sql
      .exec<{ seq: number; event: string; by_role: string; signed: string | null }>(
        "SELECT e.seq, e.event, e.by_role, s.transaction_id AS signed FROM budget_events e LEFT JOIN books_signed s ON s.seq = e.seq WHERE e.seq NOT IN (SELECT seq FROM books_written) ORDER BY e.seq ASC LIMIT ?",
        limit,
      )
      .toArray()
      .map((row) => ({ seq: row.seq, event: JSON.parse(row.event) as unknown, by: row.by_role, ...(row.signed === null ? {} : { signed: row.signed }) }));
  }

  unwritten() {
    return Effect.sync(() => this.pending(-1));
  }

  hasUnwritten(): boolean {
    return this.pending(1).length > 0;
  }

  signed(seq: number, transaction: string) {
    return Effect.sync(() => void this.storage.sql.exec("INSERT INTO books_signed (seq, transaction_id) VALUES (?, ?)", seq, transaction));
  }

  unsigned(seq: number) {
    return Effect.sync(() => void this.storage.sql.exec("DELETE FROM books_signed WHERE seq = ?", seq));
  }

  written(seq: number, transaction: string) {
    return Effect.sync(() => {
      this.storage.sql.exec("INSERT INTO books_written (seq, transaction_id) VALUES (?, ?)", seq, transaction);
      this.storage.sql.exec("DELETE FROM books_signed WHERE seq = ?", seq);
    });
  }

  writtenIn(): string[] {
    return this.storage.sql.exec<{ transaction_id: string }>("SELECT DISTINCT transaction_id FROM books_written ORDER BY seq ASC").toArray().map((row) => row.transaction_id);
  }

  private kept(): Kept[] {
    return this.storage.sql
      .exec<{ event: string; by_role: string }>("SELECT event, by_role FROM budget_events ORDER BY seq ASC")
      .toArray()
      .map((row) => ({ event: JSON.parse(row.event) as unknown, by: row.by_role }));
  }

  read() {
    return Effect.sync(() => this.kept());
  }

  append(_id: string, { event, by }: Sent) {
    return Effect.sync(() =>
      this.storage.transactionSync(() => {
        this.storage.sql.exec("INSERT OR IGNORE INTO budget_clock (id, origin_ms) VALUES (0, ?)", Date.now());
        this.storage.sql.exec("INSERT INTO budget_events (event, by_role) VALUES (?, ?)", JSON.stringify(event), by);
      }),
    );
  }

  every() {
    return Effect.sync(() => [this.kept()]);
  }

  origin(now: number): number | undefined {
    const [stored] = this.storage.sql.exec<{ origin_ms: number }>("SELECT origin_ms FROM budget_clock WHERE id = 0").toArray();
    if (stored !== undefined) return stored.origin_ms;
    if (this.storage.sql.exec("SELECT 1 FROM budget_events LIMIT 1").toArray().length === 0) return undefined;
    const origin = Date.now() - now * this.dayMs;
    this.storage.sql.exec("INSERT INTO budget_clock (id, origin_ms) VALUES (0, ?)", origin);
    return origin;
  }

}

const OWN = "";

const REFUND = 0;

export class BudgetLedgerDO extends DurableObject<BudgetEnv> {
  private readonly dayMs: number;
  private readonly store: BudgetStore;
  private readonly desk: PaymentDesk;
  private readonly budgets: ManagedRuntime.ManagedRuntime<Budgets, never>;
  private readonly books: Books | undefined;
  private readonly payer: Payer | undefined;
  private readonly writer: AccountWriter | undefined;
  private readonly reader: ClientAccounts | undefined;
  private readonly operator: string | undefined;
  private scheduled = false;
  private writing: Promise<void> | undefined;
  private paying: Promise<void> | undefined;
  private confirming: Promise<void> | undefined;
  private arranging: Promise<void> | undefined;
  private noticing: Promise<void> | undefined;
  private noticedAt = 0;
  private readonly writes: Backoff;
  private readonly payouts: Backoff;
  private readonly holds: Backoff;
  private readonly troubled = new Set<Watched>();
  private readonly worked = new Set<Watched>();
  private readonly boards: Backoff;

  constructor(ctx: DurableObjectState, env: BudgetEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    const longest = Math.min(LAST_RETRY_MS, this.dayMs);
    this.writes = new Backoff(longest);
    this.payouts = new Backoff(longest);
    this.holds = new Backoff(longest);
    this.boards = new Backoff(longest);
    onChain(ctx, env.CHAIN, BUDGET_TABLES);
    this.store = new BudgetStore(ctx.storage, this.dayMs);
    this.desk = new PaymentDesk(ctx.storage, env);
    this.budgets = ManagedRuntime.make(Layer.effect(Budgets, budgetsIn(this.store)));
    const operator = operatorAddress(env);
    const lane = laneOf(this.env.SENDER, operator);
    this.books = chainBooks(env.BOOKS_ADDRESS, lane);
    this.payer = chainPayer(env, lane);
    this.writer = chainAccountWriter(env, lane);
    this.reader = chainClientAccounts(env);
    this.operator = operator;
  }

  private run<A, E>(effect: Effect.Effect<A, E, Budgets>): Promise<A> {
    return this.budgets.runPromise(effect);
  }

  private current(): Promise<Budget> {
    return this.run(Budgets.use((budgets) => budgets.get(OWN)));
  }

  private gated<A>(work: () => Promise<A>): Promise<A> {
    return this.ctx.blockConcurrencyWhile(work).finally(() => this.ctx.waitUntil(this.afterwards()));
  }

  private afterwards(): Promise<void> {
    return this.confirm()
      .then(() => this.pay())
      .then(() => this.write())
      .then(() => this.arrange())
      .then(() => this.noticeStop());
  }

  private noticeStop(): Promise<void> {
    if (Date.now() - this.noticedAt < this.dayMs / STOP_CHECKS_A_DAY) return Promise.resolve();
    this.noticedAt = Date.now();
    this.noticing ??= this.stopFromAccount().finally(() => {
      this.noticing = undefined;
    });
    return this.noticing;
  }

  // spec/index.md, "Story: Get back what is not spent"
  private async stopFromAccount(): Promise<void> {
    const customer = this.store.accountFunder();
    const at = this.account();
    const { reader } = this;
    if (customer === undefined || at === undefined || reader === undefined || (await this.current()).status !== "Active") return;
    const key = await this.key();
    const found = await Effect.runPromiseExit(
      reader.stoppedIn(at, customer, key).pipe(
        Effect.flatMap((transaction) => (transaction === undefined ? Effect.succeed(undefined) : reader.stopping(key, transaction))),
        Effect.catchTag("Unconfirmed", () => Effect.succeed("unconfirmed" as const)),
      ),
    );
    if (Exit.isFailure(found)) {
      this.failed("account", { account: at.address, step: "stop", failure: found.cause });
      return;
    }
    if (found.value === undefined) return;
    if (found.value === "unconfirmed") {
      this.noticedAt = 0;
      const next = Date.now() + Math.max(this.dayMs / STOP_RETRIES_A_DAY, FIRST_RETRY_MS);
      const set = await this.ctx.storage.getAlarm();
      if (set === null || set > next) await this.ctx.storage.setAlarm(next);
      return;
    }
    const id = this.name();
    const stopping = found.value;
    await this.gated(() => this.stopped(id, `/api/budgets/${id}/stop`, stopping));
  }

  private name(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("a budget's Durable Object is reached by its budget's id");
    return name;
  }

  private confirm(): Promise<void> {
    this.confirming ??= this.confirmHeld().finally(() => {
      this.confirming = undefined;
    });
    return this.confirming;
  }

  // spec/index.md, "Only a customer pays a retainer, a positive amount, and only the budget's customer once there is one"
  private async confirmHeld(): Promise<void> {
    if (this.holds.waiting() || this.desk.unconfirmed().length === 0) return;
    const id = this.name();
    await this.ctx.blockConcurrencyWhile(async () => {
      if (await this.desk.confirm(this.holder(id, `/api/budgets/${id}/retain`))) this.holds.succeeded();
      else this.holds.failed();
      await this.schedule(await this.current());
    });
  }

  private pay(): Promise<void> {
    this.paying ??= this.payOwed().finally(() => {
      this.paying = undefined;
    });
    return this.paying;
  }

  // spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget"
  private async payOwed(): Promise<void> {
    const { payer, writer, operator } = this;
    if ((payer === undefined && writer === undefined) || operator === undefined || this.payouts.waiting()) return;
    const budget = await this.ctx.blockConcurrencyWhile(() => this.settle());
    let unpaid = 0;
    if (payer !== undefined) {
      for (const job of owed(budget, operator)) {
        if (!(await this.payJob(payer, operator, job))) unpaid += 1;
      }
    }
    if (writer !== undefined) {
      if (this.toFund(budget) && (await this.fundInAccount(writer)) === undefined) unpaid += 1;
      for (const job of this.toCommit(budget)) {
        if ((await this.commitInAccount(writer, budget, job)) === false) unpaid += 1;
      }
      for (const job of this.toRelease(budget, operator)) {
        if ((await this.releaseFromAccount(writer, operator, job)) === false) unpaid += 1;
      }
      for (const job of this.toSettle(budget)) {
        if ((await this.settleInAccount(writer, job)) === false) unpaid += 1;
      }
      const funded = this.funded();
      if (this.toRefund(budget) && funded !== undefined && (await this.refundInAccount(writer, funded)) === false) unpaid += 1;
      for (const refused of this.refusedDue()) {
        if ((await this.refundInAccount(writer, refused)) === false) unpaid += 1;
      }
    }
    if (unpaid === 0) this.payouts.succeeded();
    else this.payouts.failed();
    await this.ctx.blockConcurrencyWhile(async () => this.schedule(await this.settle()));
    await this.report("payout");
    await this.report("account");
  }

  private trouble(watched: Watched, about: Readonly<Record<string, unknown>>): void {
    this.troubled.add(watched);
    this.failed(watched, about);
  }

  private failed(what: string, about: Readonly<Record<string, unknown>>): void {
    const key = this.store.key();
    logError(what, { budget: this.name(), ...(key === undefined ? {} : { key }), ...about });
  }

  // spec/index.md, "A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  private async report(watched: Watched): Promise<void> {
    const failed = this.troubled.delete(watched);
    const worked = this.worked.delete(watched);
    if (!failed && !worked) return;
    const alert = WATCHED[watched](await this.key());
    const alerts = this.env.ALERTS.getByName("alerts");
    await (failed ? alerts.failed(alert, false) : alerts.cleared(alert.title)).catch((error: unknown) => this.failed("alert", { alert: alert.title, failure: error }));
  }

  private async refused(job: number, step: AccountStep): Promise<void> {
    const transaction = this.store.accountCall(job, step)?.signed.transaction ?? "";
    this.failed("account", { job, step, transaction, failure: "the client account refused the call: it is tried anew tomorrow" });
    const alert = revertAlert(await this.key(), job, step, transaction);
    await this.env.ALERTS.getByName("alerts")
      .failed(alert, true)
      .catch((error: unknown) => this.failed("alert", { alert: alert.title, failure: error }));
  }

  private async unreverted(): Promise<void> {
    if (this.store.holdsReverted()) return;
    const title = revertTitle(await this.key());
    await this.env.ALERTS.getByName("alerts")
      .cleared(title)
      .catch((error: unknown) => this.failed("alert", { alert: title, failure: error }));
  }

  private async payJob(payer: Payer, operator: string, job: number): Promise<boolean> {
    let signed = this.store.payout(job);
    if (signed === undefined) {
      const { kind, agent, fee } = jobAt(await this.current(), job);
      const exit = await Effect.runPromiseExit(payer.sign({ to: agent, cents: fee }));
      if (Exit.isFailure(exit)) {
        const failure = Cause.squash(exit.cause);
        if (failure instanceof NotAnAddress) this.failed("payout", { job, kind, agent, failure });
        else this.trouble("payout", { job, agent, failure });
        return false;
      }
      signed = exit.value;
      this.store.keepPayout(job, signed);
    }
    const sent = await Effect.runPromiseExit(payer.send(signed));
    if (Exit.isFailure(sent)) {
      this.trouble("payout", { job, transaction: signed.transaction, failure: sent.cause });
      return false;
    }
    if (sent.value === "failed") {
      this.store.dropPayout(job);
      this.trouble("payout", { job, transaction: signed.transaction, failure: "the transfer ran and failed: a new one is signed" });
    }
    if (sent.value !== "paid") return false;
    this.worked.add("payout");
    return this.released(job, signed.transaction, operator);
  }

  private released(job: number, tx: string, operator: string): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.settle();
      return this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "release", job, tx, who: operator }, paymaster(operator)))).then(
        () => true,
        (error: unknown) => {
          this.trouble("payout", { job, transaction: tx, step: "release", failure: error });
          return false;
        },
      );
    });
  }

  private accountDue(job: number, step: AccountStep): boolean {
    const kept = this.store.accountCall(job, step);
    if (kept?.state === "reverted") return Math.floor(Date.now() / DAY_MS) > Math.floor(kept.settled / DAY_MS);
    return kept?.state !== "done";
  }

  private parked(budget: Budget): boolean {
    return budget.hired.some((job) => jobAt(budget, job).kind === "Build" && ACCOUNT_STEPS.some((step) => this.store.accountCall(job, step)?.state === "reverted" && !this.accountDue(job, step)));
  }

  private toFund(budget: Budget): boolean {
    return budget.status === "Unfunded" && this.store.signedFunding() !== undefined && this.accountDue(FUNDING_JOB, "fund");
  }

  // spec/index.md, "Story: Fund a budget"
  private async fundCall(): Promise<AccountCall | undefined> {
    const signed = this.store.signedFunding();
    return signed === undefined ? undefined : { label: "Smart Contractor fund the budget", to: signed.funding.account, data: fundData(signed.funding, signed.signature), gas: FUND_GAS };
  }

  private fundInAccount(writer: AccountWriter): Promise<SignedCall | "parked" | undefined> {
    return this.callAccount(writer, FUNDING_JOB, "fund", () => this.fundCall());
  }

  private toCommit(budget: Budget): number[] {
    if (this.store.accountPeriodEnd() === undefined) return [];
    return buildJobs(budget).filter((job) => this.accountDue(job, "commit"));
  }

  private toRelease(budget: Budget, operator: string): number[] {
    return owedBuild(budget, operator).filter(
      (job) => this.store.accountCall(job, "commit")?.state === "done" && this.store.merge(job) !== undefined && (this.accountDue(job, "release") || this.store.accountCall(job, "release")?.state === "done"),
    );
  }

  private accountDeadline(budget: Budget, job: number): number | undefined {
    const origin = this.store.origin(budget.now);
    const periodEnd = this.store.accountPeriodEnd();
    if (origin === undefined || periodEnd === undefined) return undefined;
    return Math.min(periodEnd, Math.floor((origin + (jobAt(budget, job).deadline + 1) * this.dayMs) / 1000));
  }

  private unsettled(budget: Budget): number[] {
    return budget.hired.filter(
      (job) => jobAt(budget, job).kind === "Build" && this.store.accountCall(job, "commit")?.state === "done" && this.store.accountCall(job, "release")?.state !== "done" && this.accountDue(job, "settle"),
    );
  }

  private accountExpiry(budget: Budget, job: number): number | undefined {
    const deadline = this.accountDeadline(budget, job);
    return deadline === undefined ? undefined : deadline * 1000 + GRACE_MS;
  }

  private settleAt(budget: Budget, job: number): number | undefined {
    const expiry = this.accountExpiry(budget, job);
    return expiry === undefined ? undefined : expiry + EXPIRY_MARGIN_MS;
  }

  // spec/index.md, "Story: Get back what is not spent"
  private toSettle(budget: Budget): number[] {
    return this.unsettled(budget).filter((job) => (this.settleAt(budget, job) ?? Infinity) <= Date.now());
  }

  private nextExpiry(budget: Budget): number | undefined {
    const ahead = this.unsettled(budget)
      .map((job) => this.settleAt(budget, job))
      .filter((at): at is number => at !== undefined && at > Date.now());
    return ahead.length === 0 ? undefined : Math.min(...ahead);
  }

  // spec/index.md, "Nobody has to ask for what is not spent"
  private toRefund(budget: Budget): boolean {
    const periodEnd = this.store.accountPeriodEnd();
    return budget.status === "Ended" && this.store.accountFunder() !== undefined && periodEnd !== undefined && Date.now() > periodEnd * 1000 && this.accountDue(REFUND, "refund");
  }

  private account(kept = this.store.accountContract()): AccountAt | undefined {
    if (kept === undefined || this.reader === undefined) return undefined;
    const at = this.reader.known.find(({ address }) => address === kept);
    if (at === undefined) this.trouble("account", { account: kept, failure: "the budget's client account is not configured, current or retired" });
    return at;
  }

  private async inactiveInAccount(): Promise<boolean> {
    const customer = this.store.accountFunder();
    const at = this.account();
    if (customer === undefined || at === undefined || this.reader === undefined) return false;
    const held = await Effect.runPromiseExit(this.reader.budget(at, customer, await this.key()));
    if (Exit.isFailure(held)) {
      this.failed("account", { account: at.address, step: "budget", failure: held.cause });
      return false;
    }
    return held.value.status !== ACCOUNT_ACTIVE;
  }

  private async notHiring(id: string, error = `budget ${id} is stopped, closed or ended in the client account, so it hires nobody`): Promise<Answer> {
    return this.gated(async () => {
      await this.settle();
      return { status: 409, body: { ok: false, error, ...(await this.snapshot(id)) }, headers: {} };
    });
  }

  private funded(): AccountFunding | undefined {
    const [funder, account, periodEnd] = [this.store.accountFunder(), this.store.accountContract(), this.store.accountPeriodEnd()];
    return funder === undefined || account === undefined || periodEnd === undefined ? undefined : { job: REFUND, funder, account, periodEnd };
  }

  // spec/index.md, "Nobody has to ask for what is not spent"
  private refusedDue(): AccountFunding[] {
    return this.store.refusedFundings().filter(({ job, periodEnd }) => Date.now() > periodEnd * 1000 && this.accountDue(job, "refund"));
  }

  private refusedAt(): number | undefined {
    if (this.writer === undefined) return undefined;
    const tomorrow = (Math.floor(Date.now() / DAY_MS) + 1) * DAY_MS;
    const at = this.store
      .refusedFundings()
      .filter(({ job }) => this.store.accountCall(job, "refund")?.state !== "done")
      .map(({ job, periodEnd }) => (this.accountDue(job, "refund") ? Math.max(periodEnd * 1000 + 1, this.payouts.next()) : tomorrow));
    return at.length === 0 ? undefined : Math.min(...at);
  }

  private async refundInAccount(writer: AccountWriter, { job, funder: customer, account, periodEnd }: AccountFunding): Promise<boolean | "parked"> {
    const at = this.account(account);
    if (at === undefined || this.reader === undefined) return false;
    const budgetKey = await this.key();
    const { reader } = this;
    const refunded = await this.callAccount(writer, job, "refund", async () => {
      const now = await Effect.runPromiseExit(reader.now());
      if (Exit.isFailure(now) || now.value <= BigInt(periodEnd)) return undefined;
      return { label: "Smart Contractor refund uncommitted", to: at.address, data: refundUncommittedData(customer, budgetKey), gas: REFUND_GAS };
    });
    if (refunded !== "parked") return refunded !== undefined;
    const held = await Effect.runPromiseExit(this.reader.budget(at, customer, budgetKey));
    if (Exit.isFailure(held)) {
      this.trouble("account", { account: at.address, step: "budget", failure: held.cause });
      return refunded;
    }
    if (held.value.status === ACCOUNT_ACTIVE) {
      await this.refused(job, "refund");
      return refunded;
    }
    this.store.settleAccountCall(job, "refund", "done");
    return true;
  }

  private async callAccount(writer: AccountWriter, job: number, step: AccountStep, make: () => Promise<AccountCall | undefined>): Promise<SignedCall | "parked" | undefined> {
    const sent = await this.sendAccount(writer, job, step, make);
    return sent?.outcome === "done" ? sent.signed : sent?.outcome === "reverted" ? "parked" : undefined;
  }

  private async sendAccount(writer: AccountWriter, job: number, step: AccountStep, make: () => Promise<AccountCall | undefined>): Promise<{ readonly signed: SignedCall; readonly outcome: CallOutcome } | undefined> {
    const kept = this.store.accountCall(job, step);
    const retried = kept?.state === "reverted";
    if (kept?.state === "done") return { signed: kept.signed, outcome: "done" };
    if (kept?.state === "reverted") this.store.dropAccountCall(job, step);
    let signed = kept?.state === "sent" ? kept.signed : undefined;
    if (signed === undefined) {
      const call = await make();
      if (call === undefined) return undefined;
      const exit = await Effect.runPromiseExit(writer.sign(call));
      if (Exit.isFailure(exit)) {
        this.trouble("account", { account: call.to, job, step, failure: exit.cause });
        return undefined;
      }
      signed = exit.value;
      this.store.keepAccountCall(job, step, signed);
    }
    const sent = await Effect.runPromiseExit(writer.send(signed));
    if (Exit.isFailure(sent)) {
      this.trouble("account", { account: signed.to, job, step, transaction: signed.transaction, failure: sent.cause });
      return undefined;
    }
    if (sent.value === "failed") {
      this.store.dropAccountCall(job, step);
      this.trouble("account", { account: signed.to, job, step, transaction: signed.transaction, failure: "the call failed: a new one is signed" });
    }
    if (sent.value === "done" || sent.value === "reverted") this.store.settleAccountCall(job, step, sent.value);
    if (sent.value === "done") this.worked.add("account");
    if (sent.value === "done" && retried) await this.unreverted();
    return { signed, outcome: sent.value };
  }

  private async commitInAccount(writer: AccountWriter, budget: Budget, job: number): Promise<boolean | "parked"> {
    const committed = await this.callAccount(writer, job, "commit", async () => {
      const { agent, fee } = jobAt(budget, job);
      const until = this.accountDeadline(budget, job);
      const customer = this.store.accountFunder();
      const at = this.account();
      const to = await this.agentAddress(agent);
      if (until === undefined || customer === undefined || at === undefined || to === undefined) {
        this.trouble("account", { account: at?.address, job, step: "commit", agent, deadline: until, funder: customer, failure: "no deadline, funder, client account or agent address to commit with" });
        return undefined;
      }
      const budgetKey = await this.key();
      const data = commitData(customer, budgetKey, job, to, BigInt(fee) * UNITS_PER_CENT, until, `Smart Contractor budget ${budgetKey} job ${job}`);
      return { label: `Smart Contractor commit job ${job}`, to: at.address, data, gas: COMMIT_GAS };
    });
    if (committed === "parked") await this.refused(job, "commit");
    return committed === "parked" ? committed : committed !== undefined;
  }

  private async releaseFromAccount(writer: AccountWriter, operator: string, job: number): Promise<boolean | "parked"> {
    const released = await this.callAccount(writer, job, "release", async () => {
      const merge = this.store.merge(job);
      const customer = this.store.accountFunder();
      const at = this.account();
      const jobId = await this.accountJob(job);
      if (merge === undefined || customer === undefined || at === undefined || jobId === undefined || this.reader === undefined) return undefined;
      const expiry = this.accountExpiry(await this.current(), job);
      if (expiry === undefined || !completable(Date.now(), expiry)) {
        this.trouble("account", { account: at.address, job, step: "release", expiry, failure: "too close to the ERC-8183 job's expiry to complete it" });
        return undefined;
      }
      const kernel = await Effect.runPromiseExit(this.reader.kernelJob(at, jobId));
      if (Exit.isFailure(kernel)) {
        this.trouble("account", { account: at.address, job, step: "status", failure: kernel.cause });
        return undefined;
      }
      if (kernel.value.status !== KERNEL.funded && kernel.value.status !== KERNEL.submitted) {
        this.trouble("account", { account: at.address, job, step: "release", status: kernel.value.status, failure: "the ERC-8183 job is neither funded nor submitted, so it cannot be completed" });
        return undefined;
      }
      const data = completeData(customer, await this.key(), job, await evidenceOf(merge));
      return { label: `Smart Contractor release job ${job}`, to: at.address, data, gas: COMPLETE_GAS };
    });
    if (released === "parked") {
      await this.refused(job, "release");
      return released;
    }
    return released !== undefined && this.released(job, released.transaction, operator);
  }

  private async settleInAccount(writer: AccountWriter, job: number): Promise<boolean | "parked"> {
    const customer = this.store.accountFunder();
    const at = this.account();
    if (customer === undefined || at === undefined || this.reader === undefined) return false;
    const budgetKey = await this.key();
    const settled = await this.callAccount(writer, job, "settle", async () => ({ label: `Smart Contractor settle job ${job}`, to: at.address, data: settleData(customer, budgetKey, job), gas: SETTLE_GAS }));
    if (settled !== "parked") return settled !== undefined;
    const elsewhere = await Effect.runPromiseExit(this.reader.settled(at, customer, budgetKey, job));
    if (Exit.isFailure(elsewhere)) {
      this.trouble("account", { account: at.address, job, step: "settled", failure: elsewhere.cause });
      return settled;
    }
    if (!elsewhere.value) {
      await this.refused(job, "settle");
      return settled;
    }
    this.store.settleAccountCall(job, "settle", "done");
    return true;
  }

  private async agentAddress(agent: string): Promise<string | undefined> {
    if (isAddress(agent)) return agent;
    this.trouble("account", { step: "agent", agent, failure: "the agent's account is not an address" });
    return undefined;
  }

  private async accountJob(job: number): Promise<bigint | undefined> {
    const customer = this.store.accountFunder();
    const at = this.account();
    if (this.reader === undefined || customer === undefined || at === undefined) return undefined;
    const found = await Effect.runPromiseExit(this.reader.jobId(at, customer, await this.key(), job));
    if (Exit.isFailure(found)) {
      this.trouble("account", { account: at.address, job, step: "job", failure: found.cause });
      return undefined;
    }
    return found.value === 0n ? undefined : found.value;
  }

  private write(): Promise<void> {
    this.writing ??= this.drain().finally(() => {
      this.writing = undefined;
    });
    return this.writing;
  }

  private arrange(): Promise<void> {
    this.arranging ??= this.arrangeBoard().finally(() => {
      this.arranging = undefined;
    });
    return this.arranging;
  }

  // spec/index.md, "A budget has a board only once its retainer is paid"; spec/index.md, "A job's card is in one column by the job's status: proposed until hired, hired until merged, merged until paid, then paid or expired"
  private boardOwed(budget: Budget): { readonly place: Place; readonly moves: readonly (Card & { readonly column: Column })[] } | undefined {
    const place = this.store.place();
    if (place === undefined || place.board === null || !boarded(budget) || this.env.GITHUB_APP_PRIVATE_KEY === undefined) return undefined;
    const moves = this.store
      .cards()
      .map((card) => ({ ...card, column: column(jobAt(budget, card.job)) }))
      .filter((card) => card.placed !== card.column);
    return place.board === undefined || moves.length > 0 ? { place, moves } : undefined;
  }

  // spec/index.md, "Story: See where each job stands"
  private async arrangeBoard(): Promise<void> {
    const owed = this.boardOwed(await this.current());
    if (owed === undefined || this.boards.waiting()) return;
    const { place, moves } = owed;
    const budget = this.name();
    const ask = async (): Promise<{ readonly arranged: Arranged; readonly wanted: readonly (Wanted & { readonly job: number })[] }> => {
      const posted = new Map((await this.env.POSTS.getByName("posts").ofBudget(budget)).map((post) => [post.job, post]));
      const wanted = moves.flatMap((move) => {
        const post = posted.get(move.job);
        return post === undefined ? [] : [{ job: move.job, card: cardOf(budget, move.job, post.kind), content: post.content, column: move.column }];
      });
      return { arranged: await this.env.BOARDS.getByName(String(place.repository)).arrange(place.slug, place.repository, place.installation, wanted), wanted };
    };
    const { arranged, wanted } = await ask().catch((error: unknown) => {
      this.failed("boards", { failure: error });
      return { arranged: { ok: false } as const, wanted: [] };
    });
    await this.ctx.blockConcurrencyWhile(async () => {
      if (arranged.ok) {
        this.store.boardMade(arranged.board, arranged.retryAt);
        const settled = new Set(arranged.settled);
        for (const want of wanted) if (settled.has(want.card)) this.store.carded(want.job, want.column);
        this.boards.succeeded();
      } else {
        this.boards.failed();
      }
      await this.schedule(await this.current());
    });
  }

  // spec/index.md, "Story: Trust the money"
  private async drain(): Promise<void> {
    if (this.books === undefined || !this.store.hasUnwritten() || this.writes.waiting()) return;
    const exit = await Effect.runPromiseExit(publish(await this.key(), this.store, this.books));
    if (Exit.isSuccess(exit)) {
      this.writes.succeeded();
      this.worked.add("books");
    } else {
      this.trouble("books", { failure: exit.cause });
      this.writes.failed();
    }
    await this.schedule(await this.current());
    await this.report("books");
  }

  private clockAt(budget: Budget): number | undefined {
    const origin = this.store.origin(budget.now);
    const day = nextDueDay(budget);
    return origin === undefined || day === undefined ? undefined : origin + day * this.dayMs;
  }

  private writeAt(): number | undefined {
    return this.books === undefined || !this.store.hasUnwritten() ? undefined : this.writes.next();
  }

  private boardAt(budget: Budget): number | undefined {
    if (this.boardOwed(budget) !== undefined) return this.boards.next();
    return boarded(budget) ? this.store.place()?.retryAt : undefined;
  }

  private payAt(budget: Budget): number | undefined {
    if (this.operator === undefined) return undefined;
    const own = this.payer !== undefined && owed(budget, this.operator).length > 0;
    const build = this.writer !== undefined && (this.toFund(budget) || this.toCommit(budget).length > 0 || this.toRelease(budget, this.operator).length > 0 || this.toSettle(budget).length > 0 || this.toRefund(budget));
    const tomorrow = this.writer !== undefined && this.parked(budget) ? (Math.floor(Date.now() / DAY_MS) + 1) * DAY_MS : undefined;
    const expiry = this.writer === undefined ? undefined : this.nextExpiry(budget);
    const retry = own || build ? this.payouts.next() : undefined;
    const at = Math.min(retry ?? Infinity, tomorrow ?? Infinity, expiry ?? Infinity);
    return at === Infinity ? undefined : at;
  }

  // spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
  async key(): Promise<string> {
    const key = this.store.key() ?? this.store.fixKey(await keyedHash(this.env.BUDGET_KEY_SECRET, this.name()));
    if (!this.store.keyFiled()) {
      await this.env.FUNDINGS.getByName("fundings").filed(key, this.name());
      this.store.fileKey();
    }
    return key;
  }

  // spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
  private async shownTo(caller: Caller, id: string): Promise<BudgetSnapshot | Record<string, never>> {
    const snapshot = await this.snapshot(id);
    return budgetShown(false, caller.by === "Contractor", snapshot.budget.customer !== "" && caller.who === snapshot.budget.customer) ? snapshot : {};
  }

  private async snapshot(id: string): Promise<BudgetSnapshot> {
    const { budget, log } = await this.run(Budgets.use((budgets) => Effect.all({ budget: budgets.get(OWN), log: budgets.log(OWN) })));
    const board = this.store.place()?.board ?? null;
    const answered: BudgetSnapshot = JSON.parse(JSON.stringify({ id, key: await this.key(), budget, log, board, written: this.store.writtenIn(), delayed: this.store.delayed() }));
    return answered;
  }

  private async schedule(budget: Budget): Promise<void> {
    const holdAt = this.desk.unconfirmed().length === 0 ? undefined : this.holds.next();
    const started = this.store.origin(budget.now) !== undefined;
    const refundAt = this.refusedAt();
    if (!started && holdAt === undefined && refundAt === undefined) return;
    const due = [holdAt, refundAt, ...(started ? [this.clockAt(budget), this.payAt(budget), this.writeAt(), this.boardAt(budget)] : [])].filter((at) => at !== undefined);
    if (due.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...due));
    this.scheduled = true;
  }

  // spec/index.md, "Time passes"
  private async settle(): Promise<Budget> {
    const budget = await this.current();
    const origin = this.store.origin(budget.now);
    const days = origin === undefined ? 0 : Math.floor((Date.now() - origin) / this.dayMs) - budget.now;
    const ticked = days > 0 ? await this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "tick", days }, clock))) : budget;
    const today = await this.sendDue(ticked);
    if (!this.scheduled || days > 0 || today !== ticked) await this.schedule(today);
    return today;
  }

  // spec/index.md, "Nobody has to ask for what is not spent"
  private async sendDue(budget: Budget): Promise<Budget> {
    let now = budget;
    for (const job of now.hired) {
      if (enabled(now, { type: "expire", job }, "Contractor") && this.unpaying(job)) now = await this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "expire", job }, clock)));
    }
    if (enabled(now, { type: "endPeriod" }, "Contractor")) now = await this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "endPeriod" }, clock)));
    return now;
  }

  private unpaying(job: number): boolean {
    if (this.store.payout(job) !== undefined || this.store.accountCall(job, "release") !== undefined) return false;
    const commit = this.store.accountCall(job, "commit")?.state;
    return commit === undefined || commit === "reverted" || this.store.accountCall(job, "settle")?.state === "done";
  }

  private step(pathname: string, body: Effect.Effect<unknown, Unreadable>, caller: Caller) {
    return this.run(
      posted(pathname, body, caller).pipe(
        Effect.flatMap((budget) => Effect.as(Effect.promise(() => this.schedule(budget)), { status: 200 as const })),
        Effect.catchTags({
          Unreadable: ({ status, error }) => Effect.succeed({ status, error }),
          NotThisSender: ({ path, as }) => Effect.succeed({ status: 403 as const, error: `${path} is sent as ${as}` }),
          NotAnEvent: ({ input }) => Effect.succeed({ status: 400 as const, error: `not what ${isRecord(input) ? String(input.type) : "the step"} carries` }),
          Rejected: (error) => Effect.succeed({ status: 409 as const, error: reason(error) }),
          NoRoute: () => Effect.succeed({ status: 404 as const, error: "not found" }),
        }),
      ),
    );
  }

  // spec/index.md, "Nobody has to ask for what is not spent"
  async refunds(): Promise<{ readonly account?: string; readonly active?: boolean; readonly calls: readonly ContractCall[] } | undefined> {
    const customer = this.store.accountFunder();
    const { reader } = this;
    const at = this.account(this.store.accountContract() ?? this.store.refusedFundings()[0]?.account);
    if (reader === undefined || at === undefined) return { calls: [] };
    const refused = this.store.refusedFundings().filter(({ account, job }) => account === at.address && this.store.accountCall(job, "refund")?.state !== "done");
    const key = await this.key();
    const budget = await this.current();
    const now = Math.floor(Date.now() / 1000);
    const read = Effect.gen(function* () {
      const held = customer === undefined ? undefined : yield* reader.budget(at, customer, key);
      const jobs = customer === undefined ? [] : yield* Effect.forEach(
        budget.hired.filter((job) => jobAt(budget, job).kind === "Build"),
        (job) =>
          Effect.gen(function* () {
            const jobId = yield* reader.jobId(at, customer, key, job);
            if (jobId === 0n || (yield* reader.settled(at, customer, key, job))) return [];
            return [{ job, ...(yield* reader.kernelJob(at, jobId)) }];
          }),
      );
      const strays = yield* Effect.forEach(refused, ({ funder }) => Effect.map(reader.budget(at, funder, key), (stray) => dueRefunds(at.address, funder, key, stray, [], now)));
      return { held, calls: [...(customer === undefined || held === undefined ? [] : dueRefunds(at.address, customer, key, held, jobs.flat(), now)), ...strays.flat()] };
    });
    const found = await Effect.runPromiseExit(read);
    if (Exit.isFailure(found)) {
      this.trouble("account", { account: at.address, step: "refunds", failure: found.cause });
      return undefined;
    }
    return { account: at.address, active: found.value.held?.status === ACCOUNT_ACTIVE, calls: found.value.calls };
  }

  // spec/work/index.md, "A budget's issues are shown delayed from when an unattended run's trouble is told until a run posts or may post nothing"
  issuesWritten(told: boolean, done: boolean): void {
    this.store.delay(delayedNow(this.store.delayed(), told, done));
  }

  async read(id: string): Promise<BudgetSnapshot> {
    return this.gated(async () => {
      await this.settle();
      return this.snapshot(id);
    });
  }

  // spec/index.md, "Story: See where each job stands"
  // spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App"
  async offers(posts: readonly { readonly job: number; readonly kind: JobKind }[]): Promise<{ job: number; offer: Offer }[]> {
    return this.gated(async () => {
      const budget = await this.settle();
      const available = posts.filter(({ job, kind }) => claimable(budget, job, kind));
      if (available.length === 0 || (await this.inactiveInAccount())) return [];
      return available.flatMap(({ job, kind }) => {
        if (this.unhirable(kind) !== undefined) return [];
        return [{ job, offer: { kind, fee: claimFee, due: this.due(budget, claimDeadline(budget, kind)) } }];
      });
    });
  }

  async stands(jobs: readonly number[]): Promise<{ readonly customer: string; readonly standings: Standing[] }> {
    return this.gated(async () => {
      const budget = await this.settle();
      const pulls = this.store.pulls();
      const standings: Standing[] = [];
      for (const job of jobs) {
        const at = jobAt(budget, job);
        const expires = this.expiry(budget, job);
        standings.push({
          job,
          kind: at.status === "Unhired" ? null : at.kind,
          column: columns[column(at)],
          status: at.status,
          fee: at.fee,
          agent: at.agent,
          pullRequest: pulls.get(job) ?? null,
          paid: at.status === "Paid" && at.tx !== "" ? at.tx : null,
          due: expires === undefined ? null : this.due(budget, at.deadline),
          expires: expires === undefined ? null : new Date(expires).toISOString(),
          escrow: (await this.escrow(job)) ?? null,
        });
      }
      return { customer: budget.customer, standings };
    });
  }

  async post(id: string, pathname: string, authorization: string | null, read: BodyRead): Promise<Answer> {
    const caller = await this.run(bearer(this.env.BEARER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    if (pathname === `/api/budgets/${id}/commit` && caller.by === "Contractor") {
      if (await this.inactiveInAccount()) return this.notHiring(id);
      const refusal = read.ok && isRecord(read.data) && read.data.kind === "Build" ? this.unhirable("Build") : undefined;
      if (refusal !== undefined) return this.notHiring(id, refusal);
    }
    return this.gated(async () => {
      await this.settle();
      const outcome = await this.step(pathname, carried(read), caller);
      if (outcome.status === 404) return { status: 404, body: { error: outcome.error }, headers: {} };
      if (outcome.status === 200) return { status: 200, body: { ok: true, ...(await this.shownTo(caller, id)) }, headers: {} };
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.shownTo(caller, id)) }, headers: {} };
      return { status: outcome.status, body: { ok: false, error: outcome.error }, headers: {} };
    });
  }

  override async alarm(): Promise<void> {
    this.scheduled = false;
    await this.ctx.blockConcurrencyWhile(async () => {
      const budget = await this.current();
      if ((this.clockAt(budget) ?? Infinity) <= Date.now()) await this.settle();
      else await this.schedule(budget);
    });
    await this.afterwards();
  }

  async retain(id: string, pathname: string, held: Held, repository: Retained | undefined): Promise<Answer> {
    return floored(() => this.retaining(id, pathname, held, repository));
  }

  private retaining(id: string, pathname: string, held: Held, repository: Retained | undefined): Promise<Answer> {
    return this.gated(() => this.desk.take(held, repository, this.holder(id, pathname)));
  }

  // spec/work/index.md, "On its own, the Contractor writes when the retainer is paid and when the budget is funded, and posts the highest-ranked checkable drafts: requested issues, then advisories, failing CI, outdated actions and dependencies"
  private async writeOnItsOwn(id: string): Promise<void> {
    const place = this.store.place();
    if (place === undefined) return;
    await this.env.WRITERS.getByName(id)
      .due(id, { slug: place.slug, id: place.repository, installation: place.installation })
      .catch((error: unknown) => this.failed("writers", { budget: id, failure: error }));
  }

  private holder(id: string, pathname: string): Holder {
    return {
      vetted: (held, repository) => notRetainer(this.env, repository, held.payer),
      refusal: async (held) => {
        const budget = await this.settle();
        if (!enabled(budget, { type: "retain", amount: retainerCents(this.env), who: held.payer }, "Customer")) return `retain is not allowed for this ${budget.status} budget from ${held.payer}`;
        await this.key();
        return undefined;
      },
      record: async (held) => {
        await this.settle();
        return this.step(pathname, Effect.succeed({ amount: retainerCents(this.env) }), payer(held.payer));
      },
      taken: async (_held, repository) => {
        if (repository !== undefined) this.store.locate(repository);
        await this.writeOnItsOwn(id);
        return { ...(await this.snapshot(id)) };
      },
      shown: async (held) => ({ ...(await this.shownTo(payer(held.payer), id)) }),
      failed: (what, about) => this.failed(what, about),
    };
  }

  private take(send: Effect.Effect<unknown, Rejected | NotTheCaller, Budgets>): Promise<boolean> {
    return this.gated(() => this.taking(send));
  }

  private async taking(send: Effect.Effect<unknown, Rejected | NotTheCaller, Budgets>): Promise<boolean> {
    await this.settle();
    const taken = await this.run(
      send.pipe(
        Effect.as(true),
        Effect.catchTags({ Rejected: () => Effect.succeed(false), NotTheCaller: ({ who }) => Effect.die(`${who} was sent as another caller`) }),
      ),
    );
    if (taken) await this.schedule(await this.current());
    return taken;
  }

  // spec/index.md, "Only the budget's customer merges a hired job's pull request, by the job's deadline"; spec/work/index.md, "A merge counts only for the Contractor's issues in the pull request's own repository that it closes, and only when it merged into the default branch"
  async merge(job: number, account: string, held?: Merge): Promise<boolean> {
    return this.gated(async () => {
      const taken = await this.taking(Budgets.use((budgets) => budgets.send(OWN, { type: "merge", job, who: account }, merger(account))));
      if (taken && held !== undefined) this.store.holdMerge(held);
      return taken;
    });
  }

  // spec/work/index.md, "A merge pays on its own only when the login hired for the job opened the pull request; any other waits for MultiAgency"
  async claimant(job: number): Promise<number | undefined> {
    return this.store.claimant(job);
  }

  async heldMerge(job: number): Promise<Merge | undefined> {
    return this.store.heldMerge(job);
  }

  async unheld(job: number): Promise<void> {
    this.store.dropHeldMerge(job);
  }

  async expiresAt(job: number): Promise<number | undefined> {
    return this.expiry(await this.current(), job);
  }

  // spec/index.md, "Anyone expires a hired job not released by its deadline and grace; a build job's fee is refunded to the customer"
  private expiry(budget: Budget, job: number): number | undefined {
    const origin = this.store.origin(budget.now);
    return origin === undefined || !budget.hired.includes(job) ? undefined : origin + (jobAt(budget, job).deadline + grace + 1) * this.dayMs;
  }

  // spec/index.md, "Story: See where each job stands"
  private async escrow(job: number): Promise<Escrow | undefined> {
    const at = this.account();
    if (at === undefined || this.store.accountCall(job, "commit")?.state !== "done") return undefined;
    let jobId = this.store.escrowJob(job);
    if (jobId === undefined) {
      jobId = await this.accountJob(job);
      if (jobId !== undefined) this.store.keepEscrowJob(job, jobId);
    }
    return jobId === undefined ? undefined : { chain: this.env.CHAIN, contract: at.commerce, job: String(jobId) };
  }

  // spec/index.md, "Only the Contractor records that its check of a hired job's pull request passed"; spec/work/index.md, "A check passes only when the latest run of every check and every status on the merged pull request's head commit completed and succeeded, at least one did, and every check its base branch requires is among them"
  async passMergedCheck(job: number, app: string): Promise<PassOutcome> {
    return this.gated(async () => {
      await this.settle();
      if (!jobAt(await this.current(), job).merged) return "unmerged";
      return (await this.taking(Budgets.use((budgets) => budgets.send(OWN, { type: "passCheck", job, who: app }, checker(app))))) ? "passed" : "refused";
    });
  }

  // spec/work/index.md, "Story: Approve an issue"
  async written(job: number): Promise<MergeEvidence | undefined> {
    return this.gated(async () => (jobAt(await this.current(), job).kind === "Write" ? this.store.merge(job) : undefined));
  }

  // spec/index.md, "Story: See where each job stands"
  async posted(job: number): Promise<void> {
    await this.gated(async () => this.store.card(job));
  }

  // spec/index.md, "Story: Claim a job"
  async claim(id: string, authorization: string | null, hire: Hire): Promise<Answer> {
    const caller = await this.run(bearer(this.env.BEARER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    if (caller.by !== "Contractor") return { status: 403, body: { ok: false, error: "a claim is relayed as the Contractor" }, headers: {} };
    return this.hire(id, { ...caller, by: caller.by }, hire);
  }

  async claimCommented(id: string, app: string, hire: Hire): Promise<Answer> {
    return this.hire(id, relayer(app), hire);
  }

  // spec/index.md, "A build job is hired only from a budget held in the current client account, before its period ends there"
  private unhirable(kind: JobKind): string | undefined {
    const [held, end] = [this.store.accountContract(), this.store.accountPeriodEnd()];
    const current = held === undefined || held === this.env.CLIENT_ACCOUNT_ADDRESS?.toLowerCase();
    const over = end !== undefined && Date.now() / 1000 >= end;
    if (accountHires(kind, current, over)) return undefined;
    return current ? "the client account's period for this budget has ended, so it cannot hire a build job now" : "this budget is held in an earlier client account, so it cannot hire a build job: what is not spent goes back to its customer";
  }

  private due(budget: Budget, deadline: number): string {
    return new Date((this.store.origin(budget.now) ?? Date.now()) + (deadline + 1) * this.dayMs).toISOString();
  }

  private async hire(id: string, caller: Caller<"Contractor">, { job, asked, agent, claimant }: Hire): Promise<Answer> {
    if (await this.inactiveInAccount()) return this.notHiring(id);
    return this.gated(async () => {
      const budget = await this.settle();
      const terms = claimed(budget, job, asked, agent, caller.who);
      if (terms.status !== "Committed") {
        const error = budget.hired.includes(job) ? `job ${job} is already claimed` : budget.status === "Unfunded" ? "the customer hasn't funded this budget, so nothing was reserved: claim again if they do" : `this ${budget.status} budget cannot hire a ${asked} job ${job} at ${usdc(claimFee)} USDC now`;
        return { status: 409, body: { ok: false, error, ...(await this.snapshot(id)) }, headers: {} };
      }
      const { kind, fee, deadline } = terms;
      const refusal = this.unhirable(kind);
      if (refusal !== undefined) return { status: 409, body: { ok: false, error: refusal, ...(await this.snapshot(id)) }, headers: {} };
      const outcome = await this.step(`/api/budgets/${id}/commit`, Effect.succeed({ job, kind, fee, agent, deadline }), caller);
      if (outcome.status !== 200) return { status: outcome.status, body: { ok: false, error: outcome.error, ...(await this.snapshot(id)) }, headers: {} };
      this.store.claimedBy(job, claimant);
      const due = this.due(budget, deadline);
      return { status: 200, body: { ok: true, hired: { job, kind, fee, deadline, due, agent }, ...(await this.snapshot(id)) }, headers: {} };
    });
  }

  // spec/index.md, "Story: Fund a budget"
  async fund(id: string, pathname: string, funding: Funding, linked: boolean): Promise<Answer> {
    return this.gated(async () => {
      const seen = this.store.answered("fundings", funding.transaction);
      if (seen !== undefined) return seen;
      if (!linked) return { status: 403, body: { ok: false, error: NOT_LINKED }, headers: {} };
      const budget = await this.settle();
      const accepted = Date.now();
      const origin = this.store.origin(budget.now);
      const periodEnd = this.periodEndDay(funding.periodEnd, origin ?? accepted);
      const outcome = await this.step(pathname, Effect.succeed({ amount: funding.cents, periodEnd }), funder(funding.funder));
      if (outcome.status === 409) {
        this.store.refusedFunding(funding.periodEnd, funding.funder, funding.account);
        await this.schedule(budget);
        return { status: 409, body: { ok: false, error: tooLate(budget, funding.funder, funding.cents, funding.periodEnd, periodEnd) ?? outcome.error, ...(await this.shownTo(funder(funding.funder), id)) }, headers: {} };
      }
      if (outcome.status !== 200) throw new Error(`fund answered ${outcome.status}: ${outcome.error}`);
      if (origin === undefined) this.store.began(accepted);
      this.store.fundedUntil(funding.periodEnd, funding.funder, funding.account);
      await this.writeOnItsOwn(id);
      const body = { ok: true, transaction: funding.transaction, ...(await this.shownTo(funder(funding.funder), id)) };
      return this.store.answer("fundings", funding.transaction, { status: 200, body, headers: {} });
    });
  }

  // spec/index.md, "Story: Get back what is not spent"
  stop(id: string, pathname: string, stopping: Stopping): Promise<Answer> {
    return this.gated(() => this.stopped(id, pathname, stopping));
  }

  private async stopped(id: string, pathname: string, stopping: Stopping): Promise<Answer> {
    const at = this.account();
    const seen = this.store.answered("stops", stopping.transaction);
    if (seen !== undefined) return seen;
    const funded = this.store.accountFunder();
    if (funded !== undefined && (at?.address !== stopping.account || funded !== stopping.stopper)) return { status: 400, body: { ok: false, error: NOT_ITS_STOP }, headers: {} };
    await this.settle();
    const outcome = await this.step(pathname, Effect.succeed({}), funder(stopping.stopper));
    if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.shownTo(funder(stopping.stopper), id)) }, headers: {} };
    if (outcome.status !== 200) throw new Error(`stop answered ${outcome.status}: ${outcome.error}`);
    const body = { ok: true, transaction: stopping.transaction, ...(await this.shownTo(funder(stopping.stopper), id)) };
    return this.store.answer("stops", stopping.transaction, { status: 200, body, headers: {} });
  }

  private periodEndDay(periodEnd: number, origin: number): number {
    return Math.floor((periodEnd * 1000 - origin) / this.dayMs);
  }

  // spec/index.md, "Story: Fund a budget"
  async fundingRefused(account: string, cents: number, periodEnd: number): Promise<string | undefined> {
    return this.gated(async () => {
      const budget = await this.settle();
      const origin = this.store.origin(budget.now) ?? Date.now();
      const day = this.periodEndDay(periodEnd, origin);
      if (enabled(budget, { type: "fund", amount: cents, periodEnd: day, who: account }, "Customer")) return undefined;
      return tooLate(budget, account, cents, periodEnd, day) ?? `fund is not allowed for this ${budget.status} budget from ${account}`;
    });
  }

  // spec/index.md, "Story: Fund a budget"
  async fundingSigned(funding: FundingAuthorization, signature: string): Promise<{ readonly transaction: string } | { readonly error: string }> {
    const writer = this.writer;
    if (writer === undefined) return { error: "the Contractor has no key to send a funding with" };
    if (fundingSigner(fundingTyped(funding), signature) !== funding.customer) return { error: `the signature is not ${funding.customer}'s authorization of this funding` };
    const taken = await rpc(this.env.CHAIN_RPC).call(funding.account, fundData(funding, signature)).then(() => true, () => false);
    if (!taken) return { error: "the client account does not take this signed funding now" };
    const sent = await this.gated(async () => {
      const kept = this.store.accountCall(FUNDING_JOB, "fund");
      if (kept?.state !== "sent" && kept?.state !== "done") this.store.signFunding(funding, signature);
      return this.sendAccount(writer, FUNDING_JOB, "fund", () => this.fundCall());
    });
    return sent?.outcome === "done" || sent?.outcome === "pending" ? { transaction: sent.signed.transaction } : { error: "the funding could not be sent now: try again" };
  }

  // spec/index.md, "Story: Pay what is owed"
  async mergedAs(job: number, evidence: MergeEvidence): Promise<{ readonly evidence: string } | { readonly error: string }> {
    return this.gated(async () => {
      const { status } = jobAt(await this.settle(), job);
      if (status !== "Committed") return { error: `job ${job} is not a hired job awaiting its fee` };
      const release = this.store.accountCall(job, "release")?.state;
      if (release !== "sent" && release !== "done") {
        this.store.merged(job, evidence);
        this.payouts.succeeded();
      }
      const merge = this.store.merge(job);
      if (merge === undefined) return { error: `job ${job} has no recorded merge` };
      return { evidence: await evidenceOf(merge) };
    });
  }
}

type EventsEnv = ChainEnv &
  ClientAccountConfig & {
    readonly BUDGETS: { getByName(name: string): { fund(id: string, pathname: string, funding: Funding, linked: boolean): Promise<Answer> } };
    readonly LINKS: { getByName(name: string): { linked(account: string): Promise<boolean> } };
    readonly ALERTS: { getByName(name: string): { failed(alert: Alert, reverted: boolean): Promise<void>; cleared(title: string): Promise<void>; told(alert: Alert): Promise<boolean> } };
  };

const FUNDINGS_PER_READ = 4;

// spec/index.md, "Story: Fund a budget"
export class FundingsDO extends DurableObject<EventsEnv> {
  private reading: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: EventsEnv) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS budgets (key TEXT PRIMARY KEY, id TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS scanned (account TEXT PRIMARY KEY, block INTEGER NOT NULL)");
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS found (transaction_id TEXT NOT NULL, budget_key TEXT NOT NULL, log TEXT NOT NULL, tried INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (transaction_id, budget_key))",
    );
  }

  filed(key: string, id: string): void {
    this.ctx.storage.sql.exec("INSERT INTO budgets (key, id) VALUES (?, ?) ON CONFLICT (key) DO NOTHING", key, id);
  }

  read(): Promise<void> {
    this.reading ??= this.reads().finally(() => (this.reading = undefined));
    return this.reading;
  }

  private async reads(): Promise<void> {
    const [current] = clientAccountsIn(this.env);
    if (current === undefined) return;
    const alerts = this.env.ALERTS.getByName("alerts");
    const reading = fundingsReadAlert(current.address);
    await this.scan(current.address).then(
      () => alerts.cleared(reading.title),
      (error: unknown) => {
        logError("fundings", { step: "chain", account: current.address, failure: error });
        return alerts.failed(reading, false);
      },
    );
    const rows = this.ctx.storage.sql
      .exec<{ transaction_id: string; budget_key: string; log: string }>("SELECT transaction_id, budget_key, log FROM found ORDER BY tried, rowid LIMIT ?", FUNDINGS_PER_READ)
      .toArray();
    for (const row of rows) {
      const done = await this.recorded(JSON.parse(row.log) as Log).catch((error: unknown) => {
        logError("fundings", { step: "record", transaction: row.transaction_id, failure: error });
        return false;
      });
      if (done) this.ctx.storage.sql.exec("DELETE FROM found WHERE transaction_id = ? AND budget_key = ?", row.transaction_id, row.budget_key);
      else this.ctx.storage.sql.exec("UPDATE found SET tried = ? WHERE transaction_id = ? AND budget_key = ?", Date.now(), row.transaction_id, row.budget_key);
    }
  }

  private async scan(account: string): Promise<void> {
    const chain = rpc(this.env.CHAIN_RPC);
    const requests = { left: maxScanRequests };
    const safe = Number(BigInt((await chain.block("safe", requests)).number));
    const [cursor] = this.ctx.storage.sql.exec<{ block: number }>("SELECT block FROM scanned WHERE account = ?", account).toArray();
    const scanned = cursor?.block ?? safe;
    const to = scanTo(scanned, safe);
    const { logs, through } =
      to > scanned ? await chain.logsWithin({ address: account, topics: [FUNDED], fromBlock: BigInt(scanned + 1), toBlock: BigInt(to) }, requests) : { logs: [], through: BigInt(scanned) };
    if (to > scanned && through === BigInt(scanned)) throw new Error(`the RPC answered no window of blocks ${scanned + 1} to ${to} before the read's ${maxScanRequests} requests ran out`);
    this.ctx.storage.transactionSync(() => {
      for (const log of logs) {
        this.ctx.storage.sql.exec(
          "INSERT INTO found (transaction_id, budget_key, log) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
          log.transactionHash,
          present(log.topics[1], "the funding's budget key"),
          JSON.stringify(log),
        );
      }
      this.ctx.storage.sql.exec("INSERT INTO scanned (account, block) VALUES (?, ?) ON CONFLICT (account) DO UPDATE SET block = excluded.block", account, Number(through));
    });
  }

  private async recorded(log: Log): Promise<boolean> {
    const key = present(log.topics[1], "the funding's budget key").slice(2);
    const [budget] = this.ctx.storage.sql.exec<{ id: string }>("SELECT id FROM budgets WHERE key = ?", key).toArray();
    if (budget === undefined) return this.env.ALERTS.getByName("alerts").told(unfiledAlert(log, key));
    const funding = fundingOf(log);
    if (typeof funding === "string") {
      logError("fundings", { step: "fund", budget: budget.id, transaction: log.transactionHash, failure: funding });
      return true;
    }
    if (!(await this.env.LINKS.getByName("links").linked(funding.funder))) return false;
    const { status, body } = await this.env.BUDGETS.getByName(budget.id).fund(budget.id, `/api/budgets/${budget.id}/fund`, funding, true);
    if (status !== 200) logError("fundings", { step: "fund", budget: budget.id, transaction: log.transactionHash, status, body });
    return true;
  }
}

export class PaymentClaimsDO extends DurableObject<ChainEnv> {
  constructor(ctx: DurableObjectState, env: ChainEnv) {
    super(ctx, env);
    onChain(ctx, env.CHAIN, [
      "CREATE TABLE IF NOT EXISTS claims (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, budget TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS credits (settlement TEXT NOT NULL, payer TEXT NOT NULL, PRIMARY KEY (settlement, payer))",
    ]);
  }

  // spec/index.md, "A USDC transfer into the revenue account is told when, a ninety-sixth of the Worker's day after it is safe, no retainer the Worker credited matches it"
  async credit({ transaction, payer }: Transfer): Promise<void> {
    this.ctx.storage.sql.exec("INSERT INTO credits (settlement, payer) VALUES (?, ?) ON CONFLICT DO NOTHING", transaction, payer);
  }

  async credited(transfers: readonly Transfer[]): Promise<readonly boolean[]> {
    return transfers.map(({ transaction, payer }) => this.ctx.storage.sql.exec("SELECT 1 FROM credits WHERE settlement = ? AND payer = ?", transaction, payer).toArray().length > 0);
  }

  // spec/index.md, "Story: Pay the retainer"
  async claimed({ transaction, fingerprint }: PaymentIdentity): Promise<{ readonly budget: string } | undefined> {
    const [row] = this.ctx.storage.sql
      .exec<{ fingerprint: string; budget: string }>("SELECT fingerprint, budget FROM claims WHERE transaction_id = ?", transaction)
      .toArray();
    return row === undefined ? undefined : { budget: row.fingerprint === fingerprint ? row.budget : "" };
  }

  async claim({ transaction, fingerprint }: PaymentIdentity, budget: string): Promise<string | undefined> {
    this.ctx.storage.sql.exec(
      "INSERT INTO claims (transaction_id, fingerprint, budget) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
      transaction,
      fingerprint,
      budget,
    );
    const [row] = this.ctx.storage.sql
      .exec<{ fingerprint: string; budget: string }>("SELECT fingerprint, budget FROM claims WHERE transaction_id = ?", transaction)
      .toArray();
    return row?.fingerprint === fingerprint ? row.budget : undefined;
  }
}

type Handled = { readonly status: number; readonly body: unknown };

type Read<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly answer: Handled };

type PassOutcome = "passed" | "refused" | "unmerged";

type GitHubReader = Pick<GitHubEnv, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API">;

type MergesEnv = ChainEnv &
  GitHubReader &
  Pick<GitHubEnv, "GITHUB_APP_SLUG"> &
  Alerting & {
    readonly DAY_LENGTH_MS: string;
    readonly BUDGETS: { getByName(name: string): { passMergedCheck(job: number, app: string): Promise<PassOutcome>; written(job: number): Promise<MergeEvidence | undefined>; key(): Promise<string> } };
  };

const GITHUB_UNAVAILABLE: Handled = { status: 502, body: { error: "github_unavailable" } };

const tokenFor = async (env: GitHubReader, installation: number): Promise<Read<string>> => {
  const minted = await installationToken(env, installation);
  if (minted.kind === "unconfigured") return { ok: false, answer: { status: 503, body: { error: "github_not_configured" } } };
  if (minted.kind === "refused") return { ok: false, answer: { status: 502, body: { error: "github_token_refused", status: minted.status } } };
  return { ok: true, value: minted.token };
};

const readGitHub = async <A, E>(env: GitHubReader, installation: number, read: Effect.Effect<A, E, GitHubAccess | HttpClient.HttpClient>): Promise<Read<A>> => {
  const token = await tokenFor(env, installation);
  if (!token.ok) return token;
  const access = Layer.succeed(GitHubAccess, { api: env.GITHUB_API ?? "https://api.github.com", token: token.value });
  const exit = await Effect.runPromiseExit(Effect.provide(read, Layer.mergeAll(FetchHttpClient.layer, access)));
  if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
  logError("github", { installation, failure: exit.cause });
  return { ok: false, answer: GITHUB_UNAVAILABLE };
};

// spec/work/index.md, "Story: Approve an issue"
const openWritten = async (env: GitHubReader, installation: number, repository: string, merged: MergeEvidence): Promise<void> => {
  const pull = Number(merged.pullRequest.split("/").pop());
  const read = await readGitHub(
    env,
    installation,
    Effect.gen(function* () {
      const slug = yield* repositorySlug(repository);
      const written = yield* writtenIssue(slug, pull, merged.mergeCommit);
      if (written === undefined) return undefined;
      yield* ensureLabel(slug, proposed);
      return yield* openIssue(slug, { title: written.title, body: `${written.body}\n\nWritten in ${merged.pullRequest} as \`${written.path}\`.`, labels: [proposed.name] });
    }),
  );
  if (!read.ok) logError("written", { pullRequest: merged.pullRequest, failure: read.answer.body });
  else if (read.value === undefined) logError("written", { pullRequest: merged.pullRequest, failure: "the pull request adds no issues/<name>.md with a title on its first line" });
};

const readPasses = async (
  env: MergesEnv,
  { installation, slug, sha }: { readonly installation: number; readonly slug: string; readonly sha: string },
  awaiting: readonly Awaiting[],
  settled: (budget: string, job: number) => Promise<void>,
): Promise<Read<{ budget: string; job: number }[]>> => {
  const passed: { budget: string; job: number }[] = [];
  for (const base of new Set(awaiting.map((waiting) => waiting.base))) {
    const read = await readGitHub(env, installation, checkPassed(slug, sha, base));
    if (!read.ok) return read;
    if (!read.value) continue;
    for (const { budget, job } of awaiting.filter((waiting) => waiting.base === base)) {
      const taken = env.BUDGETS.getByName(budget);
      const outcome = await taken.passMergedCheck(job, env.GITHUB_APP_SLUG);
      if (outcome === "passed") {
        passed.push({ budget, job });
        const written = await taken.written(job);
        if (written !== undefined) await openWritten(env, installation, slug, written);
      }
      if (outcome !== "unmerged") await settled(budget, job);
    }
  }
  return { ok: true, value: passed };
};

const checkCommit = async (env: SmartContractorEnv, { installation, repository, sha }: Checked): Promise<Read<{ budget: string; job: number }[]>> => {
  const merges = env.MERGES.getByName("merges");
  return readPasses(env, { installation, slug: repository.fullName, sha }, await merges.awaiting(repository.id, sha), (budget, job) => merges.settled(budget, job));
};

// spec/work/index.md, "A merge pays on its own only when the login hired for the job opened the pull request; any other waits for MultiAgency"
const tellHeld = async (env: SmartContractorEnv, { budget, job, installation, slug, expires }: Merge, pull: Closed): Promise<void> => {
  const alert = heldAlert(await env.BUDGETS.getByName(budget).key(), job, expires);
  logError("merge", { budget, job, pullRequest: pull.evidence?.pullRequest, author: pull.author, failure: "the login hired for the job did not open the pull request" });
  await env.ALERTS.getByName("alerts").tellUntilTold(alert).catch((error: unknown) => logError("alert", { alert: alert.title, failure: error }));
  const comment = `Job ${job} is not paid yet: the GitHub account hired for it did not open this pull request. MultiAgency will settle with the customer whether to pay the hired agent. If that is not settled by ${new Date(expires).toISOString()}, the job expires and pays nobody.`;
  await readGitHub(env, installation, Effect.flatMap(repositorySlug(slug), (repository) => commentOn(repository, pull.number, comment)));
};

const payHeld = async (env: SmartContractorEnv, id: string, job: number): Promise<void> => {
  const budget = env.BUDGETS.getByName(id);
  const held = await budget.heldMerge(job);
  if (held === undefined) return;
  const merges = env.MERGES.getByName("merges");
  await merges.merged(held);
  await merges.took(held);
  await budget.unheld(job);
  await env.ALERTS.getByName("alerts").cleared(heldTitle(await budget.key(), job));
};

// spec/index.md, "Story: Pay what is owed"
const closedPull = async (env: SmartContractorEnv, pull: Closed): Promise<Handled> => {
  if (!pull.merged || pull.mergedBy === undefined || pull.evidence === undefined) return { status: 202, body: { ok: true, ignored: "pull_request.closed without a merge" } };
  const account = await env.LINKS.getByName("links").account(String(pull.mergedBy));
  if (account === undefined) return { status: 200, body: { ok: true, merged: [], passed: [], unlinked: pull.mergedBy } };
  const closing = { repository: pull.repository.id, slug: pull.repository.fullName, number: pull.number, merged: pull.merged, intoDefaultBranch: pull.intoDefaultBranch };
  const read = await readGitHub(env, pull.installation, issuesMerged(closing));
  if (!read.ok) return read.answer;
  const merges = env.MERGES.getByName("merges");
  const merged: { budget: string; job: number }[] = [];
  for (const { budget, job } of mergedPosts(await env.POSTS.getByName("posts").on(pull.repository.id, read.value), read.value)) {
    if (!SAFE_ID.test(budget) || !Number.isSafeInteger(job)) continue;
    const taken = env.BUDGETS.getByName(budget);
    const expires = (await taken.expiresAt(job)) ?? Date.now();
    const merge = { budget, job, installation: pull.installation, repository: pull.repository.id, slug: pull.repository.fullName, sha: pull.head, base: pull.base, expires };
    const held = mergeHeld((await taken.claimant(job)) ?? 0, pull.author ?? 0);
    const waiting = !held && (await merges.merged(merge));
    if (!(await taken.merge(job, account, held ? merge : undefined))) {
      if (waiting) await merges.settled(budget, job);
      continue;
    }
    await taken.mergedAs(job, pull.evidence);
    merged.push({ budget, job });
    if (held) await tellHeld(env, merge, pull);
    else await merges.took(merge);
  }
  if (merged.length === 0) return { status: 200, body: { ok: true, merged, passed: [] } };
  const passed = await checkCommit(env, { installation: pull.installation, repository: pull.repository, sha: pull.head });
  return passed.ok ? { status: 200, body: { ok: true, merged, passed: passed.value } } : passed.answer;
};

export interface Awaiting {
  readonly budget: string;
  readonly job: number;
  readonly base: string;
}

export interface Merge extends Awaiting {
  readonly installation: number;
  readonly repository: number;
  readonly slug: string;
  readonly sha: string;
  readonly expires: number;
}


export class MergeWatchDO extends DurableObject<MergesEnv> {
  private readonly firstRetryMs: number;
  private readonly lastRetryMs: number;

  constructor(ctx: DurableObjectState, env: MergesEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.firstRetryMs = Math.ceil(Number(env.DAY_LENGTH_MS) / 1440);
    this.lastRetryMs = Math.ceil(Number(env.DAY_LENGTH_MS) / 24);
    onChain(ctx, env.CHAIN, [
      "CREATE TABLE IF NOT EXISTS awaiting (budget TEXT NOT NULL, job INTEGER NOT NULL, repository INTEGER NOT NULL, sha TEXT NOT NULL, base TEXT NOT NULL, installation INTEGER, slug TEXT, expires INTEGER, tries INTEGER NOT NULL DEFAULT 0, retry_at INTEGER, PRIMARY KEY (budget, job))",
    ]);
  }

  async merged({ budget, job, installation, repository, slug, sha, base, expires }: Merge): Promise<boolean> {
    const written = this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO awaiting (budget, job, repository, sha, base, installation, slug, expires, retry_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      budget,
      job,
      repository,
      sha,
      base,
      installation,
      slug,
      expires,
      Date.now() + this.firstRetryMs,
    ).rowsWritten;
    await this.schedule();
    return written > 0;
  }

  async took({ budget, job, installation, repository, slug, sha, base, expires }: Merge): Promise<void> {
    this.ctx.storage.sql.exec(
      "UPDATE awaiting SET repository = ?, sha = ?, base = ?, installation = ?, slug = ?, expires = ?, tries = 0, retry_at = ? WHERE budget = ? AND job = ?",
      repository,
      sha,
      base,
      installation,
      slug,
      expires,
      Date.now() + this.firstRetryMs,
      budget,
      job,
    );
    await this.schedule();
  }

  async awaiting(repository: number, sha: string): Promise<Awaiting[]> {
    return this.ctx.storage.sql
      .exec<{ budget: string; job: number; base: string }>("SELECT budget, job, base FROM awaiting WHERE repository = ? AND sha = ? ORDER BY budget, job", repository, sha)
      .toArray()
      .map(({ budget, job, base }) => ({ budget, job, base }));
  }

  async settled(budget: string, job: number): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM awaiting WHERE budget = ? AND job = ?", budget, job);
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM awaiting WHERE expires <= ?", now);
    const due = this.ctx.storage.sql
      .exec<{ installation: number; repository: number; slug: string; sha: string }>(
        "SELECT DISTINCT installation, repository, slug, sha FROM awaiting WHERE retry_at <= ? ORDER BY repository, sha",
        now,
      )
      .toArray();
    for (const { installation, repository, slug, sha } of due) {
      const awaiting = await this.awaiting(repository, sha);
      const read = await readPasses(this.env, { installation, slug, sha }, awaiting, (budget, job) => this.settled(budget, job));
      await this.report(awaiting, read.ok);
      for (const { budget, job, tries } of this.ctx.storage.sql
        .exec<{ budget: string; job: number; tries: number }>("SELECT budget, job, tries FROM awaiting WHERE repository = ? AND sha = ? AND retry_at <= ?", repository, sha, now)
        .toArray()) {
        const wait = Math.min(this.lastRetryMs, this.firstRetryMs * 2 ** (tries + 1));
        this.ctx.storage.sql.exec("UPDATE awaiting SET tries = ?, retry_at = ? WHERE budget = ? AND job = ?", tries + 1, Date.now() + wait, budget, job);
      }
    }
    await this.schedule();
  }

  // spec/index.md, "A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  private async report(awaiting: readonly Awaiting[], read: boolean): Promise<void> {
    for (const budget of new Set(awaiting.map((waiting) => waiting.budget))) {
      const alert = WATCHED.check(await this.env.BUDGETS.getByName(budget).key());
      const alerts = this.env.ALERTS.getByName("alerts");
      await (read ? alerts.cleared(alert.title) : alerts.failed(alert, false)).catch((error: unknown) => logError("alert", { alert: alert.title, failure: error }));
    }
  }

  private async schedule(): Promise<void> {
    const [next] = this.ctx.storage.sql.exec<{ at: number | null }>("SELECT MIN(retry_at) AS at FROM awaiting").toArray();
    if (next?.at === null || next?.at === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next.at);
  }
}

type AlertsEnv = GitHubReader &
  OperatorConfig &
  ChainEnv & {
    readonly CONTRACTOR_ACCOUNT: string;
    readonly CHAIN_RPC: string;
    readonly SENDER: { getByName(name: string): { costliest(): Promise<bigint> } };
    readonly USDC_ADDRESS: string;
    readonly ALERT_REPOSITORY?: string;
    readonly DAY_LENGTH_MS: string;
    readonly INSTALLATIONS: { getByName(name: string): { installation(slug: string): Promise<{ readonly installation: number } | undefined> } };
    readonly PAYMENTS: { getByName(name: string): { credited(transfers: readonly Transfer[]): Promise<readonly boolean[]> } };
  };

const ALERT_LABEL = { name: "alert", color: "d93f0b", description: "Trouble the Worker found with the operator, its allowance or payments" };

const issueFound = (found: { readonly open: boolean } | undefined): AlertIssue => (found === undefined ? "IssueNone" : found.open ? "IssueOpen" : "IssueClosed");

// spec/index.md, "Story: Be told before money stops moving"
export class AlertsDO extends DurableObject<AlertsEnv> {
  private readonly dayMs: number;

  constructor(ctx: DurableObjectState, env: AlertsEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS alerts (title TEXT PRIMARY KEY, first INTEGER NOT NULL, last INTEGER NOT NULL, reverted INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0)",
    );
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS untold (title TEXT PRIMARY KEY, body TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS revenue (chain TEXT PRIMARY KEY, scanned INTEGER NOT NULL)");
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS strays (chain TEXT NOT NULL, transaction_id TEXT NOT NULL, payer TEXT NOT NULL, value TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY (chain, transaction_id, payer))",
    );
  }

  // spec/index.md, "A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  async failed(alert: Alert, reverted: boolean): Promise<void> {
    await this.ctx.blockConcurrencyWhile(() => this.failing(alert, reverted));
  }

  private async failing(alert: Alert, reverted: boolean): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "INSERT INTO alerts (title, first, last, reverted) VALUES (?, ?, ?, ?) ON CONFLICT (title) DO UPDATE SET last = excluded.last, reverted = MAX(reverted, excluded.reverted)",
      alert.title,
      now,
      now,
      reverted ? 1 : 0,
    );
    const [failure] = this.ctx.storage.sql.exec<{ first: number; last: number; reverted: number }>("SELECT first, last, reverted FROM alerts WHERE title = ?", alert.title).toArray();
    if (failure !== undefined && keepsFailing({ first: failure.first, last: failure.last, reverted: failure.reverted === 1 }, this.dayMs)) await this.tell(alert);
  }

  async cleared(title: string): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM alerts WHERE title = ?", title);
    this.ctx.storage.sql.exec("DELETE FROM untold WHERE title = ?", title);
  }

  // spec/work/index.md, "A merge pays on its own only when the login hired for the job opened the pull request; any other waits for MultiAgency"
  async tellUntilTold(alert: Alert): Promise<void> {
    this.ctx.storage.sql.exec("INSERT INTO untold (title, body) VALUES (?, ?) ON CONFLICT (title) DO UPDATE SET body = excluded.body", alert.title, alert.body);
    await this.retell();
  }

  async retell(): Promise<void> {
    for (const alert of this.ctx.storage.sql.exec<{ title: string; body: string }>("SELECT title, body FROM untold ORDER BY title").toArray()) {
      if (await this.told(alert)) this.ctx.storage.sql.exec("DELETE FROM untold WHERE title = ?", alert.title);
    }
  }

  // spec/index.md, "A trouble is told once: an issue opened the first time, the closed one reopened or the open one commented on when it comes back, and nothing more until it has cleared"
  async told(alert: Alert): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(() => {
      const now = Date.now();
      this.ctx.storage.sql.exec("INSERT INTO alerts (title, first, last, reverted) VALUES (?, ?, ?, 0) ON CONFLICT (title) DO UPDATE SET last = excluded.last", alert.title, now, now);
      return this.tell(alert);
    });
  }

  // spec/index.md, "The operator is low once its coin pays for fewer than 50 of its costliest calls, and its allowance below 8 USDC"
  async watch(): Promise<void> {
    const operator = operatorAddress(this.env);
    if (operator === undefined) return;
    const revenue = this.env.CONTRACTOR_ACCOUNT;
    const chain = rpc(this.env.CHAIN_RPC);
    const read = await Promise.all([chain.balance(operator), chain.gasPrice(), chain.call(this.env.USDC_ADDRESS, allowanceData(revenue, operator)), this.env.SENDER.getByName("operator").costliest()]).catch((error: unknown) => {
      logError("alert", { step: "chain", account: operator, failure: error });
      return undefined;
    });
    if (read === undefined) return;
    const [balance, gasPrice, allowance, measured] = read;
    const cents = Number(BigInt(allowance) / UNITS_PER_CENT);
    const floor = BigInt(costliestCallGas) * gasPrice;
    const costliest = measured > floor ? measured : floor;
    const calls = Number(balance / (costliest > 0n ? costliest : 1n));
    await this.ctx.blockConcurrencyWhile(async () => {
      for (const [alert, low] of [
        [operatorAlert(operator, balance, costliest), operatorLow(calls)],
        [allowanceAlert(revenue, operator, cents), allowanceLow(cents)],
      ] as const) {
        if (!low) {
          await this.cleared(alert.title);
          continue;
        }
        this.ctx.storage.sql.exec("INSERT INTO alerts (title, first, last, reverted) VALUES (?, ?, ?, 0) ON CONFLICT (title) DO UPDATE SET last = excluded.last", alert.title, Date.now(), Date.now());
        await this.tell(alert);
      }
    });
  }

  // spec/index.md, "A USDC transfer into the revenue account is told when, a ninety-sixth of the Worker's day after it is safe, no retainer the Worker credited matches it"; spec/index.md, "A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  async watchRevenue(): Promise<void> {
    const revenue = this.env.CONTRACTOR_ACCOUNT.toLowerCase();
    const chain = rpc(this.env.CHAIN_RPC);
    await this.ctx.blockConcurrencyWhile(async () => {
      const reading = revenueReadAlert(revenue);
      await this.scan(chain, revenue).then(
        () => this.cleared(reading.title),
        (error: unknown) => {
          logError("alert", { step: "chain", account: revenue, failure: error });
          return this.failing(reading, false);
        },
      );
      const strays = this.ctx.storage.sql
        .exec<{ transaction_id: string; payer: string; value: string; seen: number }>("SELECT transaction_id, payer, value, seen FROM strays WHERE chain = ?", this.env.CHAIN)
        .toArray()
        .map((row) => ({ transfer: { transaction: row.transaction_id, payer: row.payer }, value: BigInt(row.value), seen: row.seen }));
      if (strays.length === 0) return;
      const credited = await this.env.PAYMENTS.getByName("payments").credited(strays.map(({ transfer }) => transfer));
      const now = Date.now();
      for (const [index, { transfer, value, seen }] of strays.entries()) {
        const alert = strayAlert(revenue, transfer, value);
        const matched = credited[index] === true;
        const told = strayTold(matched, seen, now, this.dayMs);
        if (!matched && !told) continue;
        if (told) {
          this.ctx.storage.sql.exec("INSERT INTO alerts (title, first, last, reverted) VALUES (?, ?, ?, 0) ON CONFLICT (title) DO UPDATE SET last = excluded.last", alert.title, seen, now);
          if (!(await this.tell(alert))) continue;
        } else await this.cleared(alert.title);
        this.ctx.storage.sql.exec("DELETE FROM strays WHERE chain = ? AND transaction_id = ? AND payer = ?", this.env.CHAIN, transfer.transaction, transfer.payer);
      }
    });
  }

  private async scan(chain: Rpc, revenue: string): Promise<void> {
    const requests = { left: maxScanRequests - 1 };
    const safe = Number(BigInt((await chain.block("safe", requests)).number));
    const [cursor] = this.ctx.storage.sql.exec<{ scanned: number }>("SELECT scanned FROM revenue WHERE chain = ?", this.env.CHAIN).toArray();
    const scanned = cursor?.scanned ?? safe;
    const to = scanTo(scanned, safe);
    const { logs, through } =
      to > scanned
        ? await chain.logsWithin({ address: this.env.USDC_ADDRESS.toLowerCase(), topics: [TRANSFER, null, addressTopic(revenue)], fromBlock: BigInt(scanned + 1), toBlock: BigInt(to) }, requests)
        : { logs: [], through: BigInt(scanned) };
    if (to > scanned && through === BigInt(scanned)) throw new Error(`the RPC answered no window of blocks ${scanned + 1} to ${to} before the read's ${maxScanRequests} requests ran out`);
    const seen = Date.now();
    this.ctx.storage.transactionSync(() => {
      for (const log of logs) {
        this.ctx.storage.sql.exec(
          "INSERT INTO strays (chain, transaction_id, payer, value, seen) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
          this.env.CHAIN,
          log.transactionHash,
          `0x${present(log.topics[1], "the transfer's sender").slice(26)}`,
          BigInt(log.data).toString(),
          seen,
        );
      }
      this.ctx.storage.sql.exec("INSERT INTO revenue (chain, scanned) VALUES (?, ?) ON CONFLICT (chain) DO UPDATE SET scanned = excluded.scanned", this.env.CHAIN, Number(through));
    });
  }

  // spec/index.md, "A trouble is told once: an issue opened the first time, the closed one reopened or the open one commented on when it comes back, and nothing more until it has cleared"
  private async tell(alert: Alert): Promise<boolean> {
    const [row] = this.ctx.storage.sql.exec<{ told: number }>("SELECT told FROM alerts WHERE title = ?", alert.title).toArray();
    const told = row?.told === 1;
    if (told) return true;
    const repository = this.env.ALERT_REPOSITORY;
    if (repository === undefined) {
      logError("alert", { alert: alert.title, body: alert.body, failure: "no repository to tell of it on" });
      return false;
    }
    const installed = await this.env.INSTALLATIONS.getByName("installations").installation(repository.toLowerCase());
    if (installed === undefined) {
      logError("alert", { alert: alert.title, repository, failure: "the App is not installed on the repository" });
      return false;
    }
    const posted = await readGitHub(
      this.env,
      installed.installation,
      Effect.gen(function* () {
        const slug = yield* repositorySlug(repository);
        const found = yield* issueTitled(slug, ALERT_LABEL.name, alert.title);
        const step = alertStep(told, true, issueFound(found));
        if (step === "Opening") {
          yield* ensureLabel(slug, ALERT_LABEL);
          yield* openIssue(slug, { title: alert.title, body: alert.body, labels: [ALERT_LABEL.name] });
        }
        if (step === "Reopening" && found !== undefined) yield* reopenIssue(slug, found.number);
        if ((step === "Reopening" || step === "Commenting") && found !== undefined) yield* commentOn(slug, found.number, alert.body);
      }),
    );
    if (posted.ok) this.ctx.storage.sql.exec("UPDATE alerts SET told = 1 WHERE title = ?", alert.title);
    return posted.ok;
  }
}

type Claimed = Handled & { readonly answered?: { readonly from: Claimant; readonly reason: string } };

const refused = async (env: SmartContractorEnv, from: Claimant, status: number, body: Record<string, unknown>, reason: string): Promise<Claimed> => {
  if (!(await env.POSTS.getByName("posts").answerOnce(from.repository, from.issue, from.user, reason))) return { status, body: { ...body, recorded: false } };
  return { status, body: { ...body, recorded: false, reply: `@${from.login}: ${reason}.` }, answered: { from, reason } };
};

const hiredReply = (claim: Claim, id: string, { job, kind, fee, due, agent }: { job: number; kind: JobKind; fee: number; due: string; agent: string }): string => {
  const written = kind === "Write" ? " The pull request adds the issue you write as issues/<short-name>.md: its title on the first line, then the work, what done means and how to verify it." : "";
  return `@${claim.login} is hired for ${kind.toLowerCase()} job ${job} of budget ${id}: ${usdc(fee)} USDC, merged by ${due}. Open a pull request from this GitHub account whose description says "Closes #${claim.issue}".${written} The fee is paid to ${agent} once the customer merges it after a passing check.`;
};

type BoardsEnv = GitHubReader & { readonly DAY_LENGTH_MS: string };

// spec/index.md, "Story: See where each job stands"
export class BoardsDO extends DurableObject<BoardsEnv> {
  private readonly dayMs: number;
  private turn: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: BoardsEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY CHECK (id = 0), board TEXT, refused_ms INTEGER, installation INTEGER NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS cards (card TEXT PRIMARY KEY, item TEXT NOT NULL, placed TEXT NOT NULL)");
  }

  private kept(): { readonly board: Board | null | undefined; readonly retryAt: number | undefined; readonly installation: number | undefined } {
    const [row] = this.ctx.storage.sql
      .exec<{ board: string | null; refused_ms: number | null; installation: number }>("SELECT board, refused_ms, installation FROM board WHERE id = 0")
      .toArray();
    const retryAt = row?.refused_ms === null || row === undefined ? undefined : row.refused_ms + this.dayMs;
    if (retryAt !== undefined) return retryAt > Date.now() ? { board: null, retryAt, installation: row?.installation } : { board: undefined, retryAt: undefined, installation: undefined };
    return { board: row?.board === null || row === undefined ? undefined : (JSON.parse(row.board) as Board), retryAt: undefined, installation: row?.installation };
  }

  private made(board: Board | null, installation: number): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO board (id, board, refused_ms, installation) VALUES (0, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET board = excluded.board, refused_ms = excluded.refused_ms, installation = excluded.installation",
      board === null ? null : JSON.stringify(board),
      board === null ? Date.now() : null,
      installation,
    );
  }

  private forget(): void {
    this.ctx.storage.sql.exec("DELETE FROM board WHERE id = 0");
  }

  arrange(slug: string, repository: number, installation: number, wanted: readonly Wanted[]): Promise<Arranged> {
    return this.inTurn(() => this.arrangeNow(slug, repository, installation, wanted));
  }

  // spec/index.md, "Story: See where each job stands"
  privatized(): Promise<void> {
    return this.inTurn(async () => {
      const { board, installation } = this.kept();
      if (board === null || board === undefined || installation === undefined) return;
      const read = await readGitHub(this.env, installation, makePrivate(board.id));
      if (!read.ok) this.forget();
    });
  }

  private inTurn<A>(work: () => Promise<A>): Promise<A> {
    const done = this.turn.then(work);
    this.turn = done.catch(() => undefined);
    return done;
  }

  private async arrangeNow(slug: string, repository: number, installation: number, wanted: readonly Wanted[]): Promise<Arranged> {
    const { sql } = this.ctx.storage;
    const kept = this.kept();
    if (kept.board === null) return { ok: true, board: null, retryAt: kept.retryAt, settled: [] };
    const items = new Map(sql.exec<{ card: string; item: string; placed: string }>("SELECT card, item, placed FROM cards").toArray().map((row) => [row.card, row]));
    const moves = wanted.filter((want) => items.get(want.card)?.placed !== want.column);
    const read = await readGitHub(
      this.env,
      installation,
      Effect.gen(function* () {
        const found = kept.board ?? (yield* Effect.flatMap(repositorySlug(slug), (named) => ensureBoard(named, repository)).pipe(Effect.catchTag("Refused", () => Effect.succeed(undefined))));
        const board = found ?? null;
        if (board === null) return { board, placed: [] };
        const placed = yield* Effect.forEach(moves, (move) => {
          const item = items.get(move.card)?.item;
          const place = placeCard(board, move.content, move.card, move.column);
          const moved = item === undefined ? place : setColumn(board, item, move.column).pipe(Effect.as(item), Effect.catchTag("Refused", () => place));
          return moved.pipe(
            Effect.catchTag("Refused", () => Effect.succeed(undefined)),
            Effect.map((placedItem) => ({ ...move, item: placedItem })),
          );
        });
        return { board, placed };
      }),
    );
    const refused = !read.ok && isRecord(read.answer.body) && read.answer.body.error === "github_token_refused" && (read.answer.body.status === 403 || read.answer.body.status === 404);
    if (!read.ok && !refused) {
      this.forget();
      return { ok: false };
    }
    const board = read.ok ? read.value.board : null;
    if (kept.board === undefined || board === null) this.made(board, installation);
    if (board === null) return { ok: true, board: null, retryAt: this.kept().retryAt, settled: [] };
    const placed = read.ok ? read.value.placed : [];
    for (const { card, item, column: at } of placed) {
      if (item === undefined) sql.exec("DELETE FROM cards WHERE card = ?", card);
      else sql.exec("INSERT INTO cards (card, item, placed) VALUES (?, ?, ?) ON CONFLICT (card) DO UPDATE SET item = excluded.item, placed = excluded.placed", card, item, at);
    }
    if (kept.board !== undefined && placed.some(({ item }) => item === undefined)) {
      this.forget();
      return { ok: false };
    }
    return { ok: true, board: board.url, retryAt: undefined, settled: wanted.map((want) => want.card) };
  }
}

// spec/index.md, "Story: Claim a job"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
const hireClaimant = async (
  env: SmartContractorEnv,
  origin: string,
  found: Claim | NotAClaim,
  claim: (budget: DurableObjectStub<BudgetLedgerDO>, id: string, hire: Hire) => Promise<Answer>,
): Promise<Claimed> => {
  if ("ignored" in found) {
    const ignored = { ok: true, ignored: found.ignored };
    return found.from === undefined ? { status: 202, body: { ...ignored, recorded: false } } : refused(env, found.from, 202, ignored, found.ignored);
  }
  const posts = await env.POSTS.getByName("posts").on(found.repository, [found.issue]);
  const post = claimedPost(posts, found.issue, found.asked);
  if (post.issue !== found.issue || !SAFE_ID.test(post.budget)) {
    const other = claimedPost(posts, found.issue, found.asked === "Write" ? "Build" : "Write");
    const reason = other.issue === found.issue ? `this issue's job is a ${other.kind.toLowerCase()} job: comment /claim ${other.kind.toLowerCase()} to claim it` : "the Contractor posted no job on this issue";
    return refused(env, found, 202, { ok: true, ignored: reason }, reason);
  }
  const links = env.LINKS.getByName("links");
  const before = await links.account(found.user);
  if (found.stated !== undefined) {
    const { account, signature, at } = found.stated;
    const statement = statementText(found.login, account);
    if (!signedBy(account, statement, signature)) return refused(env, found, 401, { ok: false, error: "the signature is not the account's" }, `the signature is not ${account}'s personal_sign of "${statement}"`);
    if (!(await links.stated(found.user, account, true, at))) return refused(env, found, 409, { ok: false, error: "a newer link stands" }, "your login was linked again after this comment was written: claim again with the account you want paid");
  }
  const agent = await links.account(found.user);
  const publicJobPath = async () => {
    const repositories = await env.INSTALLATIONS.getByName("installations").installed().catch(() => []);
    const shown = repositories.find(({ id }) => id === found.repository);
    return shown?.private === false ? `${shown.slug}/${found.issue}` : undefined;
  };
  if (agent === undefined) {
    const issue = await publicJobPath();
    const link = issue === undefined ? `${origin}/link` : `${origin}/link?job=${issue}`;
    const statement = statementText(found.login, "<your address>");
    return refused(env, found, 409, { ok: false, error: "the login is linked to no account" }, `[Link your payout wallet](${link}), then post a new /claim ${found.asked.toLowerCase()} comment. This comment did not reserve the job. For the CLI, sign "${statement}" with your account's key (personal_sign) and comment /claim ${found.asked.toLowerCase()} <your address> <signature>`);
  }
  const { status, body } = await claim(env.BUDGETS.getByName(post.budget), post.budget, { job: post.job, asked: found.asked, agent, claimant: Number(found.user) });
  if (!isRecord(body)) return { status, body };
  const reason = (error: string) => (agent === before ? error : `your login is now linked to ${agent}, but ${error}`);
  if (status !== 200 || !isRecord(body.hired)) return typeof body.error === "string" ? refused(env, found, status, body, reason(body.error)) : { status, body };
  const issue = await publicJobPath();
  const reply = hiredReply(found, post.budget, body.hired as { job: number; kind: JobKind; fee: number; due: string; agent: string });
  return { status, body: { ...body, reply: issue === undefined ? reply : `${reply}\n\n[Check job status](${origin}/jobs/${issue})` } };
};

// spec/index.md, "Story: Claim a job"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
const commented = async (env: SmartContractorEnv, origin: string, comment: Commented): Promise<Handled> => {
  const posting = postedIn(comment.delivery, contractors(env));
  if (posting !== undefined) {
    const recorded = await env.POSTS.getByName("posts").record(comment.repository.id, posting);
    const { issue, budget, job, kind } = posting;
    if (recorded) await env.BUDGETS.getByName(budget).posted(job);
    return { status: 200, body: { ok: true, posted: { issue, budget, job, kind }, recorded } };
  }
  const found = claimIn(comment.delivery);
  const { status, body, answered } = await hireClaimant(env, origin, found, (budget, id, hire) => budget.claimCommented(id, env.GITHUB_APP_SLUG, hire));
  if (!isRecord(body) || typeof body.reply !== "string") return { status, body };
  const reply = body.reply;
  const posted = await readGitHub(env, comment.installation, Effect.flatMap(repositorySlug(comment.repository.fullName), (slug) => commentOn(slug, comment.issue, reply)));
  if (!posted.ok && answered !== undefined) await env.POSTS.getByName("posts").forget(answered.from.repository, answered.from.issue, answered.from.user, answered.reason);
  return { status, body: { ...body, replied: posted.ok ? posted.value : null } };
};

const webhook = async (request: Request, env: SmartContractorEnv): Promise<Handled> => {
  if (env.GITHUB_WEBHOOK_SECRET === undefined) return { status: 503, body: { error: "github_not_configured" } };
  const read = await readBounded(request, MAX_WEBHOOK_BYTES);
  if (!read.ok) return { status: read.status, body: { ok: false, error: read.error } };
  if (!(await signedByGitHub(env.GITHUB_WEBHOOK_SECRET, read.bytes, request.headers.get("x-hub-signature-256")))) {
    return { status: 401, body: { ok: false, error: "not signed with the App's webhook secret" } };
  }
  const event = request.headers.get("x-github-event") ?? "";
  const payload = parseJson(read.bytes);
  const delivery = payload === undefined ? undefined : deliveryOf(event, payload.data);
  if (delivery === undefined) return { status: 400, body: { ok: false, error: `not what GitHub sends for ${event || "an event"}` } };
  if (delivery.kind === "ignored") return { status: 202, body: { ok: true, ignored: delivery.event } };
  if (delivery.kind === "closed") return closedPull(env, delivery.pull);
  if (delivery.kind === "commented") return commented(env, new URL(request.url).origin, delivery.comment);
  if (delivery.kind === "checked") {
    const passed = await checkCommit(env, delivery.commit);
    return passed.ok ? { status: 200, body: { ok: true, passed: passed.value } } : passed.answer;
  }
  const applied = await env.INSTALLATIONS.getByName("installations").apply(read.bytes, delivery.change);
  if (delivery.change.kind === "moved" && delivery.change.repository.private) await env.BOARDS.getByName(String(delivery.change.repository.id)).privatized();
  return { status: 200, body: { ok: true, applied } };
};

const REPOSITORY_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)$/;
const JOBS_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)\/jobs$/;

const installation = async (match: RegExpExecArray, env: SmartContractorEnv): Promise<Response> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return jsonResponse({ ok: false, error: "not a repository: /api/github/repos/<owner>/<name>" }, 400);
  const installed = (await env.INSTALLATIONS.getByName("installations").installation(slug))?.private === false;
  return jsonResponse({ repository: slug, installed, install: installUrl(env) });
};

const reads = async (env: SmartContractorEnv, installation: number, slug: string, user: string): Promise<boolean | Response> => {
  const minted = await installationToken(env, installation);
  if (minted.kind !== "token") return jsonResponse({ ok: false, error: "github_unavailable" }, 502);
  try {
    return await canRead(env, minted.token, slug, user);
  } catch (error) {
    logError("github", { repository: slug, failure: error });
    return jsonResponse({ ok: false, error: "github_unavailable" }, 502);
  }
};

// spec/balance/account.md, "An account is read at one address, by anyone if its repository is public, otherwise only by who can read the repository and the Contractor"
const readAccount = async (request: Request, env: SmartContractorEnv, id: string): Promise<Response> => {
  const installed = (await env.INSTALLATIONS.getByName("installations").installed()).find((repository) => String(repository.id) === id);
  const user = installed?.private === false ? undefined : await sessionUser(env, request);
  const { contractor } = await callerOf(request, env, user);
  const readable = installed?.private === true && user !== undefined && !contractor ? await reads(env, installed.installation, installed.slug, user.id) : false;
  if (readable instanceof Response) return readable;
  if (installed === undefined || !accountShown(installed.private, contractor, user !== undefined, readable)) {
    return user === undefined ? jsonResponse({ ok: false, error: "sign in with GitHub to see a private repository's account" }, 401, UNSHARED) : jsonResponse({ ok: false, error: "not found" }, 404, UNSHARED);
  }
  return jsonResponse({ account: await env.ACCOUNTS.getByName(id).read() }, 200, installed.private ? UNSHARED : {});
};

// spec/index.md, "Story: See where each job stands"; spec/index.md, "A private repository's jobs are shown only to a signed-in GitHub login that can read the repository"
const repositoryJobs = async (match: RegExpExecArray, request: Request, env: SmartContractorEnv): Promise<Response> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return jsonResponse({ ok: false, error: "not a repository: /api/github/repos/<owner>/<name>/jobs" }, 400);
  const installed = await env.INSTALLATIONS.getByName("installations").installation(slug);
  const user = installed?.private === false ? undefined : await sessionUser(env, request);
  const readable = installed?.private === true && user !== undefined ? await reads(env, installed.installation, slug, user.id) : false;
  if (readable instanceof Response) return readable;
  if (installed === undefined || !jobsShown(installed.private, user !== undefined, readable)) {
    return user === undefined
      ? jsonResponse({ ok: false, error: "sign in with GitHub to see a private repository's jobs", signIn: `/api/github/login?return=${encodeURIComponent(`/r/${slug}`)}` }, 401, UNSHARED)
      : jsonResponse({ ok: false, error: "not found" }, 404, UNSHARED);
  }
  const { contractor, speaksFor } = await callerOf(request, env, user);
  const posts = await env.POSTS.getByName("posts").ofRepository(installed.id);
  const budgets = [...new Set(posts.map(({ budget }) => budget))];
  const standings = new Map(
    await Promise.all(
      budgets.map(async (budget) => {
        const { customer, standings: stood } = await env.BUDGETS.getByName(budget).stands(posts.filter((post) => post.budget === budget).map(({ job }) => job));
        const linked = jobLinksShown(installed.private, contractor, speaksFor("Customer", customer));
        return [budget, new Map(stood.map((standing) => [standing.job, linked ? standing : { ...standing, agent: null, paid: null, escrow: null }]))] as const;
      }),
    ),
  );
  const jobs = posts.map(({ budget, job, issue, kind }) => ({ ...standings.get(budget)?.get(job), budget, job, kind: standings.get(budget)?.get(job)?.kind ?? kind, issue: `https://github.com/${slug}/issues/${issue}` }));
  return jsonResponse({ ok: true, repository: slug, private: installed.private, contractors: contractors(env), jobs }, 200, installed.private ? UNSHARED : {});
};

// spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
export class JobPostsDO extends DurableObject<ChainEnv> {
  constructor(ctx: DurableObjectState, env: ChainEnv) {
    super(ctx, env);
    onChain(ctx, env.CHAIN, [
      "CREATE TABLE IF NOT EXISTS posts (budget TEXT NOT NULL, job INTEGER NOT NULL, repository INTEGER NOT NULL, issue INTEGER NOT NULL, content TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (budget, job))",
      "CREATE INDEX IF NOT EXISTS posts_by_issue ON posts (repository, issue)",
      "CREATE TABLE IF NOT EXISTS answers (repository INTEGER NOT NULL, issue INTEGER NOT NULL, user_id TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (repository, issue, user_id, reason))",
    ]);
  }

  record(repository: number, { budget, job, issue, content, kind }: Posting): boolean {
    return this.ctx.storage.sql.exec("INSERT INTO posts (budget, job, repository, issue, content, kind) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", budget, job, repository, issue, content, kind).rowsWritten > 0;
  }

  answerOnce(repository: number, issue: number, user: string, reason: string): boolean {
    return this.ctx.storage.sql.exec("INSERT INTO answers (repository, issue, user_id, reason) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", repository, issue, user, reason).rowsWritten > 0;
  }

  forget(repository: number, issue: number, user: string, reason: string): void {
    this.ctx.storage.sql.exec("DELETE FROM answers WHERE repository = ? AND issue = ? AND user_id = ? AND reason = ?", repository, issue, user, reason);
  }

  // spec/index.md, "Story: See where each job stands"
  ofBudget(budget: string): Posted[] {
    return this.ctx.storage.sql
      .exec<{ job: number; content: string; kind: string }>("SELECT job, content, kind FROM posts WHERE budget = ? ORDER BY job", budget)
      .toArray()
      .map(({ job, content, kind }) => ({ job, content, kind: kind === "Write" ? "Write" : "Build" }));
  }

  repositories(): number[] {
    return this.ctx.storage.sql.exec<{ repository: number }>("SELECT DISTINCT repository FROM posts").toArray().map(({ repository }) => repository);
  }

  // spec/index.md, "Story: See where each job stands"
  ofRepository(repository: number): JobPost[] {
    return this.ctx.storage.sql
      .exec<{ budget: string; job: number; issue: number; kind: string }>("SELECT budget, job, issue, kind FROM posts WHERE repository = ? ORDER BY rowid", repository)
      .toArray()
      .map(({ budget, job, issue, kind }) => ({ budget, job, issue, kind: kind === "Write" ? "Write" : "Build" }));
  }

  on(repository: number, issues: readonly number[]): JobPost[] {
    if (issues.length === 0) return [];
    return this.ctx.storage.sql
      .exec<{ budget: string; job: number; issue: number; kind: string }>(
        `SELECT budget, job, issue, kind FROM posts WHERE repository = ? AND issue IN (${issues.map(() => "?").join(", ")}) ORDER BY rowid`,
        repository,
        ...issues,
      )
      .toArray()
      .map(({ budget, job, issue, kind }) => ({ budget, job, issue, kind: kind === "Write" ? "Write" : "Build" }));
  }
}

// spec/work/index.md, "A link is stored only when both GitHub's word for the login and the account's signature check out, and changes only with a newer one of each"
export class AccountLinksDO extends DurableObject<ChainEnv> {
  constructor(ctx: DurableObjectState, env: ChainEnv) {
    super(ctx, env);
    onChain(ctx, env.CHAIN, [
      "CREATE TABLE IF NOT EXISTS links (user_id TEXT PRIMARY KEY, account TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS challenges (user_id TEXT PRIMARY KEY, account TEXT NOT NULL, challenge TEXT NOT NULL, expires INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS changed (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    ]);
  }

  private relinked(user: string, account: string, signed: boolean, at: number): string {
    const current = this.account(user) ?? "";
    const after = linkAfter(current, { login: user, account, signed });
    if (after !== current) this.ctx.storage.sql.exec("INSERT INTO links (user_id, account) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET account = excluded.account", user, after);
    if (signed) this.ctx.storage.sql.exec("INSERT INTO changed (user_id, at) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET at = excluded.at", user, at);
    return after;
  }

  private changedAt(user: string): number {
    const [row] = this.ctx.storage.sql.exec<{ at: number }>("SELECT at FROM changed WHERE user_id = ?", user).toArray();
    return row?.at ?? 0;
  }

  // spec/work/index.md, "Story: Link an agent's accounts"
  stated(user: string, account: string, signed: boolean, at: number): boolean {
    return this.ctx.storage.transactionSync(() => (at > this.changedAt(user) ? this.relinked(user, account, signed, at) === account : this.account(user) === account));
  }

  challenge(user: string, login: string, account: string): string {
    const expires = Date.now() + CHALLENGE_MS;
    const challenge = challengeText(login, account, crypto.randomUUID(), expires);
    this.ctx.storage.sql.exec(
      "INSERT INTO challenges (user_id, account, challenge, expires) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET account = excluded.account, challenge = excluded.challenge, expires = excluded.expires",
      user,
      account,
      challenge,
      expires,
    );
    return challenge;
  }

  pending(user: string, account: string): string | undefined {
    const [row] = this.ctx.storage.sql
      .exec<{ challenge: string; expires: number }>("SELECT challenge, expires FROM challenges WHERE user_id = ? AND account = ?", user, account)
      .toArray();
    return row !== undefined && row.expires > Date.now() ? row.challenge : undefined;
  }

  link(user: string, account: string, challenge: string, signed: boolean): boolean {
    return this.ctx.storage.transactionSync(() => {
      const fresh = signed && this.pending(user, account) === challenge;
      if (fresh) this.ctx.storage.sql.exec("DELETE FROM challenges WHERE user_id = ?", user);
      return fresh && this.relinked(user, account, fresh, Date.now()) === account;
    });
  }

  linked(account: string): boolean {
    return this.ctx.storage.sql.exec("SELECT 1 FROM links WHERE account = ? LIMIT 1", account).toArray().length > 0;
  }

  users(account: string): string[] {
    return this.ctx.storage.sql.exec<{ user_id: string }>("SELECT user_id FROM links WHERE account = ?", account).toArray().map((row) => row.user_id);
  }

  account(user: string): string | undefined {
    const [row] = this.ctx.storage.sql.exec<{ account: string }>("SELECT account FROM links WHERE user_id = ?", user).toArray();
    return row?.account;
  }
}

interface Hire {
  readonly job: number;
  readonly asked: JobKind;
  readonly agent: string;
  readonly claimant: number;
}

const usdc = (cents: number): string => (cents / 100).toFixed(2);

const LINK_BODY = 'the body is { "account": "0x<its 40 hex digits>", "challenge": "<the challenge>", "signature": "0x<the 65-byte signature, in hex>" }';

type Endpoint = (typeof instances.Endpoint)[number];
type AccountEndpoint = (typeof accountRoutes.Endpoint)[number];

type Route<E> =
  | { readonly kind: "ok"; readonly id: string; readonly endpoint: E }
  | { readonly kind: "invalid" }
  | { readonly kind: "other method" }
  | { readonly kind: "none" };

const ACCOUNT_ID = /^[1-9][0-9]{0,15}$/;

const parsePath = <E extends Endpoint | AccountEndpoint>(endpoints: readonly E[], safe: RegExp, method: string, pathname: string): Route<E> => {
  let found: Route<E> = { kind: "none" };
  for (const endpoint of endpoints) {
    const raw = idOn(endpoint, pathname);
    if (raw === undefined) continue;
    let id: string;
    try {
      id = decodeURIComponent(raw);
    } catch {
      return { kind: "invalid" };
    }
    if (!safe.test(id)) return { kind: "invalid" };
    if (endpoint.method.toUpperCase() === method) return { kind: "ok", id, endpoint };
    found = { kind: "other method" };
  }
  return found;
};

const secured = (response: Response): Response => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, headers });
};

const addressIn = (value: unknown): string | undefined => (typeof value === "string" && ADDRESS.test(value.toLowerCase()) ? value.toLowerCase() : undefined);

const linkedBody = (read: BodyRead) => {
  if (!read.ok || !isRecord(read.data)) return undefined;
  const { challenge, signature } = read.data;
  const account = addressIn(read.data.account);
  if (account === undefined || typeof challenge !== "string" || typeof signature !== "string") return undefined;
  return { account, challenge, signature };
};

// spec/index.md, "Story: Choose a repository"
const listOf = (env: SmartContractorEnv, user: string) => env.PREVIEWS.getByName(`user/${user}`);

const bySlug = (a: { readonly slug: string }, b: { readonly slug: string }) => a.slug.localeCompare(b.slug);

const agentRoute = async (request: Request, url: URL, env: SmartContractorEnv): Promise<Response | undefined> => {
  const route = `${request.method} ${url.pathname}`;
  const links = () => env.LINKS.getByName("links");
  const signInFirst = () => jsonResponse({ ok: false, error: "sign in with GitHub first" }, 401);
  if (route === "GET /api/github/login" || route === "GET /api/github/callback") {
    if (!signInConfigured(env)) return jsonResponse({ error: "github_sign_in_not_configured" }, 503);
    return secured(route === "GET /api/github/login" ? startSignIn(env, url) : await finishSignIn(env, request, url, (user, repositories) => listOf(env, user).administers(repositories?.map(({ id }) => id))));
  }
  if (route === "POST /api/github/logout") {
    const user = await sessionUser(env, request);
    if (user !== undefined) await listOf(env, user.id).administers(undefined);
    return secured(endSession());
  }
  if (route === "GET /api/github/repositories") {
    const user = await sessionUser(env, request);
    if (user === undefined) return jsonResponse({ ok: false, error: "sign in with GitHub first" }, 401, UNSHARED);
    const administered = await listOf(env, user.id).administered();
    if (administered === undefined) return jsonResponse({ repositories: null }, 200, UNSHARED);
    const installed = await env.INSTALLATIONS.getByName("installations").installed();
    const chosen = installed.filter(({ id }) => chooses(true, administered.includes(id), true));
    return jsonResponse({ repositories: chosen.map(({ slug, private: isPrivate }) => ({ slug, private: isPrivate })).sort(bySlug) }, 200, UNSHARED);
  }
  if (route === "GET /api/github/session") {
    const user = await sessionUser(env, request);
    return user === undefined ? signInFirst() : jsonResponse({ login: user.login, account: (await links().account(user.id)) ?? null });
  }
  if (route === "POST /api/link/challenge") {
    const user = await sessionUser(env, request);
    if (user === undefined) return signInFirst();
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    const account = read.ok && isRecord(read.data) ? addressIn(read.data.account) : undefined;
    if (account === undefined) return jsonResponse({ ok: false, error: 'the body is { "account": "0x<its 40 hex digits>" }' }, 400);
    return jsonResponse({ challenge: await links().challenge(user.id, user.login, account) });
  }
  if (route === "POST /api/link") {
    const user = await sessionUser(env, request);
    if (user === undefined) return signInFirst();
    const body = linkedBody(await readJsonBounded(request, MAX_BODY_BYTES));
    if (body === undefined) return jsonResponse({ ok: false, error: LINK_BODY }, 400);
    const { account, challenge, signature } = body;
    if ((await links().pending(user.id, account)) !== challenge) {
      return jsonResponse({ ok: false, error: "ask for a new challenge: this one was not given to you for this account, or is used or expired" }, 409);
    }
    const signed = signedBy(account, challenge, signature);
    if (!signed) return jsonResponse({ ok: false, error: `the signature is not ${account}'s signature of the challenge` }, 401);
    if (!(await links().link(user.id, account, challenge, signed))) {
      return jsonResponse({ ok: false, error: "ask for a new challenge: this one was used or expired before it was signed" }, 409);
    }
    return jsonResponse({ ok: true, login: user.login, account });
  }
  if (route === "POST /api/claims") {
    const authorization = request.headers.get("authorization");
    const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, authorization));
    if (caller?.by !== "Contractor") return jsonResponse({ ok: false, error: "a claim is relayed as the Contractor" }, caller === undefined ? 401 : 403);
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    const found = claimIn(read.ok ? read.data : undefined);
    if (!("ignored" in found) && found.stated !== undefined) return jsonResponse({ ok: false, error: "an account is linked only from a comment GitHub delivers" }, 403);
    const { status, body } = await hireClaimant(env, url.origin, found, (budget, id, hire) => budget.claim(id, authorization, hire));
    return jsonResponse(body, status);
  }
  return undefined;
};

const FUNDING_BODY = 'the body is { "repository": "owner/repo", "account": "0x<its 40 hex digits>", "amount": "<USDC units, in whole cents>" }, with "validAfter" and "signature": the account\'s signature of the authorization it answers to sign, for the Contractor to send it';
const MERGED_BODY = 'the body is { "job": 1, "pullRequest": "https://github.com/owner/repo/pull/1", "mergeCommit": "<40 hex digits>", "mergedAt": "<ISO 8601>" }';
const UNITS = /^[1-9][0-9]{0,19}$/;
const UINT64_MAX = 2n ** 64n - 1n;

const fundingBody = (read: BodyRead) => {
  if (!read.ok || !isRecord(read.data)) return undefined;
  const { repository, amount, validAfter, signature } = read.data;
  const account = addressIn(read.data.account);
  if ((signature === undefined) !== (validAfter === undefined)) return undefined;
  if (signature !== undefined && (typeof signature !== "string" || !Number.isSafeInteger(validAfter))) return undefined;
  const parsed = typeof repository === "string" ? parseRepository(repository) : undefined;
  if (parsed === undefined || account === undefined || typeof amount !== "string" || !UNITS.test(amount)) return undefined;
  const units = BigInt(amount);
  if (units % UNITS_PER_CENT !== 0n || units > UINT64_MAX) return undefined;
  return { repository: parsed, account, units, signed: signature === undefined ? undefined : { signature, validAfter: Number(validAfter) } };
};

// spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Pay what is owed"; spec/index.md, "Story: Get back what is not spent"
const accountRoute = async (request: Request, url: URL, env: SmartContractorEnv): Promise<Response | undefined> => {
  const match = /^\/api\/budgets\/([^/]+)\/(funding|merged|refunds)$/.exec(url.pathname);
  if (match === null || request.method !== (match[2] === "refunds" ? "GET" : "POST")) return undefined;
  const id = match[1];
  if (!SAFE_ID.test(id)) return jsonResponse({ ok: false, error: "invalid budget id" }, 400);
  if (match[2] === "refunds") {
    const shown = await shownBudget(request, env, id);
    if (shown instanceof Response) return shown;
    if (!env.CLIENT_ACCOUNT_ADDRESS || !env.COMMERCE_ADDRESS) return jsonResponse({ error: "client_account_not_configured" }, 503, shown.headers);
    const due = await env.BUDGETS.getByName(id).refunds();
    return due === undefined ? jsonResponse({ ok: false, error: "the client account cannot be read now; try again" }, 502, shown.headers) : jsonResponse(due, 200, shown.headers);
  }
  const read = await readJsonBounded(request, MAX_BODY_BYTES);
  const budget = env.BUDGETS.getByName(id);
  if (match[2] === "merged") {
    const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, request.headers.get("authorization")));
    if (caller?.by !== "Contractor") return jsonResponse({ ok: false, error: "a merge's evidence is relayed as the Contractor" }, caller === undefined ? 401 : 403);
    const job = read.ok && isRecord(read.data) && Number.isSafeInteger(read.data.job) && Number(read.data.job) >= 1 ? Number(read.data.job) : undefined;
    const evidence = read.ok ? parseEvidence(read.data) : undefined;
    if (job === undefined || evidence === undefined) return jsonResponse({ ok: false, error: MERGED_BODY }, 400);
    const recorded = await budget.mergedAs(job, evidence);
    if ("error" in recorded) return jsonResponse({ ok: false, error: recorded.error }, 409);
    await payHeld(env, id, job);
    return jsonResponse({ ok: true, job, evidence: recorded.evidence });
  }
  if (!env.CLIENT_ACCOUNT_ADDRESS || !env.COMMERCE_ADDRESS) return jsonResponse({ error: "client_account_not_configured" }, 503);
  const body = fundingBody(read);
  if (body === undefined) return jsonResponse({ ok: false, error: FUNDING_BODY }, 400);
  const expected = budgetId(body.repository, new Date());
  if (expected !== id) return jsonResponse({ ok: false, error: `this week, ${body.repository.owner}/${body.repository.name} funds budget ${expected}` }, 409);
  const shown = await shownBudget(request, env, id);
  if (shown instanceof Response) return shown;
  const account = await accountOf(request, env);
  if (account instanceof Response) return account;
  if (account !== body.account || !(await env.LINKS.getByName("links").linked(account))) return jsonResponse({ ok: false, error: NOT_LINKED }, 403, shown.headers);
  const periodEnd = present(weekEnd(id), `the week of budget ${id}`);
  const refused = await budget.fundingRefused(body.account, Number(body.units / UNITS_PER_CENT), periodEnd);
  if (refused !== undefined) return jsonResponse({ ok: false, error: refused }, 409, shown.headers);
  const key = await budget.key();
  const clientAccount = env.CLIENT_ACCOUNT_ADDRESS.toLowerCase();
  const chainId = Number(/^eip155:(\d+)$/.exec(env.CHAIN)?.[1]);
  const authorization = (validAfter: number): FundingAuthorization => ({
    usdc: { address: env.USDC_ADDRESS.toLowerCase(), name: env.USDC_NAME, version: env.USDC_VERSION },
    chainId,
    account: clientAccount,
    customer: body.account,
    budgetKey: key,
    units: body.units,
    periodEnd,
    validAfter,
  });
  if (body.signed === undefined) return jsonResponse({ sign: fundingTyped(authorization(Math.floor(Date.now() / 1000) - VALID_FROM_SECONDS)), periodEnd }, 200, shown.headers);
  const sent = await budget.fundingSigned(authorization(body.signed.validAfter), body.signed.signature);
  if ("error" in sent) return jsonResponse({ ok: false, error: sent.error }, 409, shown.headers);
  return jsonResponse({ ok: true, transaction: sent.transaction, periodEnd }, 202, shown.headers);
};


// spec/index.md, "Story: Pay the retainer"
const takeRetainer = async (request: Request, env: SmartContractorEnv, id: string, retain: (held: Held) => Promise<Answer>): Promise<Response> => {
  const known = heldBefore(request);
  const claimed = known === undefined ? undefined : await env.PAYMENTS.getByName("payments").claimed(known.identity);
  if (claimed !== undefined && claimed.budget !== id) return jsonResponse({ ok: false, error: "this payment has already been used" }, 409);
  if (known !== undefined && claimed !== undefined) {
    const { status, body, headers } = await retain(known);
    return jsonResponse(body, status, headers);
  }
  const held = await hold(request, env);
  if (held.kind === "answer") {
    const { status, headers } = held.response;
    return jsonResponse(await held.response.json(), status, Object.fromEntries(headers));
  }
  const owner = await env.PAYMENTS.getByName("payments").claim(held.held.identity, id);
  if (owner !== id) return jsonResponse({ ok: false, error: "this payment has already been used" }, 409);
  const { status, body, headers } = await retain(held.held);
  return jsonResponse(body, status, headers);
};

const retainedRepository = async (env: SmartContractorEnv, id: string): Promise<Retained | undefined> => {
  const now = new Date();
  return (await env.INSTALLATIONS.getByName("installations").installed()).find(({ slug }) => {
    const repository = parseRepository(slug);
    return repository !== undefined && budgetId(repository, now) === id;
  });
};

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
const shownBudget = async (request: Request, env: SmartContractorEnv, id: string): Promise<{ readonly snapshot: BudgetSnapshot; readonly headers: Record<string, string> } | Response> => {
  const repository = (await env.INSTALLATIONS.getByName("installations").installed()).find(({ slug }) => {
    const named = parseRepository(slug);
    return named !== undefined && isBudgetOf(named, id);
  });
  const snapshot = await env.BUDGETS.getByName(id).read(id);
  const user = await sessionUser(env, request);
  const { contractor, speaksFor } = await callerOf(request, env, user);
  const open = repository !== undefined && !repository.private;
  const customer = speaksFor("Customer", snapshot.budget.customer);
  if (budgetShown(open, contractor, customer)) return { snapshot, headers: open ? {} : UNSHARED };
  if (user === undefined) return jsonResponse({ ok: false, error: "sign in with GitHub", signIn: `/api/github/login?return=${encodeURIComponent(`/r?id=${id}`)}` }, 401, UNSHARED);
  return jsonResponse({ error: "not found" }, 404, UNSHARED);
};

const UNSHARED = { "cache-control": "private, no-store" };

const callerOf = async (request: Request, env: SmartContractorEnv, user: { readonly id: string } | undefined) => {
  const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, request.headers.get("authorization")));
  const linked = user === undefined ? undefined : await env.LINKS.getByName("links").account(user.id);
  return {
    contractor: caller?.by === "Contractor",
    speaksFor: (role: "Customer", account: string) => account !== "" && ((caller?.by === role && caller.who === account) || linked === account),
  };
};

const accountOf = async (request: Request, env: SmartContractorEnv): Promise<string | Response> => {
  const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, request.headers.get("authorization")));
  if (caller?.by === "Customer") return caller.who;
  const user = await sessionUser(env, request);
  if (user === undefined) return jsonResponse({ ok: false, error: "sign in with GitHub, or send the customer's bearer token" }, 401);
  return (await env.LINKS.getByName("links").account(user.id)) ?? jsonResponse({ ok: false, error: NOT_LINKED }, 403);
};

const NO_FUNDED_EVENT = "the client account emitted no Funded event for this budget in the transaction";

const readBudget = async (request: Request, env: SmartContractorEnv, id: string): Promise<Response> => {
  const shown = await shownBudget(request, env, id);
  return shown instanceof Response ? shown : jsonResponse(shown.snapshot, 200, shown.headers);
};

const PREVIEW_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)\/preview$/;

const NOT_PREVIEWED: Handled = {
  status: 403,
  body: { ok: false, error: "only a GitHub login signed in here with admin rights on a repository the App is installed on sees its preview" },
};

interface Preview {
  readonly repository: string;
  readonly candidates: readonly { readonly source: string; readonly link: string; readonly title: string }[];
  readonly warnings: readonly string[];
}

const PREVIEW_MS = 600_000;

const PREVIEW_DEPENDENCIES = 10;

export class PreviewsDO extends DurableObject {
  private async kept<T>(key: string): Promise<T | undefined> {
    const found = await this.ctx.storage.get<{ until: number; value: T }>(key);
    return found !== undefined && found.until > Date.now() ? found.value : undefined;
  }

  private async keep(key: string, value: unknown, lifetimeMs = PREVIEW_MS): Promise<void> {
    const until = Date.now() + lifetimeMs;
    await this.ctx.storage.put(key, { until, value });
    await this.ctx.storage.setAlarm(until);
  }

  admin(user: string): Promise<boolean> {
    return this.kept<true>(`admin:${user}`).then((admin) => admin === true);
  }

  admitted(user: string): Promise<void> {
    return this.keep(`admin:${user}`, true);
  }

  preview(): Promise<Preview | undefined> {
    return this.kept<Preview>("preview");
  }

  previewed(preview: Preview): Promise<void> {
    return this.keep("preview", preview);
  }

  // spec/index.md, "Story: Choose a repository"
  administered(): Promise<number[] | undefined> {
    return this.kept<number[]>("administered");
  }

  async administers(repositories: readonly number[] | undefined): Promise<void> {
    if (repositories === undefined) await this.ctx.storage.delete("administered");
    else await this.keep("administered", repositories, SESSION_MS);
  }

  issues(key: string): Promise<Issue[] | undefined> {
    return this.kept<Issue[]>(`issues:${key}`);
  }

  issuesRead(key: string, issues: readonly Issue[]): Promise<void> {
    return this.keep(`issues:${key}`, issues);
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

// spec/index.md, "A preview is answered only to an admin of a repository the App is installed on, and changes nothing"
const preview = async (request: Request, match: RegExpExecArray, env: SmartContractorEnv): Promise<Handled> => {
  const floor = Date.now() + REFUSAL_FLOOR_MS;
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return { status: 400, body: { ok: false, error: "not a repository: /api/github/repos/<owner>/<name>/preview" } };
  const user = await sessionUser(env, request);
  const found = user === undefined ? undefined : await env.INSTALLATIONS.getByName("installations").installation(slug);
  const repository = found && { slug, id: found.id, installation: found.installation };
  const kept = repository && env.PREVIEWS.getByName(`${repository.installation}/${slug}`);
  const known = user !== undefined && kept !== undefined && (await kept.admin(user.id));
  const admin = known || (user !== undefined && (await anAdmin(env, repository, [user.id])));
  if (admin === "unconfigured") return GITHUB_NOT_CONFIGURED;
  if (!previewed(user !== undefined, admin, repository !== undefined) || repository === undefined || kept === undefined || user === undefined) {
    await notBefore(floor);
    return NOT_PREVIEWED;
  }
  if (!known) await kept.admitted(user.id);
  const cached = await kept.preview();
  if (cached !== undefined) return { status: 200, body: cached };
  const work = Effect.provide(findWorkIn(slug as Slug, [], contractors(env), PREVIEW_DEPENDENCIES), NpmRegistry);
  const read = await readGitHub(env, repository.installation, work);
  if (!read.ok) return read.answer;
  const candidates = read.value.candidates.map(({ source, link, title }) => ({ source, link, title }));
  const answered: Preview = { repository: slug, candidates, warnings: read.value.warnings };
  await kept.previewed(answered);
  return { status: 200, body: answered };
};

const ISSUES_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)\/issues(?:\/([1-9]\d{0,9}))?$/;

const NO_PUBLIC_REPOSITORY: Handled = { status: 404, body: { ok: false, error: "the App is installed on no public repository by this name" } };

// spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App"
const keptIssues = async (
  env: GitHubReader,
  installation: number,
  kept: { issues(key: string): Promise<Issue[] | undefined>; issuesRead(key: string, issues: readonly Issue[]): Promise<void> },
  key: string,
  read: (token: string) => Promise<Issue[] | undefined>,
): Promise<Read<Issue[]>> => {
  const cached = await kept.issues(key);
  if (cached !== undefined) return { ok: true, value: cached };
  const token = await tokenFor(env, installation);
  if (!token.ok) return token;
  const issues = await read(token.value).catch((error: unknown) => {
    logError("github", { installation, failure: error });
    return undefined;
  });
  if (issues === undefined) return { ok: false, answer: GITHUB_UNAVAILABLE };
  await kept.issuesRead(key, issues);
  return { ok: true, value: issues };
};

// spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
const jobsOf = async (env: SmartContractorEnv, issues: readonly Issue[], posts: readonly JobPost[]): Promise<PostedIssue[]> => {
  const byIssue = Map.groupBy(posts, (post) => post.issue);
  const candidates = issues.filter(isOpenJob).flatMap(({ number }) => {
    const onIssue = byIssue.get(number) ?? [];
    return [...new Set(onIssue.map(({ kind }) => kind))].map((kind) => claimedPost(onIssue, number, kind));
  });
  const offers = new Map<string, Map<number, Offer>>();
  await Promise.all([...Map.groupBy(candidates, (post) => post.budget)].map(async ([budget, jobs]) => {
    const available = await env.BUDGETS.getByName(budget).offers(jobs);
    offers.set(budget, new Map(available.map(({ job, offer }) => [job, offer])));
  }));
  return issues.map((issue) => ({
    ...issue,
    jobs: (byIssue.get(issue.number) ?? []).map(({ budget, job, kind }) => {
      const offer = offers.get(budget)?.get(job);
      return { budget, job, kind, claimable: offer !== undefined, ...(offer && { offer }) };
    }),
  }));
};

const approved = (env: SmartContractorEnv, installation: number, slug: string) =>
  keptIssues(env, installation, env.PREVIEWS.getByName(`${installation}/${slug}`), "approved", (token) => approvedIssues(env, token, slug));

const newestFirst = (a: Issue, b: Issue) => b.updated.localeCompare(a.updated);

const repositoryIssues = async (match: RegExpExecArray, env: SmartContractorEnv): Promise<Handled> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return { status: 400, body: { ok: false, error: "not a repository: /api/github/repos/<owner>/<name>/issues" } };
  const found = await env.INSTALLATIONS.getByName("installations").installation(slug);
  if (found === undefined || !issuesShown(true, found.private)) return NO_PUBLIC_REPOSITORY;
  const kept = env.PREVIEWS.getByName(`${found.installation}/${slug}`);
  const posts = await env.POSTS.getByName("posts").ofRepository(found.id);
  if (match[3] === undefined) {
    const [recent, open] = await Promise.all([
      keptIssues(env, found.installation, kept, "recent", (token) => recentIssues(env, token, slug)),
      approved(env, found.installation, slug),
    ]);
    if (!recent.ok) return recent.answer;
    if (!open.ok) return open.answer;
    const byNumber = new Map([...recent.value, ...open.value].map((issue) => [issue.number, issue]));
    return { status: 200, body: { issues: await jobsOf(env, [...byNumber.values()].sort(newestFirst), posts) } };
  }
  const number = Number(match[3]);
  const read = await keptIssues(env, found.installation, kept, String(number), async (token) => {
    const issue = await publicIssue(env, token, slug, number);
    if (issue === "missing" || issue === undefined) return issue && [];
    if (issue.comments === 0 || jobLineOf(issue.body) !== undefined || !posts.some((post) => post.issue === number)) return [issue];
    const comments = await issueComments(env, token, slug, number);
    const writeUp = comments && writeUpIn(comments, contractors(env));
    return comments && [{ ...issue, ...(writeUp !== undefined && { writeUp }) }];
  });
  if (!read.ok) return read.answer;
  const [issue] = await jobsOf(env, read.value, posts);
  return issue === undefined ? { status: 404, body: { ok: false, error: "no such issue" } } : { status: 200, body: issue };
};

const browsedRepositories = async (env: SmartContractorEnv) => {
  const posted = new Set(await env.POSTS.getByName("posts").repositories());
  return (await env.INSTALLATIONS.getByName("installations").installed()).filter((repo) => browsed(true, repo.private, posted.has(repo.id)));
};

const postedOpenJobs = async (env: SmartContractorEnv): Promise<Handled> => {
  const posts = env.POSTS.getByName("posts");
  const open = await browsedRepositories(env);
  const jobs: PostedIssue[] = [];
  for (const { installation, slug, id } of open) {
    const read = await approved(env, installation, slug);
    if (!read.ok) return read.answer;
    if (read.value.length === 0) continue;
    const shown = await jobsOf(env, read.value.filter(isOpenJob), await posts.ofRepository(id));
    jobs.push(...shown.filter(({ jobs }) => jobs.some(({ claimable }) => claimable)));
  }
  return { status: 200, body: { jobs: jobs.sort(newestFirst) } };
};

const worker = {
  // spec/index.md, "The operator is low once its coin pays for fewer than 50 of its costliest calls, and its allowance below 8 USDC"; spec/index.md, "A USDC transfer into the revenue account is told when, a ninety-sixth of the Worker's day after it is safe, no retainer the Worker credited matches it"
  scheduled(controller: ScheduledController, env: SmartContractorEnv, ctx: ExecutionContext): void {
    const alerts = env.ALERTS.getByName("alerts");
    ctx.waitUntil(controller.cron === EVERY_QUARTER_HOUR ? alerts.watchRevenue().then(() => env.FUNDINGS.getByName("fundings").read()) : alerts.watch());
    if (controller.cron === EVERY_QUARTER_HOUR) ctx.waitUntil(alerts.retell());
  },
  async fetch(request: Request, env: SmartContractorEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (OAUTH_PATHS.includes(url.pathname)) return oauth(request, env, ctx);
    if (url.pathname === "/api/oauth/authorize") return secured(await authorize(request, env));
    if (url.pathname === MCP_METADATA) return mcp(request, env, ctx, (routed) => worker.fetch(routed, env, ctx));
    if (request.method === "GET" && url.pathname === "/api/health") {
      return jsonResponse({ ok: true });
    }
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/llms.txt") return llms(env);
    if (url.pathname === "/api/github/webhook") {
      if (request.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405);
      const { status, body } = await webhook(request, env);
      return jsonResponse(body, status);
    }
    const previewing = PREVIEW_PATH.exec(url.pathname);
    if (previewing !== null) {
      if (request.method !== "GET") return jsonResponse({ error: "method not allowed" }, 405);
      const { status, body } = await preview(request, previewing, env);
      return jsonResponse(body, status);
    }
    const listed = JOBS_PATH.exec(url.pathname);
    if (listed !== null) {
      if (request.method !== "GET") return jsonResponse({ error: "method not allowed" }, 405);
      return repositoryJobs(listed, request, env);
    }
    const listing = ISSUES_PATH.exec(url.pathname);
    if (listing !== null || url.pathname === "/api/github/jobs") {
      if (request.method !== "GET") return jsonResponse({ error: "method not allowed" }, 405);
      const { status, body } = listing === null ? await postedOpenJobs(env) : await repositoryIssues(listing, env);
      return jsonResponse(body, status);
    }
    if (request.method === "GET" && url.pathname === "/api/github/repos") {
      return jsonResponse({ repositories: (await browsedRepositories(env)).map(({ slug }) => ({ slug })).sort(bySlug) });
    }
    const repository = REPOSITORY_PATH.exec(url.pathname);
    if (repository !== null) {
      if (request.method !== "GET") return jsonResponse({ error: "method not allowed" }, 405);
      return installation(repository, env);
    }
    const agents = await agentRoute(request, url, env);
    if (agents !== undefined) return agents;
    const accountCalls = await accountRoute(request, url, env);
    if (accountCalls !== undefined) return accountCalls;
    if (url.pathname === "/api/mcp") {
      if (request.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405, { allow: "POST" });
      const read = await readJsonBounded(request, MAX_BODY_BYTES);
      if (!read.ok) return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: read.error } }, read.status);
      const answered = await mcp(new Request(request, { body: JSON.stringify(read.data) }), env, ctx, (routed) => worker.fetch(routed, env, ctx));
      const headers = new Headers(answered.headers);
      for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
      return new Response(answered.body, { status: answered.status, headers });
    }
    const account = parsePath(accountRoutes.Endpoint, ACCOUNT_ID, request.method, url.pathname);
    if (account.kind === "invalid") return jsonResponse({ ok: false, error: "invalid account id" }, 400);
    if (account.kind === "other method") return jsonResponse({ error: "method not allowed" }, 405);
    if (account.kind === "ok" && account.endpoint.method === "Get") return readAccount(request, env, account.id);
    if (account.kind === "ok" && account.endpoint.does === "retain") {
      const stub = env.ACCOUNTS.getByName(account.id);
      const repository = (await env.INSTALLATIONS.getByName("installations").installed()).find(({ id }) => String(id) === account.id);
      return takeRetainer(request, env, account.id, (held) => stub.retain(held, repository));
    }
    if (account.kind === "ok") {
      const { status, body } = await env.ACCOUNTS.getByName(account.id).post(url.pathname, request.headers.get("authorization"), await readJsonBounded(request, MAX_BODY_BYTES));
      return jsonResponse(body, status);
    }
    const route = parsePath(instances.Endpoint, SAFE_ID, request.method, url.pathname);
    if (route.kind === "invalid") {
      return jsonResponse({ ok: false, error: "invalid budget id" }, 400);
    }
    if (route.kind === "other method") {
      return jsonResponse({ error: "method not allowed" }, 405);
    }
    if (route.kind === "none") {
      return jsonResponse({ error: "not found" }, 404);
    }
    const { id, endpoint } = route;
    const stub = env.BUDGETS.getByName(id);
    if (endpoint.method === "Get") {
      return readBudget(request, env, id);
    }
    if (endpoint.does === "retain") {
      const repository = await retainedRepository(env, id);
      return takeRetainer(request, env, id, (held) => stub.retain(id, url.pathname, held, repository));
    }
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    if (endpoint.does === "fund") {
      const accounts = chainClientAccounts(env);
      if (accounts === undefined) return jsonResponse({ error: "client_account_not_configured" }, 503);
      const transaction = accountTransaction(read);
      if (transaction === undefined) return jsonResponse({ ok: false, error: FUND_BODY }, 400);
      const account = await accountOf(request, env);
      if (account instanceof Response) return account;
      const budget = await stub.key();
      const found = await Effect.runPromise(
        accounts.funding(budget, transaction).pipe(
          Effect.map((funding) => ({ kind: "funded" as const, funding })),
          Effect.catchTags({
            Unconfirmed: () => Effect.succeed({ kind: "answer" as const, status: 503, body: { error: "funding_unconfirmed", message: TRANSACTION_UNCONFIRMED } }),
            NotFunding: ({ reason, ofBudget }) => Effect.succeed({ kind: "answer" as const, status: 400, body: { ok: false, error: reason }, ofBudget }),
            Unreachable: ({ reason }) =>
              Effect.as(loggedError("chain", { budget, transaction, failure: reason }), { kind: "answer" as const, status: 502, body: { error: "chain_unavailable" } }),
          }),
        ),
      );
      if (found.kind === "answer") {
        const theirs = !("ofBudget" in found) || !found.ofBudget || (await stub.read(id)).budget.customer === account;
        return jsonResponse(theirs ? found.body : { ok: false, error: NO_FUNDED_EVENT }, found.status);
      }
      if (found.funding.funder !== account) return jsonResponse({ ok: false, error: NO_FUNDED_EVENT }, 400);
      const linked = await env.LINKS.getByName("links").linked(found.funding.funder);
      const { status, body } = await stub.fund(id, url.pathname, found.funding, linked);
      return jsonResponse(body, status);
    }
    if (endpoint.does === "stop") {
      const accounts = chainClientAccounts(env);
      if (accounts === undefined) return jsonResponse({ error: "client_account_not_configured" }, 503);
      const transaction = accountTransaction(read);
      if (transaction === undefined) return jsonResponse({ ok: false, error: STOP_BODY }, 400);
      const account = await accountOf(request, env);
      if (account instanceof Response) return account;
      const budget = await stub.key();
      const found = await Effect.runPromise(
        accounts.stopping(budget, transaction).pipe(
          Effect.map((stopping) => ({ kind: "stopped" as const, stopping })),
          Effect.catchTags({
            Unconfirmed: () => Effect.succeed({ kind: "answer" as const, status: 503, body: { error: "stop_unconfirmed", message: TRANSACTION_UNCONFIRMED } }),
            NotStopping: ({ reason }) => Effect.succeed({ kind: "answer" as const, status: 400, body: { ok: false, error: reason } }),
            Unreachable: ({ reason }) =>
              Effect.as(loggedError("chain", { budget, transaction, failure: reason }), { kind: "answer" as const, status: 502, body: { error: "chain_unavailable" } }),
          }),
        ),
      );
      if (found.kind === "answer") return jsonResponse(found.body, found.status);
      if (found.stopping.stopper !== account) return jsonResponse({ ok: false, error: NOT_ITS_STOP }, 400);
      const { status, body } = await stub.stop(id, url.pathname, found.stopping);
      return jsonResponse(body, status);
    }
    const { status, body } = await stub.post(id, url.pathname, request.headers.get("authorization"), read);
    return jsonResponse(body, status);
  },
} satisfies ExportedHandler<SmartContractorEnv>;

export default worker;
