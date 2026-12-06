import { DurableObject } from "cloudflare:workers";
import { Cause, Data, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { type Budget, type Column, type JobKind, type JobPost, boarded, budgetShown, claimFee, jobLinksShown, submissionShown, claimed, claimedKind, claimedPost, column, enabled, grace, instances, jobAt, jobsShown, mergedPosts, previewed, issuesShown, type AlertIssue, alertStep, allowanceLow, keepsFailing, operatorLow } from "../gen/index.ts";
import { linkAfter } from "../gen/work.ts";
import { type Claim, type Claimant, type NotAClaim, type Posting, claimIn, postedIn } from "../src/github/claim.ts";
import { type Board, cardOf, columns, ensureBoard, makePrivate, placeCard, setColumn } from "../src/github/board.vibe";
import { CHALLENGE_MS, challengeText, signedBy } from "../src/hedera/link.ts";
import type { Sent } from "../src/ledger.ts";
import type { Rejected } from "../gen/index.effect.vibe";
import { Budgets, type Kept, type Logs, budgetsIn, type NotTheCaller, reason } from "../src/app.vibe";
import { type ClientAccounts, type AccountCall, type ClientAccountConfig, type AccountWriter, type Funding, type SignedCall, type Stopping, hederaClientAccounts, hederaAccountWriter } from "../src/hedera/client-account.vibe";
import { type AccountAt, COMMIT_GAS, COMPLETE_GAS, type ContractCall, ACCOUNT_ACTIVE, EXPIRY_MARGIN_MS, KERNEL, type MergeEvidence, REFUND_GAS, SETTLE_GAS, SUBMIT_GAS, commitData, completable, completeData, dueRefunds, evidenceOf, evmAddress, fundingCalls, parseEvidence, refundUncommittedData, settleData, submitData, weekEnd } from "../src/hedera/calls.ts";
import { budgetId, isBudgetOf, legacyBudgetId, parseRepository } from "../src/github/repository.ts";
import { ACCOUNT, TRANSACTION_ID, mirrorNode } from "../src/hedera/mirror.ts";
import { HEDERA_MAINNET_USDC, HEDERA_TESTNET_USDC, mirrorNodeUrlForNetwork } from "@x402/hedera";
import { type OperatorConfig, hederaOperator } from "../src/hedera/operator.vibe";
import { NotAssociated, type Payer, type PayerConfig, type Signed, hederaPayer } from "../src/hedera/payout.vibe";
import { type Logged, type Outbox, type Topic, hederaTopic, publish } from "../src/hedera/topic.vibe";
import {
  GitHubAccess,
  NpmRegistry,
  type Slug,
  commentFor,
  commentOn,
  editComment,
  ensureLabel,
  issueTitled,
  openIssue,
  pullsAt,
  readClosing,
  reopenIssue,
  slugOf as repositorySlug,
} from "../src/github/github.vibe";
import { checksIn } from "../src/github/criteria.vibe";
import { type IssueCriteria, criteriaReport } from "../src/github/report.vibe";
import { found as findWorkIn } from "../src/github/find.vibe";
import { checkPassed, issuesMerged } from "../src/github/merges.vibe";
import { idOn } from "../src/kinds/endpoint.vibe";
import { type Issue, isOpenJob } from "../src/github/issues.ts";
import { posted } from "../src/routes.vibe";
import { type Caller, bearer, checker, clock, funder, merger, payer, paymaster, relayer } from "../src/sign-in.auth.vibe";
import type { SmartContractorEnv } from "../alchemy.run.ts";
import { SAFE_ID, answer } from "./mcp.ts";
import { type Held, type PaymentIdentity, RETAINER_CENTS, type RetainerEnv, collect, credited, hold, refusedBeforeSubmitting } from "./retainer.ts";
import {
  type Checked,
  type Closed,
  type Commented,
  type GitHubEnv,
  type Repository,
  MAX_WEBHOOK_BYTES,
  canRead,
  deliveryOf,
  finishSignIn,
  installUrl,
  installationToken,
  isAdmin,
  postedJobs,
  publicIssue,
  publicIssues,
  sessionUser,
  signInConfigured,
  signedBy as signedByGitHub,
  slugOf,
  startSignIn,
} from "./github.ts";

export { InstallationsDO } from "./installations.ts";

interface BudgetSnapshot {
  readonly id: string;
  readonly key: string;
  readonly budget: Budget;
  readonly log: readonly Sent[];
  /** The link to the repository's board, once there is one. */
  readonly board: string | null;
}

/**
 * The repository a budget is for, the App's installation on it, and the link to its board: undefined until the board is
 * made, null where the repository has none, and when it is asked for again, a day after GitHub last refused it.
 */
interface Place {
  readonly slug: string;
  readonly repository: number;
  readonly installation: number;
  readonly board: string | null | undefined;
  readonly retryAt: number | undefined;
}

/** A job's card: the column the board last showed it in. */
interface Card {
  readonly job: number;
  readonly placed: Column | undefined;
}

/** A card a budget asks its repository's board to show: what its job field holds, the issue it shows and its job's column. */
interface Wanted {
  readonly card: string;
  readonly content: string;
  readonly column: Column;
}

/**
 * What a repository's board keeper answers a budget: the link to the board, or null where GitHub refused it or the
 * repository has none, with when it is asked for again; and the cards asked for that are settled, each shown in its
 * column or refused by GitHub on the board as just read. Not ok where anything is to be tried again.
 */
type Arranged =
  | { readonly ok: true; readonly board: string | null; readonly retryAt: number | undefined; readonly settled: readonly string[] }
  | { readonly ok: false };

/** Where a budget's job stands, as a repository's page shows it. */
interface Standing {
  readonly job: number;
  readonly column: string;
  readonly status: string;
  readonly fee: number;
  /** The agent's account, or null where the caller may not read the job's budget. */
  readonly agent: string | null;
  readonly pullRequest: string | null;
  readonly paid: string | null;
}

/** A job posted for a budget, the node of the issue it was posted on, and its kind. */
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

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type BodyRead =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly status: 400 | 413; readonly error: string };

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

class Unreadable extends Data.TaggedError("Unreadable")<{ readonly status: 400 | 413; readonly error: string }> {}

/** What the request's body carries for a step, judged only once the caller may send that step. */
const carried = (read: BodyRead): Effect.Effect<Record<string, unknown>, Unreadable> => {
  if (!read.ok) return Effect.fail(new Unreadable({ status: read.status, error: read.error }));
  if (!isRecord(read.data)) return Effect.fail(new Unreadable({ status: 400, error: "body must be a JSON object with what the step carries" }));
  if ("by" in read.data || "who" in read.data) return Effect.fail(new Unreadable({ status: 400, error: "the sender comes from sign-in, not from the body" }));
  return Effect.succeed(read.data);
};

const FUND_BODY = 'the body names only the transaction that funded the budget: { "transaction": "0.0.1234@1700000000.000000000" }';
const STOP_BODY = 'the body names only the transaction that stopped the budget in the client account: { "transaction": "0.0.1234@1700000000.000000000" }';
const NOT_ITS_STOP = "the transaction stopped no budget its customer funded in the client account that holds this one";
const NOT_LINKED = "link the funding account to a GitHub login at /link first";
const UNCONFIRMED: Answer = {
  status: 503,
  body: { error: "payment_unconfirmed", message: "The payment may still go through. Retry with the same payment: it is never charged twice." },
  headers: {},
};
const TRANSACTION_UNCONFIRMED = "The mirror node does not have the transaction yet. Retry with the same transaction: it is never counted twice.";

/** The transaction a request to fund or stop names, when its body names that and nothing else. */
const accountTransaction = (read: BodyRead): string | undefined => {
  if (!read.ok || !isRecord(read.data) || Object.keys(read.data).length !== 1) return undefined;
  const { transaction } = read.data;
  return typeof transaction === "string" && TRANSACTION_ID.test(transaction) ? transaction : undefined;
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
    readonly HCS_TOPIC?: string;
    readonly DAY_LENGTH_MS: string;
    readonly BEARER_TOKENS: string;
    readonly BUDGET_KEY_SECRET: string;
    readonly BOARDS: { getByName(name: string): { arrange(slug: string, repository: number, installation: number, wanted: readonly Wanted[]): Promise<Arranged> } };
    readonly POSTS: { getByName(name: string): { ofBudget(budget: string): Promise<readonly Posted[]> } };
  };

const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 300_000;

/** When work that failed is tried again: after 1 second, then twice as long each time, up to 5 minutes. */
class Backoff {
  private failures = 0;
  private at: number | undefined;

  failed(): void {
    this.failures += 1;
    this.at = Date.now() + Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.failures - 1));
  }

  succeeded(): void {
    this.failures = 0;
    this.at = undefined;
  }

  waiting(): boolean {
    return (this.at ?? 0) > Date.now();
  }

  /** When to try again: once the wait ends, or soon, in case the try under way never ends. */
  next(): number {
    return this.at ?? Date.now() + FIRST_RETRY_MS;
  }
}

/** A trouble MultiAgency is told of: the title its issue is found again by, and the body, which says what is wrong, with which account or budget, and what to do. */
export interface Alert {
  readonly title: string;
  readonly body: string;
}

/** What the Worker retries that it tells MultiAgency of once it keeps failing: a budget's payouts, client account calls, HCS writes and check reads. */
type Watched = "payout" | "account" | "hcs" | "check";

/** What a budget's Durable Object and the merges tell of their troubles through. */
type Alerting = { readonly ALERTS: { getByName(name: string): { failed(alert: Alert, reverted: boolean): Promise<void>; cleared(title: string): Promise<void> } } };

const WATCHED: Record<Watched, (key: string) => Alert> = {
  payout: (key) => ({
    title: `Payouts keep failing for budget ${key}`,
    body: `The Worker has retried paying a write or starter fee owed on budget \`${key}\` for a quarter of an hour without paying it. Check the operator's HBAR and what is left of its USDC allowance from the revenue account, and that the network and the mirror node answer; the Worker's logs say why under \`payout\`. The fee stays owed and the Worker keeps retrying.`,
  }),
  account: (key) => ({
    title: `Client account calls keep failing for budget ${key}`,
    body: `The Worker has retried a call to the client account, or a read of it, for budget \`${key}\` for a quarter of an hour without it running. Check the operator's HBAR, and that the network and the mirror node answer; the Worker's logs say why under \`account\`. Build fees wait until it runs.`,
  }),
  hcs: (key) => ({
    title: `HCS writes keep failing for budget ${key}`,
    body: `The Worker has retried writing budget \`${key}\`'s events to the HCS topic for a quarter of an hour without writing them. Check the operator's HBAR, and that its key is still the topic's submit key; the Worker's logs say why under \`hcs\`. The events wait in the budget's outbox and nothing is lost.`,
  }),
  check: (key) => ({
    title: `Check reads keep failing for budget ${key}`,
    body: `The Worker has retried reading the check of a pull request merged for budget \`${key}\` for a quarter of an hour of its day without reading it. Check that GitHub answers and that the App's installation on the repository still grants it; the Worker's logs say why under \`github\`. A job whose check is not read by its grace expires unpaid.`,
  }),
};

const revertTitle = (key: string): string => `A client account call reverted for budget ${key}`;

const revertAlert = (key: string, job: number, step: AccountStep, transaction: string): Alert => ({
  title: revertTitle(key),
  body: `The client account reverted the ${step} call for job ${job} of budget \`${key}\`, transaction \`${transaction}\`. It is tried anew the next UTC day. Look the transaction up on HashScan: the day's hire cap, the job's expiry, or a Contractor address replaced on the client account can each refuse it.`,
});

const operatorAlert = (operator: string, tinybars: number): Alert => ({
  title: `The operator ${operator} is low on HBAR`,
  body: `The operator \`${operator}\` holds ${(tinybars / 1e8).toFixed(2)} HBAR, below 50. It pays the fee of every transaction the Worker sends: payouts, client account calls and HCS writes stop once it runs out. Send it HBAR.`,
});

const allowanceAlert = (revenue: string, operator: string, cents: number): Alert => ({
  title: `The allowance from ${revenue} to the operator ${operator} is low`,
  body: `${usdc(cents)} USDC is left of the allowance the revenue account \`${revenue}\` granted the operator \`${operator}\`, below a week's retainer of 8 USDC. Write and starter fees stop being paid once it runs out. Top it up from the revenue account.`,
});

/** The jobs whose fee MultiAgency pays from its own account and owes now: hired, checked, merged and not yet released. */
const owed = (budget: Budget, who: string): number[] =>
  budget.hired.filter(
    (job) => jobAt(budget, job).kind !== "Build" && enabled(budget, { type: "release", job, tx: "unsent", who }, "Contractor"),
  );

/** The build jobs whose fee the client account holds or pays: hired, not yet paid or expired, for an agent with a Hedera account. */
const buildJobs = (budget: Budget): number[] =>
  budget.hired.filter((job) => jobAt(budget, job).kind === "Build" && jobAt(budget, job).status === "Committed" && evmAddress(jobAt(budget, job).agent) !== undefined);

/** The build jobs whose fee the client account owes now: hired, checked, merged and not yet released. */
const owedBuild = (budget: Budget, who: string): number[] =>
  buildJobs(budget).filter((job) => enabled(budget, { type: "release", job, tx: "unsent", who }, "Contractor"));

const UNITS_PER_CENT = 10_000n;

const ACCOUNT_STEPS = ["commit", "release", "settle", "refund"] as const;
type AccountStep = (typeof ACCOUNT_STEPS)[number];

/** Sent: not known to have run. Done: it ran. Reverted: it ran and the client account refused it; it is tried anew only the next UTC day, when the day's release cap resets. */
type AccountCallState = "sent" | "done" | "reverted";
const ACCOUNT_CALL_STATES: readonly AccountCallState[] = ["sent", "done", "reverted"];
const DAY_MS = 86_400_000;
const GRACE_MS = 3 * DAY_MS;

// spec/index.md, "Only the customer who paid the budget's retainer funds it, once, a positive amount for a period that ends after today"
/**
 * Why `account` may not fund the budget with `cents` for a client account period ending `periodEnd`, in seconds since the epoch,
 * when the only reason is that its last day, `day`, has begun: nobody could be hired before it ends. Undefined otherwise.
 */
const tooLate = (budget: Budget, account: string, cents: number, periodEnd: number, day: number): string | undefined =>
  day <= budget.now && enabled(budget, { type: "fund", amount: cents, periodEnd: budget.now + 1, who: account }, "Customer")
    ? `this budget's week ends at ${new Date(periodEnd * 1000).toISOString()}, too soon to hire anyone in it; fund next week's budget`
    : undefined;

const hexOf = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

const sha256 = async (text: string): Promise<string> => hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** The HMAC-SHA256 of `text` under `secret`, as 64 hex digits. */
const keyedHash = async (secret: string, text: string): Promise<string> => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hexOf(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
};

/**
 * The Durable Object's SQLite: the log of the one budget it holds, whatever id it is asked by, and the moment its day 0
 * began. The log is also the outbox of the HCS topic: an event is unwritten until `hcs_written` holds its position.
 */
class BudgetStore implements Logs, Outbox {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly dayMs: number,
  ) {
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, by_role TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_clock (id INTEGER PRIMARY KEY CHECK (id = 0), origin_ms INTEGER NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS payments (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, answer TEXT)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS hcs_written (seq INTEGER PRIMARY KEY REFERENCES budget_events (seq), transaction_id TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS payouts (job INTEGER PRIMARY KEY, signed TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS fundings (transaction_id TEXT PRIMARY KEY, answer TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS stops (transaction_id TEXT PRIMARY KEY, answer TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS escrow_period (id INTEGER PRIMARY KEY CHECK (id = 0), period_end INTEGER NOT NULL)");
    if (!storage.sql.exec<{ name: string }>("PRAGMA table_info(escrow_period)").toArray().some(({ name }) => name === "funder")) {
      storage.sql.exec("ALTER TABLE escrow_period ADD COLUMN funder TEXT");
    }
    if (!storage.sql.exec<{ name: string }>("PRAGMA table_info(escrow_period)").toArray().some(({ name }) => name === "account")) {
      storage.sql.exec("ALTER TABLE escrow_period ADD COLUMN account TEXT");
    }
    storage.sql.exec("CREATE TABLE IF NOT EXISTS escrow_calls (job INTEGER NOT NULL, step TEXT NOT NULL, signed TEXT NOT NULL, done INTEGER NOT NULL, settled_ms INTEGER, PRIMARY KEY (job, step))");
    if (!storage.sql.exec<{ name: string }>("PRAGMA table_info(escrow_calls)").toArray().some(({ name }) => name === "settled_ms")) {
      storage.sql.exec("ALTER TABLE escrow_calls ADD COLUMN settled_ms INTEGER");
    }
    storage.sql.exec("CREATE TABLE IF NOT EXISTS merges (job INTEGER PRIMARY KEY, evidence TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS budget_key (id INTEGER PRIMARY KEY CHECK (id = 0), key TEXT NOT NULL)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY CHECK (id = 0), slug TEXT NOT NULL, repository INTEGER NOT NULL, installation INTEGER NOT NULL, url TEXT, retry_ms INTEGER)");
    storage.sql.exec("CREATE TABLE IF NOT EXISTS board_cards (job INTEGER PRIMARY KEY, placed TEXT)");
  }

  /** The repository the budget is for, as first named to it, and its board: none until GitHub may be asked for it again. */
  place(): Place | undefined {
    const [row] = this.storage.sql
      .exec<{ slug: string; repository: number; installation: number; url: string | null; retry_ms: number | null }>("SELECT slug, repository, installation, url, retry_ms FROM board WHERE id = 0")
      .toArray();
    if (row === undefined) return undefined;
    const refused = row.retry_ms !== null && row.retry_ms > Date.now();
    return { slug: row.slug, repository: row.repository, installation: row.installation, board: row.url ?? (refused ? null : undefined), retryAt: refused ? (row.retry_ms ?? undefined) : undefined };
  }

  /** The budget is for `slug`, GitHub's repository `repository`, reached through the App's installation `installation`, the latest one GitHub named. */
  locate({ slug, id, installation }: Retained): void {
    this.storage.sql.exec(
      "INSERT INTO board (id, slug, repository, installation) VALUES (0, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET slug = excluded.slug, installation = excluded.installation",
      slug,
      id,
      installation,
    );
  }

  /** The link to the board, or null where there is none until `retryAt`. */
  boardMade(board: string | null, retryAt: number | undefined): void {
    this.storage.sql.exec("UPDATE board SET url = ?, retry_ms = ? WHERE id = 0", board, retryAt ?? null);
  }

  /** Each posted job's card. */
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

  /** When the client account's period for the budget ends, in seconds since the epoch, once it is funded. */
  accountPeriodEnd(): number | undefined {
    const [row] = this.storage.sql.exec<{ period_end: number }>("SELECT period_end FROM escrow_period WHERE id = 0").toArray();
    return row?.period_end;
  }

  /** The EVM address that funded the budget in the client account, which keys it there. */
  accountFunder(): string | undefined {
    const [row] = this.storage.sql.exec<{ funder: string | null }>("SELECT funder FROM escrow_period WHERE id = 0").toArray();
    return row?.funder ?? undefined;
  }

  /** The client account that holds the budget, by contract id, once known. */
  accountContract(): string | undefined {
    const [row] = this.storage.sql.exec<{ account: string | null }>("SELECT account FROM escrow_period WHERE id = 0").toArray();
    return row?.account ?? undefined;
  }

  /** Records which client account holds a budget funded before the account was kept. */
  heldBy(account: string): void {
    this.storage.sql.exec("UPDATE escrow_period SET account = ? WHERE id = 0 AND account IS NULL", account);
  }

  fundedUntil(periodEnd: number, funder: string, account: string): void {
    this.storage.sql.exec("INSERT INTO escrow_period (id, period_end, funder, account) VALUES (0, ?, ?, ?) ON CONFLICT DO NOTHING", periodEnd, funder, account);
  }

  /** The client account call `step` signed for a job, kept from before it was first sent until the network says it never ran, and what became of it. */
  accountCall(job: number, step: AccountStep): { readonly signed: SignedCall; readonly state: AccountCallState; readonly settled: number } | undefined {
    const [row] = this.storage.sql
      .exec<{ signed: string; done: number; settled_ms: number | null }>("SELECT signed, done, settled_ms FROM escrow_calls WHERE job = ? AND step = ?", job, step)
      .toArray();
    return row === undefined ? undefined : { signed: JSON.parse(row.signed) as SignedCall, state: ACCOUNT_CALL_STATES[row.done] ?? "sent", settled: row.settled_ms ?? 0 };
  }

  keepAccountCall(job: number, step: AccountStep, signed: SignedCall): void {
    this.storage.sql.exec("INSERT INTO escrow_calls (job, step, signed, done) VALUES (?, ?, ?, 0)", job, step, JSON.stringify(signed));
  }

  settleAccountCall(job: number, step: AccountStep, state: "done" | "reverted"): void {
    this.storage.sql.exec("UPDATE escrow_calls SET done = ?, settled_ms = ? WHERE job = ? AND step = ?", ACCOUNT_CALL_STATES.indexOf(state), Date.now(), job, step);
  }

  /** Whether the client account reverted a call of the budget that has not been tried anew since. */
  holdsReverted(): boolean {
    return this.storage.sql.exec("SELECT 1 FROM escrow_calls WHERE done = ? LIMIT 1", ACCOUNT_CALL_STATES.indexOf("reverted")).toArray().length > 0;
  }

  dropAccountCall(job: number, step: AccountStep): void {
    this.storage.sql.exec("DELETE FROM escrow_calls WHERE job = ? AND step = ? AND done <> 1", job, step);
  }

  /** The key the budget's records are published under, once it is fixed. */
  key(): string | undefined {
    const [row] = this.storage.sql.exec<{ key: string }>("SELECT key FROM budget_key WHERE id = 0").toArray();
    return row?.key;
  }

  /** Fixes the budget's key, unless it is fixed already, and answers the key it has. */
  fixKey(key: string): string {
    this.storage.sql.exec("INSERT INTO budget_key (id, key) VALUES (0, ?) ON CONFLICT (id) DO NOTHING", key);
    return this.key() ?? key;
  }

  /** Whether the budget published anything under the SHA-256 of its id before it had a key: an event on HCS, or a funding of the escrow. */
  publishedUnkeyed(): boolean {
    const any = (table: "hcs_written" | "escrow_period" | "fundings") => this.storage.sql.exec(`SELECT 1 FROM ${table} LIMIT 1`).toArray().length > 0;
    return any("hcs_written") || any("escrow_period") || any("fundings");
  }

  /** The evidence that a job merged, as first recorded. */
  merge(job: number): MergeEvidence | undefined {
    const [row] = this.storage.sql.exec<{ evidence: string }>("SELECT evidence FROM merges WHERE job = ?", job).toArray();
    return row === undefined ? undefined : (JSON.parse(row.evidence) as MergeEvidence);
  }

  /** The pull request whose merge counted for each job that merged. */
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

  /** The answer given when the transaction `transaction` funded the budget, or stopped it, if it did. */
  answered(kind: "fundings" | "stops", transaction: string): Answer | undefined {
    const [row] = this.storage.sql.exec<{ answer: string }>(`SELECT answer FROM ${kind} WHERE transaction_id = ?`, transaction).toArray();
    return row === undefined ? undefined : (JSON.parse(row.answer) as Answer);
  }

  answer(kind: "fundings" | "stops", transaction: string, answer: Answer): Answer {
    this.storage.sql.exec(`INSERT INTO ${kind} (transaction_id, answer) VALUES (?, ?)`, transaction, JSON.stringify(answer));
    return answer;
  }

  /** Day 0 began at `origin`: the moment the budget's first event was accepted. */
  began(origin: number): void {
    this.storage.sql.exec("UPDATE budget_clock SET origin_ms = ? WHERE id = 0", origin);
  }

  /** The payout signed for a job, kept from before it was first sent until the network says it never ran. */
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
      .exec<{ seq: number; event: string; by_role: string }>(
        "SELECT seq, event, by_role FROM budget_events WHERE seq NOT IN (SELECT seq FROM hcs_written) ORDER BY seq ASC LIMIT ?",
        limit,
      )
      .toArray()
      .map((row) => ({ seq: row.seq, event: JSON.parse(row.event) as unknown, by: row.by_role }));
  }

  unwritten() {
    return Effect.sync(() => this.pending(-1));
  }

  hasUnwritten(): boolean {
    return this.pending(1).length > 0;
  }

  written(seq: number, transaction: string) {
    return Effect.sync(() => void this.storage.sql.exec("INSERT INTO hcs_written (seq, transaction_id) VALUES (?, ?)", seq, transaction));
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

  /** When day 0 began: at the budget's first event, or for a log kept before the clock, `now` whole days ago. */
  origin(now: number): number | undefined {
    const [stored] = this.storage.sql.exec<{ origin_ms: number }>("SELECT origin_ms FROM budget_clock WHERE id = 0").toArray();
    if (stored !== undefined) return stored.origin_ms;
    if (this.storage.sql.exec("SELECT 1 FROM budget_events LIMIT 1").toArray().length === 0) return undefined;
    const origin = Date.now() - now * this.dayMs;
    this.storage.sql.exec("INSERT INTO budget_clock (id, origin_ms) VALUES (0, ?)", origin);
    return origin;
  }

  payment({ transaction, fingerprint }: PaymentIdentity): { answer: string | null } | undefined {
    const [row] = this.storage.sql
      .exec<{ fingerprint: string; answer: string | null }>("SELECT fingerprint, answer FROM payments WHERE transaction_id = ?", transaction)
      .toArray();
    if (row === undefined) return undefined;
    if (row.fingerprint !== fingerprint) throw new Error(`payment ${transaction} is recorded with other signed bytes`);
    return { answer: row.answer };
  }

  hold({ transaction, fingerprint }: PaymentIdentity): void {
    this.storage.sql.exec("INSERT INTO payments (transaction_id, fingerprint, answer) VALUES (?, ?, NULL)", transaction, fingerprint);
  }

  release({ transaction }: PaymentIdentity): void {
    this.storage.sql.exec("DELETE FROM payments WHERE transaction_id = ? AND answer IS NULL", transaction);
  }

  settled({ transaction }: PaymentIdentity, answer: Answer): Answer {
    this.storage.sql.exec("UPDATE payments SET answer = ? WHERE transaction_id = ?", JSON.stringify(answer), transaction);
    return answer;
  }
}

/** The key the `Budgets` service knows a Durable Object's own budget by: its log is the only one it keeps. */
const OWN = "";

/** The client account calls of the budget as a whole, not of one job, are kept under job 0, which no job has. */
const REFUND = 0;

export class BudgetDO extends DurableObject<BudgetEnv> {
  private readonly dayMs: number;
  private readonly store: BudgetStore;
  private readonly budgets: ManagedRuntime.ManagedRuntime<Budgets, never>;
  private readonly topic: Topic | undefined;
  private readonly payer: Payer | undefined;
  private readonly writer: AccountWriter | undefined;
  private readonly reader: ClientAccounts | undefined;
  private readonly operator: string | undefined;
  private scheduled = false;
  private writing: Promise<void> | undefined;
  private paying: Promise<void> | undefined;
  private arranging: Promise<void> | undefined;
  private readonly writes = new Backoff();
  private readonly payouts = new Backoff();
  private readonly troubled = new Set<Watched>();
  private readonly worked = new Set<Watched>();
  private readonly boards = new Backoff();

  constructor(ctx: DurableObjectState, env: BudgetEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    this.store = new BudgetStore(ctx.storage, this.dayMs);
    this.budgets = ManagedRuntime.make(Layer.effect(Budgets, budgetsIn(this.store)));
    const operator = hederaOperator(env);
    this.topic = hederaTopic(env.HCS_TOPIC, operator);
    this.payer = hederaPayer(env, operator);
    this.writer = hederaAccountWriter(env, operator);
    this.reader = hederaClientAccounts(env);
    this.operator = operator?.account;
  }

  private run<A, E>(effect: Effect.Effect<A, E, Budgets>): Promise<A> {
    return this.budgets.runPromise(effect);
  }

  private current(): Promise<Budget> {
    return this.run(Budgets.use((budgets) => budgets.get(OWN)));
  }

  /** Runs `work` with no other request or alarm of the budget in between, then pays what it owes, writes what it accepted and arranges its board, without waiting for any. */
  private gated<A>(work: () => Promise<A>): Promise<A> {
    return this.ctx.blockConcurrencyWhile(work).finally(() => this.ctx.waitUntil(this.afterwards()));
  }

  /** Pays each fee owed, then writes what the budget accepted, its releases included, to the topic, then puts each card in its job's column. */
  private afterwards(): Promise<void> {
    return this.pay()
      .then(() => this.write())
      .then(() => this.arrange());
  }

  private name(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("a budget's Durable Object is reached by its budget's id");
    return name;
  }

  /** Pays the fees owed, one run at a time. */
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
      for (const job of this.toCommit(budget)) {
        if ((await this.commitInAccount(writer, budget, job)) === false) unpaid += 1;
      }
      for (const job of this.toRelease(budget, operator)) {
        if ((await this.releaseFromAccount(writer, operator, job)) === false) unpaid += 1;
      }
      for (const job of this.toSettle(budget)) {
        if ((await this.settleInAccount(writer, job)) === false) unpaid += 1;
      }
      if (this.toRefund(budget) && (await this.refundInAccount(writer)) === false) unpaid += 1;
    }
    if (unpaid === 0) this.payouts.succeeded();
    else this.payouts.failed();
    await this.ctx.blockConcurrencyWhile(async () => this.schedule(await this.settle()));
    await this.report("payout");
    await this.report("account");
  }

  /** Logs a failure of what the Worker retries for the budget, which counts toward telling MultiAgency it keeps failing. */
  private trouble(watched: Watched, ...logged: unknown[]): void {
    console.error(watched, ...logged);
    this.troubled.add(watched);
  }

  // spec/index.md, "A payout, client account call, HCS write or check read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  /** Tells the alerts what became of `watched` since the last report: a failure, or a success with none. */
  private async report(watched: Watched): Promise<void> {
    const failed = this.troubled.delete(watched);
    const worked = this.worked.delete(watched);
    if (!failed && !worked) return;
    const alert = WATCHED[watched](await this.key());
    const alerts = this.env.ALERTS.getByName("alerts");
    await (failed ? alerts.failed(alert, false) : alerts.cleared(alert.title)).catch((error: unknown) => console.error("alert", alert.title, error));
  }

  /** Tells the alerts at once that the client account refused the call `step` for a job, kept as reverted. */
  private async refused(job: number, step: AccountStep): Promise<void> {
    const transaction = this.store.accountCall(job, step)?.signed.transaction ?? "";
    console.error("account", step, job, transaction, "the client account refused the call: it is tried anew tomorrow");
    const alert = revertAlert(await this.key(), job, step, transaction);
    await this.env.ALERTS.getByName("alerts")
      .failed(alert, true)
      .catch((error: unknown) => console.error("alert", alert.title, error));
  }

  /** Tells the alerts that the budget holds no reverted call any more, once a call reverted before ran. */
  private async unreverted(): Promise<void> {
    if (this.store.holdsReverted()) return;
    const title = revertTitle(await this.key());
    await this.env.ALERTS.getByName("alerts")
      .cleared(title)
      .catch((error: unknown) => console.error("alert", title, error));
  }

  /**
   * Pays one owed fee and releases it under the payment's transaction id; false while it is not known to be paid. A
   * payout is kept before it is first sent and only ever sent again, so a fee is never paid twice; it is signed anew
   * only once the network says it never ran. Nothing waits on the network while the budget is held.
   */
  private async payJob(payer: Payer, operator: string, job: number): Promise<boolean> {
    let signed = this.store.payout(job);
    if (signed === undefined) {
      const { kind, agent, fee } = jobAt(await this.current(), job);
      const exit = await Effect.runPromiseExit(payer.sign({ to: agent, cents: fee, memo: `Smart Contractor ${kind} job ${job}` }));
      if (Exit.isFailure(exit)) {
        const failure = Cause.squash(exit.cause);
        if (failure instanceof NotAssociated) console.error("payout", job, JSON.stringify(failure));
        else this.trouble("payout", job, JSON.stringify(failure));
        return false;
      }
      signed = exit.value;
      this.store.keepPayout(job, signed);
    }
    const sent = await Effect.runPromiseExit(payer.send(signed));
    if (Exit.isFailure(sent)) {
      this.trouble("payout", job, signed.transaction, JSON.stringify(Cause.squash(sent.cause)));
      return false;
    }
    if (sent.value === "failed") {
      this.store.dropPayout(job);
      this.trouble("payout", job, signed.transaction, "the transfer ran and failed: a new one is signed");
    }
    if (sent.value !== "paid") return false;
    this.worked.add("payout");
    return this.released(job, signed.transaction, operator);
  }

  /** Records the release of a job's fee, paid under the transaction `tx`; false if the budget refused it. */
  private released(job: number, tx: string, operator: string): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(async () => {
      await this.settle();
      return this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "release", job, tx, who: operator }, paymaster(operator)))).then(
        () => true,
        (error: unknown) => {
          this.trouble("payout", "paid but not released", job, tx, error);
          return false;
        },
      );
    });
  }

  /** Whether the client account call `step` for a job is due to be sent: it has not run, or it reverted before today, in UTC. */
  private accountDue(job: number, step: AccountStep): boolean {
    const kept = this.store.accountCall(job, step);
    if (kept?.state === "reverted") return Math.floor(Date.now() / DAY_MS) > Math.floor(kept.settled / DAY_MS);
    return kept?.state !== "done";
  }

  /** Whether a hired build job has an client account call the contract refused today, which waits for the next UTC day. */
  private parked(budget: Budget): boolean {
    return budget.hired.some((job) => jobAt(budget, job).kind === "Build" && ACCOUNT_STEPS.some((step) => this.store.accountCall(job, step)?.state === "reverted" && !this.accountDue(job, step)));
  }

  /** The build jobs whose fee is next committed in the client account: none while the budget has no client account period recorded, as one funded before it was kept. */
  private toCommit(budget: Budget): number[] {
    if (this.store.accountPeriodEnd() === undefined) return [];
    return buildJobs(budget).filter((job) => this.accountDue(job, "commit"));
  }

  /** The owed build jobs whose fee is next released from the client account: committed there, with their merge's evidence recorded. */
  private toRelease(budget: Budget, operator: string): number[] {
    return owedBuild(budget, operator).filter(
      (job) => this.store.accountCall(job, "commit")?.state === "done" && this.store.merge(job) !== undefined && (this.accountDue(job, "release") || this.store.accountCall(job, "release")?.state === "done"),
    );
  }

  /** When a build job's ERC-8183 job is due, in seconds since the epoch: the end of its deadline's day, within the client account's period; undefined while either is unknown. */
  private accountDeadline(budget: Budget, job: number): number | undefined {
    const origin = this.store.origin(budget.now);
    const periodEnd = this.store.accountPeriodEnd();
    if (origin === undefined || periodEnd === undefined) return undefined;
    return Math.min(periodEnd, Math.floor((origin + (jobAt(budget, job).deadline + 1) * this.dayMs) / 1000));
  }

  /** The build jobs committed in the client account and not released through it, whose books it has yet to settle. */
  private unsettled(budget: Budget): number[] {
    return budget.hired.filter(
      (job) => jobAt(budget, job).kind === "Build" && this.store.accountCall(job, "commit")?.state === "done" && this.store.accountCall(job, "release")?.state !== "done" && this.accountDue(job, "settle"),
    );
  }

  /** When a build job's ERC-8183 job expires, in milliseconds: three days after its deadline. */
  private accountExpiry(budget: Budget, job: number): number | undefined {
    const deadline = this.accountDeadline(budget, job);
    return deadline === undefined ? undefined : deadline * 1000 + GRACE_MS;
  }

  /** When the client account can settle a committed build job not released: once its ERC-8183 job has surely expired, so its fee returns to the customer. */
  private settleAt(budget: Budget, job: number): number | undefined {
    const expiry = this.accountExpiry(budget, job);
    return expiry === undefined ? undefined : expiry + EXPIRY_MARGIN_MS;
  }

  // spec/index.md, "Story: Get back what is not spent"
  /** The committed build jobs the client account can settle now. */
  private toSettle(budget: Budget): number[] {
    return this.unsettled(budget).filter((job) => (this.settleAt(budget, job) ?? Infinity) <= Date.now());
  }

  /** When the next committed build job's ERC-8183 job can be settled after it expires, while one has yet to. */
  private nextExpiry(budget: Budget): number | undefined {
    const ahead = this.unsettled(budget)
      .map((job) => this.settleAt(budget, job))
      .filter((at): at is number => at !== undefined && at > Date.now());
    return ahead.length === 0 ? undefined : Math.min(...ahead);
  }

  // spec/index.md, "Nobody has to ask for what is not spent"
  /** Whether the client account is next asked to refund what no job holds: the budget's period ended on its books, after the client account's period, and the client account has not yet. */
  private toRefund(budget: Budget): boolean {
    const periodEnd = this.store.accountPeriodEnd();
    return budget.status === "Ended" && this.store.accountFunder() !== undefined && periodEnd !== undefined && Date.now() > periodEnd * 1000 && this.accountDue(REFUND, "refund");
  }

  /**
   * Which client account holds this budget: the one it was funded in, or, for a budget funded before that was kept, the
   * known account that holds it, found once and then kept. `at` is undefined where no configured account holds it, as
   * one funded in an account no longer listed; the answer is undefined while it cannot be read.
   */
  private async holder(): Promise<{ readonly at?: AccountAt } | undefined> {
    const customer = this.store.accountFunder();
    if (customer === undefined || this.reader === undefined) return undefined;
    const kept = this.store.accountContract();
    if (kept !== undefined) {
      const at = this.reader.known.find(({ contract }) => contract === kept);
      if (at === undefined) this.trouble("account", `the budget's client account ${kept} is not configured, current or retired`);
      return at === undefined ? {} : { at };
    }
    const found = await Effect.runPromiseExit(this.reader.holding(customer, await this.key()));
    if (Exit.isFailure(found)) {
      this.trouble("account", "holding", JSON.stringify(Cause.squash(found.cause)));
      return undefined;
    }
    if (found.value === undefined) return {};
    this.store.heldBy(found.value.contract);
    return { at: found.value };
  }

  /** The client account that holds this budget; undefined while it cannot be read, or where no configured account holds it. */
  private async account(): Promise<AccountAt | undefined> {
    return (await this.holder())?.at;
  }

  /**
   * Whether the client account that holds this budget holds it active no longer, as once its customer stopped it there:
   * nothing is hired then, as the client account would refuse to commit it. False while that cannot be read. A stop that
   * lands after this read leaves the hire booked; its commit is refused, and the job expires, so the books return its fee too.
   */
  private async inactiveInAccount(): Promise<boolean> {
    const customer = this.store.accountFunder();
    const at = await this.account();
    if (customer === undefined || at === undefined || this.reader === undefined) return false;
    const held = await Effect.runPromiseExit(this.reader.budget(at, customer, await this.key()));
    if (Exit.isFailure(held)) {
      console.error("account", "budget", JSON.stringify(Cause.squash(held.cause)));
      return false;
    }
    return held.value.status !== ACCOUNT_ACTIVE;
  }

  private async notHiring(id: string): Promise<Answer> {
    return this.gated(async () => {
      await this.settle();
      return { status: 409, body: { ok: false, error: `budget ${id} is stopped, closed or ended in the client account, so it hires nobody`, ...(await this.snapshot(id)) }, headers: {} };
    });
  }

  /** Refunds what no job holds of the budget in the client account; true once the client account holds the budget active no longer, whoever ended it there. */
  private async refundInAccount(writer: AccountWriter): Promise<boolean | "parked"> {
    const customer = this.store.accountFunder();
    const at = await this.account();
    if (customer === undefined || at === undefined || this.reader === undefined) return false;
    const budgetKey = await this.key();
    const refunded = await this.callAccount(writer, REFUND, "refund", async () => ({ label: "Smart Contractor refund uncommitted", contract: at.contract, data: refundUncommittedData(customer, budgetKey), gas: REFUND_GAS }));
    if (refunded !== "parked") return refunded !== undefined;
    const held = await Effect.runPromiseExit(this.reader.budget(at, customer, budgetKey));
    if (Exit.isFailure(held)) {
      this.trouble("account", "budget", JSON.stringify(Cause.squash(held.cause)));
      return refunded;
    }
    if (held.value.status === ACCOUNT_ACTIVE) {
      await this.refused(REFUND, "refund");
      return refunded;
    }
    this.store.settleAccountCall(REFUND, "refund", "done");
    return true;
  }

  /**
   * Runs one client account call for a job, as `payJob` sends a payout: kept before it is first sent, only ever sent again, and
   * signed anew only once the mirror node says it never ran. The call's transaction once it ran, `parked` once the
   * client account refused it, and undefined while it is not known to have run.
   */
  private async callAccount(writer: AccountWriter, job: number, step: AccountStep, make: () => Promise<AccountCall | undefined>): Promise<SignedCall | "parked" | undefined> {
    const kept = this.store.accountCall(job, step);
    const retried = kept?.state === "reverted";
    if (kept?.state === "done") return kept.signed;
    if (kept?.state === "reverted") this.store.dropAccountCall(job, step);
    let signed = kept?.state === "sent" ? kept.signed : undefined;
    if (signed === undefined) {
      const call = await make();
      if (call === undefined) return undefined;
      const exit = await Effect.runPromiseExit(writer.sign(call));
      if (Exit.isFailure(exit)) {
        this.trouble("account", step, job, JSON.stringify(Cause.squash(exit.cause)));
        return undefined;
      }
      signed = exit.value;
      this.store.keepAccountCall(job, step, signed);
    }
    const sent = await Effect.runPromiseExit(writer.send(signed));
    if (Exit.isFailure(sent)) {
      this.trouble("account", step, job, signed.transaction, JSON.stringify(Cause.squash(sent.cause)));
      return undefined;
    }
    if (sent.value === "failed") {
      this.store.dropAccountCall(job, step);
      this.trouble("account", step, job, signed.transaction, "the call failed: a new one is signed");
    }
    if (sent.value === "done" || sent.value === "reverted") this.store.settleAccountCall(job, step, sent.value);
    if (sent.value === "done") this.worked.add("account");
    if (sent.value === "done" && retried) await this.unreverted();
    return sent.value === "done" ? signed : sent.value === "reverted" ? "parked" : undefined;
  }

  /** Commits a hired build job's fee in the client account, to its agent, by the end of its deadline's day; false until it is committed, `parked` once the client account refused it. */
  private async commitInAccount(writer: AccountWriter, budget: Budget, job: number): Promise<boolean | "parked"> {
    const committed = await this.callAccount(writer, job, "commit", async () => {
      const { agent, fee } = jobAt(budget, job);
      const until = this.accountDeadline(budget, job);
      const customer = this.store.accountFunder();
      const at = await this.account();
      const to = await this.agentAddress(agent);
      if (until === undefined || customer === undefined || at === undefined || to === undefined) {
        this.trouble("account", "commit", job, `no commit for agent ${agent}, deadline ${until}, funder ${customer}, account ${at?.contract}`);
        return undefined;
      }
      const budgetKey = await this.key();
      const data = commitData(customer, budgetKey, job, to, BigInt(fee) * UNITS_PER_CENT, until, `Smart Contractor budget ${budgetKey} job ${job}`);
      return { label: `Smart Contractor commit job ${job}`, contract: at.contract, data, gas: COMMIT_GAS };
    });
    if (committed === "parked") await this.refused(job, "commit");
    return committed === "parked" ? committed : committed !== undefined;
  }

  /**
   * Releases an owed build job's fee through the client account, its ERC-8183 job's evaluator, once its commit ran, its
   * merge's evidence is recorded and its agent submitted it: the kernel pays the agent and the account books the fee
   * released in the same call. Then records the release under the call's transaction id; false while it is not known
   * to be released.
   */
  private async releaseFromAccount(writer: AccountWriter, operator: string, job: number): Promise<boolean | "parked"> {
    const released = await this.callAccount(writer, job, "release", async () => {
      const merge = this.store.merge(job);
      const customer = this.store.accountFunder();
      const at = await this.account();
      const jobId = await this.accountJob(job);
      if (merge === undefined || customer === undefined || at === undefined || jobId === undefined) return undefined;
      const expiry = this.accountExpiry(await this.current(), job);
      if (expiry === undefined || !completable(Date.now(), expiry)) {
        this.trouble("account", "release", job, `too close to the ERC-8183 job's expiry at ${expiry} to complete it`);
        return undefined;
      }
      const kernel = await Effect.runPromiseExit(this.reader!.kernelJob(at, jobId));
      if (Exit.isFailure(kernel)) {
        this.trouble("account", "status", job, JSON.stringify(Cause.squash(kernel.cause)));
        return undefined;
      }
      if (kernel.value.status !== KERNEL.submitted) return undefined;
      return { label: `Smart Contractor release job ${job}`, contract: at.contract, data: completeData(customer, await this.key(), job, await evidenceOf(merge)), gas: COMPLETE_GAS };
    });
    if (released === "parked") {
      await this.refused(job, "release");
      return released;
    }
    return released !== undefined && this.released(job, released.transaction, operator);
  }

  /**
   * Settles a committed build job in the client account, booking its released fee or returning its expired fee to the customer;
   * false until it is settled, `parked` once the client account refused it before it was due. Anyone may settle a job, so a
   * refusal because someone already did counts as settled.
   */
  private async settleInAccount(writer: AccountWriter, job: number): Promise<boolean | "parked"> {
    const customer = this.store.accountFunder();
    const at = await this.account();
    if (customer === undefined || at === undefined || this.reader === undefined) return false;
    const budgetKey = await this.key();
    const settled = await this.callAccount(writer, job, "settle", async () => ({ label: `Smart Contractor settle job ${job}`, contract: at.contract, data: settleData(customer, budgetKey, job), gas: SETTLE_GAS }));
    if (settled !== "parked") return settled !== undefined;
    const elsewhere = await Effect.runPromiseExit(this.reader.settled(at, customer, budgetKey, job));
    if (Exit.isFailure(elsewhere)) {
      this.trouble("account", "settled", job, JSON.stringify(Cause.squash(elsewhere.cause)));
      return settled;
    }
    if (!elsewhere.value) {
      await this.refused(job, "settle");
      return settled;
    }
    this.store.settleAccountCall(job, "settle", "done");
    return true;
  }

  /** The address the agent's account calls contracts from, so the ERC-8183 job names the provider that can submit it; undefined while it cannot be read. */
  private async agentAddress(agent: string): Promise<string | undefined> {
    if (this.reader === undefined) return undefined;
    const found = await Effect.runPromiseExit(this.reader.addressOf(agent));
    if (Exit.isFailure(found)) {
      this.trouble("account", "agent", agent, JSON.stringify(Cause.squash(found.cause)));
      return undefined;
    }
    return found.value;
  }

  /** The ERC-8183 job the client account opened for a job of this budget, or undefined while none is known. */
  private async accountJob(job: number): Promise<bigint | undefined> {
    const customer = this.store.accountFunder();
    const at = await this.account();
    if (this.reader === undefined || customer === undefined || at === undefined) return undefined;
    const found = await Effect.runPromiseExit(this.reader.jobId(at, customer, await this.key(), job));
    if (Exit.isFailure(found)) {
      this.trouble("account", "job", job, JSON.stringify(Cause.squash(found.cause)));
      return undefined;
    }
    return found.value === 0n ? undefined : found.value;
  }

  // spec/index.md, "Story: Pay what is owed"
  /** The call an agent signs to submit a job's pull request to its ERC-8183 job, which must come before its fee is paid. */
  async submission(job: number, pullRequest: string): Promise<{ readonly jobId: string; readonly call: AccountCall & { readonly contractId: string } } | { readonly error: string }> {
    const jobId = await this.accountJob(job);
    const at = await this.account();
    if (jobId === undefined || at === undefined) return { error: `job ${job} has no ERC-8183 job in the client account yet` };
    const deliverable = await keyedHash(await this.key(), pullRequest);
    return { jobId: String(jobId), call: { label: `Submit job ${job}`, contract: at.commerce, contractId: at.commerce, data: submitData(jobId, deliverable), gas: SUBMIT_GAS } };
  }

  /** Writes the outbox to the topic, one write at a time. */
  private write(): Promise<void> {
    this.writing ??= this.drain().finally(() => {
      this.writing = undefined;
    });
    return this.writing;
  }

  /** Arranges the board, one run at a time. */
  private arrange(): Promise<void> {
    this.arranging ??= this.arrangeBoard().finally(() => {
      this.arranging = undefined;
    });
    return this.arranging;
  }

  // spec/index.md, "A budget has a board only once its retainer is paid"; spec/index.md, "A job's card is in one column by the job's status: proposed until hired, hired until merged, merged until paid, then paid or expired"
  /** What the board is owed while the budget is retained: made, if it is not yet, and each card placed or moved to its job's column; undefined when nothing is. */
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
  /** Asks the repository's board keeper for the board where it is owed, and for each card in its job's column; what failed is tried again. */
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
      console.error("boards", String(error));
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
    if (this.topic === undefined || !this.store.hasUnwritten() || this.writes.waiting()) return;
    const exit = await Effect.runPromiseExit(publish(await this.key(), this.store, this.topic));
    if (Exit.isSuccess(exit)) {
      this.writes.succeeded();
      this.worked.add("hcs");
    } else {
      this.trouble("hcs", JSON.stringify(Cause.squash(exit.cause)));
      this.writes.failed();
    }
    await this.schedule(await this.current());
    await this.report("hcs");
  }

  /** When the budget's next due day begins, if one is ahead. */
  private clockAt(budget: Budget): number | undefined {
    const origin = this.store.origin(budget.now);
    const day = nextDueDay(budget);
    return origin === undefined || day === undefined ? undefined : origin + day * this.dayMs;
  }

  /** When the outbox is next written, while it holds an event. */
  private writeAt(): number | undefined {
    return this.topic === undefined || !this.store.hasUnwritten() ? undefined : this.writes.next();
  }

  /** When the board is next arranged: while it is owed anything, or once a board GitHub refused is asked for again. */
  private boardAt(budget: Budget): number | undefined {
    if (this.boardOwed(budget) !== undefined) return this.boards.next();
    return boarded(budget) ? this.store.place()?.retryAt : undefined;
  }

  /** When the fees owed are next paid, while any is. */
  private payAt(budget: Budget): number | undefined {
    if (this.operator === undefined) return undefined;
    const own = this.payer !== undefined && owed(budget, this.operator).length > 0;
    const build = this.writer !== undefined && (this.toCommit(budget).length > 0 || this.toRelease(budget, this.operator).length > 0 || this.toSettle(budget).length > 0 || this.toRefund(budget));
    const tomorrow = this.writer !== undefined && this.parked(budget) ? (Math.floor(Date.now() / DAY_MS) + 1) * DAY_MS : undefined;
    const expiry = this.writer === undefined ? undefined : this.nextExpiry(budget);
    const retry = own || build ? this.payouts.next() : undefined;
    const at = Math.min(retry ?? Infinity, tomorrow ?? Infinity, expiry ?? Infinity);
    return at === Infinity ? undefined : at;
  }

  // spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
  /**
   * The key the budget's records are published under: fixed the first time it is used, at the latest as its retainer
   * is paid, as the HMAC of its id under the Contractor's secret; or as the SHA-256 of its id for a budget retained, or
   * that published under that, before it had a key, whose funding calls may have been signed under that.
   */
  async key(): Promise<string> {
    const fixed = this.store.key();
    if (fixed !== undefined) return fixed;
    const id = this.name();
    const unkeyed = this.store.publishedUnkeyed() || (await this.current()).retainer > 0;
    return this.store.fixKey(unkeyed ? await sha256(id) : await keyedHash(this.env.BUDGET_KEY_SECRET, id));
  }

  // spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
  /** The budget as an answer to a step echoes it: to its customer or the Contractor, and to nobody else, who reads it by `GET` where they may. */
  private async shownTo(caller: Caller, id: string): Promise<BudgetSnapshot | Record<string, never>> {
    const snapshot = await this.snapshot(id);
    return budgetShown(false, caller.by === "Contractor", snapshot.budget.customer !== "" && caller.who === snapshot.budget.customer) ? snapshot : {};
  }

  private async snapshot(id: string): Promise<BudgetSnapshot> {
    const { budget, log } = await this.run(Budgets.use((budgets) => Effect.all({ budget: budgets.get(OWN), log: budgets.log(OWN) })));
    const board = this.store.place()?.board ?? null;
    const answered: BudgetSnapshot = JSON.parse(JSON.stringify({ id, key: await this.key(), budget, log, board }));
    return answered;
  }

  /** The alarm, at the earliest of the next due day, the next payout, the next write to the topic and the next arranging of the board. */
  private async schedule(budget: Budget): Promise<void> {
    if (this.store.origin(budget.now) === undefined) return;
    const due = [this.clockAt(budget), this.payAt(budget), this.writeAt(), this.boardAt(budget)].filter((at) => at !== undefined);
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
  /** Expires each job past its deadline and grace that nothing is paying, then ends the period once it is over, as the clock. */
  private async sendDue(budget: Budget): Promise<Budget> {
    let now = budget;
    for (const job of now.hired) {
      if (enabled(now, { type: "expire", job }, "Contractor") && this.unpaying(job)) now = await this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "expire", job }, clock)));
    }
    if (enabled(now, { type: "endPeriod" }, "Contractor")) now = await this.run(Budgets.use((budgets) => budgets.send(OWN, { type: "endPeriod" }, clock)));
    return now;
  }

  /** Whether nothing is paying a job, so expiring it cannot undo a payment: no payout of it kept, no release from the client account sent, and no fee committed there unless settled back. */
  private unpaying(job: number): boolean {
    if (this.store.payout(job) !== undefined || this.store.accountCall(job, "release") !== undefined) return false;
    const commit = this.store.accountCall(job, "commit")?.state;
    return commit === undefined || commit === "reverted" || this.store.accountCall(job, "settle")?.state === "done";
  }

  /** The step at `pathname`, sent through the routes of the spec as `caller`, with what `body` carries. */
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
  /**
   * The client account holding this budget, whether it holds it active, so its customer may still stop it there, and the
   * calls anyone may make now for it to pay the customer back what it owes them; no calls where no configured client
   * account holds it, and undefined while it cannot be read.
   */
  async refunds(): Promise<{ readonly account?: string; readonly active?: boolean; readonly calls: readonly ContractCall[] } | undefined> {
    const customer = this.store.accountFunder();
    const { reader } = this;
    if (customer === undefined || reader === undefined) return { calls: [] };
    const holding = await this.holder();
    if (holding === undefined) return undefined;
    const { at } = holding;
    if (at === undefined) return { calls: [] };
    const key = await this.key();
    const budget = await this.current();
    const read = Effect.gen(function* () {
      const held = yield* reader.budget(at, customer, key);
      const jobs = yield* Effect.forEach(
        budget.hired.filter((job) => jobAt(budget, job).kind === "Build"),
        (job) =>
          Effect.gen(function* () {
            const jobId = yield* reader.jobId(at, customer, key, job);
            if (jobId === 0n || (yield* reader.settled(at, customer, key, job))) return [];
            return [{ job, ...(yield* reader.kernelJob(at, jobId)) }];
          }),
      );
      return { held, jobs: jobs.flat() };
    });
    const found = await Effect.runPromiseExit(read);
    if (Exit.isFailure(found)) {
      this.trouble("account", "refunds", JSON.stringify(Cause.squash(found.cause)));
      return undefined;
    }
    return { account: at.contract, active: found.value.held.status === ACCOUNT_ACTIVE, calls: dueRefunds(at.contract, customer, key, found.value.held, found.value.jobs, Math.floor(Date.now() / 1000)) };
  }

  async read(id: string): Promise<BudgetSnapshot> {
    return this.gated(async () => {
      await this.settle();
      return this.snapshot(id);
    });
  }

  // spec/index.md, "Story: See where each job stands"
  /** Where each of `jobs` stands: its column, status, fee and agent, the pull request whose merge counted for it, and the transaction that paid it. */
  /** Where each of `jobs` stands, and the budget's customer. */
  async stands(jobs: readonly number[]): Promise<{ readonly customer: string; readonly standings: Standing[] }> {
    return this.gated(async () => {
      const budget = await this.settle();
      const pulls = this.store.pulls();
      const standings = jobs.map((job) => {
        const at = jobAt(budget, job);
        return { job, column: columns[column(at)], status: at.status, fee: at.fee, agent: at.agent, pullRequest: pulls.get(job) ?? null, paid: at.status === "Paid" && at.tx !== "" ? at.tx : null };
      });
      return { customer: budget.customer, standings };
    });
  }

  async post(id: string, pathname: string, authorization: string | null, read: BodyRead): Promise<Answer> {
    const caller = await this.run(bearer(this.env.BEARER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    if (pathname === `/api/budgets/${id}/commit` && caller.by === "Contractor" && (await this.inactiveInAccount())) return this.notHiring(id);
    return this.gated(async () => {
      await this.settle();
      const outcome = await this.step(pathname, carried(read), caller);
      if (outcome.status === 404) return { status: 404, body: { error: outcome.error }, headers: {} };
      if (outcome.status === 200) return { status: 200, body: { ok: true, ...(await this.shownTo(caller, id)) }, headers: {} };
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.shownTo(caller, id)) }, headers: {} };
      return { status: outcome.status, body: { ok: false, error: outcome.error }, headers: {} };
    });
  }

  /** The alarm is the clock's when a due day has begun, and otherwise the payouts' and the outbox's: a retry never moves the clock. */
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
    const floor = Date.now() + REFUSAL_FLOOR_MS;
    const answer = await this.retaining(id, pathname, held, repository);
    if (answer === NOT_RETAINER) await notBefore(floor);
    return answer;
  }

  private retaining(id: string, pathname: string, held: Held, repository: Retained | undefined): Promise<Answer> {
    return this.gated(async () => {
      const seen = this.store.payment(held.identity);
      if (seen?.answer) return JSON.parse(seen.answer) as Answer;
      const refused = seen === undefined ? await notRetainer(this.env, repository, held.payer) : undefined;
      if (refused !== undefined) return refused;
      const budget = await this.settle();
      if (!enabled(budget, { type: "retain", amount: RETAINER_CENTS, who: held.payer }, "Customer")) {
        const error = `retain is not allowed for this ${budget.status} budget from ${held.payer}`;
        if (seen !== undefined) {
          const paid = await this.landed(held);
          if (paid === undefined) return UNCONFIRMED;
          if (paid) return this.paidButRefused(id, held, held.identity.transaction, error, {});
          this.store.release(held.identity);
        }
        return { status: 409, body: { ok: false, error, ...(await this.shownTo(payer(held.payer), id)) }, headers: {} };
      }
      if (seen === undefined) this.store.hold(held.identity);
      await this.key();
      const settlement = await collect(this.env, held).catch((error: unknown) => {
        console.error("settle", error);
        return undefined;
      });
      let transaction = settlement?.success ? settlement.transaction : undefined;
      if (transaction === undefined) {
        const paid = seen === undefined && refusedBeforeSubmitting(settlement) ? false : await this.landed(held);
        if (paid === undefined) return UNCONFIRMED;
        if (paid) transaction = held.identity.transaction;
      }
      if (transaction === undefined) {
        this.store.release(held.identity);
        if (settlement === undefined || settlement.success) return { status: 502, body: { error: "facilitator_unavailable" }, headers: {} };
        const error = { error: settlement.errorReason, message: settlement.errorMessage ?? "The payment could not be collected." };
        return { status: settlement.response.status, body: error, headers: settlement.headers };
      }
      const headers = settlement?.success ? settlement.headers : {};
      await this.settle();
      const outcome = await this.step(pathname, Effect.succeed({ amount: RETAINER_CENTS }), payer(held.payer));
      if (outcome.status === 200) {
        if (repository !== undefined) this.store.locate(repository);
        return this.store.settled(held.identity, { status: 200, body: { ok: true, transaction, ...(await this.snapshot(id)) }, headers });
      }
      if (outcome.status !== 409) throw new Error(`retain paid but answered ${outcome.status}: ${outcome.error}`);
      return this.paidButRefused(id, held, transaction, outcome.error, headers);
    });
  }

  /** Whether the budget took what `send` sends, as of today; a refusal by its rules is an answer, not a failure. */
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
  async merge(job: number, account: string): Promise<boolean> {
    return this.take(Budgets.use((budgets) => budgets.send(OWN, { type: "merge", job, who: account }, merger(account))));
  }

  /** When a hired job expires, in milliseconds since the epoch: the end of the last day of grace after its deadline; undefined while the budget has no clock or the job is not hired. */
  async expiresAt(job: number): Promise<number | undefined> {
    const budget = await this.current();
    const origin = this.store.origin(budget.now);
    return origin === undefined || !budget.hired.includes(job) ? undefined : origin + (jobAt(budget, job).deadline + grace + 1) * this.dayMs;
  }

  // spec/index.md, "Only the Contractor records that its check of a hired job's pull request passed"; spec/work/index.md, "A check passes only when every check run and status on the merged pull request's head commit completed and succeeded, at least one did, and every check its base branch requires is among them"
  /** Records that the check of a job's merged pull request passed, once the budget took its merge: unmerged until then, so a read whose merge never landed records nothing. */
  async passMergedCheck(job: number, app: string): Promise<PassOutcome> {
    return this.gated(async () => {
      await this.settle();
      if (!jobAt(await this.current(), job).merged) return "unmerged";
      return (await this.taking(Budgets.use((budgets) => budgets.send(OWN, { type: "passCheck", job, who: app }, checker(app))))) ? "passed" : "refused";
    });
  }

  // spec/index.md, "Story: See where each job stands"
  /** The Contractor posted the job `job`: it is a card on the board once the budget has one. */
  async posted(job: number): Promise<void> {
    await this.gated(async () => this.store.card(job));
  }

  // spec/index.md, "Story: Claim a job"
  /** Hires for a claim the Contractor relays, signed in by its bearer token. */
  async claim(id: string, authorization: string | null, hire: Hire): Promise<Answer> {
    const caller = await this.run(bearer(this.env.BEARER_TOKENS, authorization));
    if (caller === undefined) return { status: 401, body: { ok: false, error: "sign in: send Authorization: Bearer <token>" }, headers: {} };
    if (caller.by !== "Contractor") return { status: 403, body: { ok: false, error: "a claim is relayed as the Contractor" }, headers: {} };
    return this.hire(id, { ...caller, by: caller.by }, hire);
  }

  /** Hires for a claim the App relays from the comment GitHub delivered, in the App's name. */
  async claimCommented(id: string, app: string, hire: Hire): Promise<Answer> {
    return this.hire(id, relayer(app), hire);
  }

  /** Hires the account `agent` a claimant linked for the job it claimed, on the terms of its kind, if the budget can hire it, as the Contractor relaying the claim. */
  private async hire(id: string, caller: Caller<"Contractor">, { job, asked, agent }: Hire): Promise<Answer> {
    if (await this.inactiveInAccount()) return this.notHiring(id);
    return this.gated(async () => {
      const budget = await this.settle();
      const terms = claimed(budget, job, asked, agent, caller.who);
      if (terms.status !== "Committed") {
        const kind = claimedKind(budget, asked);
        const error = budget.hired.includes(job) ? `job ${job} is already claimed` : `this ${budget.status} budget cannot hire a ${kind} job ${job} at ${usdc(claimFee(kind))} USDC now`;
        return { status: 409, body: { ok: false, error, ...(await this.snapshot(id)) }, headers: {} };
      }
      const { kind, fee, deadline } = terms;
      const accountEnd = this.store.accountPeriodEnd();
      if (kind === "Build" && accountEnd !== undefined && Date.now() / 1000 >= accountEnd) {
        return { status: 409, body: { ok: false, error: `the client account's period for budget ${id} has ended, so it cannot hire a build job now`, ...(await this.snapshot(id)) }, headers: {} };
      }
      const outcome = await this.step(`/api/budgets/${id}/commit`, Effect.succeed({ job, kind, fee, agent, deadline }), caller);
      if (outcome.status !== 200) return { status: outcome.status, body: { ok: false, error: outcome.error, ...(await this.snapshot(id)) }, headers: {} };
      const due = new Date((this.store.origin(budget.now) ?? Date.now()) + (deadline + 1) * this.dayMs).toISOString();
      return { status: 200, body: { ok: true, hired: { job, kind, fee, deadline, due, agent }, ...(await this.snapshot(id)) }, headers: {} };
    });
  }

  private landed(held: Held): Promise<boolean | undefined> {
    return credited(this.env, held, 6).catch((error: unknown) => {
      console.error("mirror", error);
      return undefined;
    });
  }

  private async paidButRefused(id: string, held: Held, transaction: string, error: string, headers: Record<string, string>): Promise<Answer> {
    console.error("retain paid but refused", id, transaction);
    const snapshot = await this.shownTo(payer(held.payer), id);
    return this.store.settled(held.identity, { status: 409, body: { ok: false, error, snapshot, transaction }, headers });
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
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: tooLate(budget, funding.funder, funding.cents, funding.periodEnd, periodEnd) ?? outcome.error, ...(await this.shownTo(funder(funding.funder), id)) }, headers: {} };
      if (outcome.status !== 200) throw new Error(`fund answered ${outcome.status}: ${outcome.error}`);
      if (origin === undefined) this.store.began(accepted);
      this.store.fundedUntil(funding.periodEnd, funding.funderAddress, funding.account);
      const body = { ok: true, transaction: funding.transaction, ...(await this.shownTo(funder(funding.funder), id)) };
      return this.store.answer("fundings", funding.transaction, { status: 200, body, headers: {} });
    });
  }

  // spec/index.md, "Story: Get back what is not spent"
  /**
   * Records the stop of the budget that the transaction `stopping.transaction` made in the client account that holds it,
   * from the account that funded it there; the client account refunded what was uncommitted in the same transaction.
   * The same transaction answers the same again.
   */
  async stop(id: string, pathname: string, stopping: Stopping): Promise<Answer> {
    const at = await this.account();
    return this.gated(async () => {
      const seen = this.store.answered("stops", stopping.transaction);
      if (seen !== undefined) return seen;
      const funded = this.store.accountFunder();
      if (funded !== undefined && (at?.contract !== stopping.account || funded !== stopping.stopperAddress)) return { status: 400, body: { ok: false, error: NOT_ITS_STOP }, headers: {} };
      await this.settle();
      const outcome = await this.step(pathname, Effect.succeed({}), funder(stopping.stopper));
      if (outcome.status === 409) return { status: 409, body: { ok: false, error: outcome.error, ...(await this.shownTo(funder(stopping.stopper), id)) }, headers: {} };
      if (outcome.status !== 200) throw new Error(`stop answered ${outcome.status}: ${outcome.error}`);
      const body = { ok: true, transaction: stopping.transaction, ...(await this.shownTo(funder(stopping.stopper), id)) };
      return this.store.answer("stops", stopping.transaction, { status: 200, body, headers: {} });
    });
  }

  /**
   * The budget day the period ends on in its books, for a client account period ending `periodEnd` seconds since the epoch and
   * days counted from `origin`: the last whole day before the client account's end, so the books hire nobody once the client account
   * would refuse to commit the job, and end the period within a day after the client account's.
   */
  private periodEndDay(periodEnd: number, origin: number): number {
    return Math.floor((periodEnd * 1000 - origin) / this.dayMs);
  }

  // spec/index.md, "Story: Fund a budget"
  /** Why `account` may not fund the budget with `cents` until `periodEnd`, in seconds since the epoch, or undefined when it may. */
  async fundingRefused(account: string, cents: number, periodEnd: number): Promise<string | undefined> {
    return this.gated(async () => {
      const budget = await this.settle();
      const origin = this.store.origin(budget.now) ?? Date.now();
      const day = this.periodEndDay(periodEnd, origin);
      if (enabled(budget, { type: "fund", amount: cents, periodEnd: day, who: account }, "Customer")) return undefined;
      return tooLate(budget, account, cents, periodEnd, day) ?? `fund is not allowed for this ${budget.status} budget from ${account}`;
    });
  }

  // spec/index.md, "Story: Pay what is owed"
  /**
   * Records what proves a hired build job merged, replacing what was recorded until its release is signed, and
   * releases its fee if it is owed; the SHA-256 the release carries, or why nothing was recorded.
   */
  async mergedAs(job: number, evidence: MergeEvidence): Promise<{ readonly evidence: string } | { readonly error: string }> {
    return this.gated(async () => {
      const { kind, status } = jobAt(await this.settle(), job);
      if (kind !== "Build" || status !== "Committed") return { error: `job ${job} is not a hired build job awaiting its fee` };
      const release = this.store.accountCall(job, "release")?.state;
      if (release !== "sent" && release !== "done") {
        this.store.merged(job, evidence);
        this.payouts.succeeded();
      }
      return { evidence: await evidenceOf(this.store.merge(job)!) };
    });
  }
}

export class PaymentsDO extends DurableObject {
  async claim({ transaction, fingerprint }: PaymentIdentity, budget: string): Promise<string | undefined> {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS claims (transaction_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, budget TEXT NOT NULL)",
    );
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

/** What `read` reads of an installation's repositories, with a token for that installation. */
/** What recording a merged job's passing check came to: recorded, refused by the budget, or not merged yet. */
type PassOutcome = "passed" | "refused" | "unmerged";

/** What reading GitHub as an installation of the App needs of the Worker's env. */
type GitHubReader = Pick<GitHubEnv, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API">;

/** What reading a merge's check and recording its pass needs of the Worker's env. */
type MergesEnv = GitHubReader &
  Pick<GitHubEnv, "GITHUB_APP_SLUG"> &
  Alerting & {
    readonly DAY_LENGTH_MS: string;
    readonly BUDGETS: { getByName(name: string): { passMergedCheck(job: number, app: string): Promise<PassOutcome>; key(): Promise<string> } };
  };

const GITHUB_UNAVAILABLE: Handled = { status: 502, body: { error: "github_unavailable" } };

/** A token for `installation`, or how to answer when none is minted. */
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
  console.error("github", JSON.stringify(Cause.squash(exit.cause)));
  return { ok: false, answer: GITHUB_UNAVAILABLE };
};

/** The accounts whose text on an issue is the Contractor's: the App's own, and the account it posts with. */
const contractors = (env: SmartContractorEnv): string[] => [`${env.GITHUB_APP_SLUG}[bot]`, ...(env.CONTRACTOR_LOGIN ? [env.CONTRACTOR_LOGIN] : [])];

/** Reads the check of commit `sha` for the jobs whose merges wait on it, and records a pass for each such job once it passes and its budget took the merge; a job whose budget refuses the pass is settled and never read again, and one whose merge it has not taken is read again until it expires. */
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
      const outcome = await env.BUDGETS.getByName(budget).passMergedCheck(job, env.GITHUB_APP_SLUG);
      if (outcome === "passed") passed.push({ budget, job });
      if (outcome !== "unmerged") await settled(budget, job);
    }
  }
  return { ok: true, value: passed };
};

// spec/work/index.md, "Story: Report criteria on a pull request"; spec/work/index.md, "A criterion holds only when what it asks is seen at the pull request's head, and the report never changes what a job is paid"
/** How long a delivery that set out to write or edit a pull request's report holds it before another may: it failed, or never finished. */
const REPORT_CLAIM_MS = 120_000;

/** Writes or edits the report on pull request `number` into the comment `comment` it is in, none when 0: the comment it is in after, -1 once the customer deleted it. */
const writeReport = async (env: SmartContractorEnv, installation: number, repository: Repository, number: number, comment: number): Promise<number> => {
  const slug = repositorySlug(repository.fullName);
  const closing = await readGitHub(env, installation, Effect.flatMap(slug, (named) => readClosing(named, number)));
  if (!closing.ok) return comment;
  const issues: IssueCriteria[] = await env.POSTS.getByName("posts").criteriaOn(repository.id, closing.value.filter((closed) => closed.repository === repository.id).map((closed) => closed.number));
  if (issues.length === 0) return comment;
  const report = await readGitHub(env, installation, Effect.flatMap(slug, (named) => criteriaReport(named, number, issues)));
  if (!report.ok || report.value === undefined) return comment;
  const body = report.value;
  if (comment > 0) {
    const edited = await readGitHub(env, installation, Effect.flatMap(slug, (named) => editComment(named, comment, body)));
    return !edited.ok || edited.value ? comment : -1;
  }
  const written = await readGitHub(env, installation, Effect.flatMap(slug, (named) => commentFor(named, number, body)));
  return written.ok ? written.value : 0;
};

/**
 * Reports the criteria of the issues a pull request closes in its own repository, as the Contractor posted them, read at
 * its head: in the one comment it keeps on the pull request, written once and edited after, until it is deleted. One
 * delivery reports at a time; one that arrives meanwhile has it read again. Nothing a job is paid reads it.
 */
const reportPull = async (env: SmartContractorEnv, installation: number, repository: Repository, number: number): Promise<void> => {
  const posts = env.POSTS.getByName("posts");
  for (;;) {
    const at = await posts.reportClaim(repository.id, number, Date.now());
    if (at === "held" || at === "deleted") return;
    const comment = await writeReport(env, installation, repository, number, at.comment);
    if (!(await posts.reportDone(repository.id, number, comment))) return;
  }
};

/** Reports again on each open pull request whose head is a commit whose checks or statuses changed. */
const reportCommit = async (env: SmartContractorEnv, { installation, repository, sha }: Checked): Promise<void> => {
  const pulls = await readGitHub(env, installation, Effect.flatMap(repositorySlug(repository.fullName), (named) => pullsAt(named, sha)));
  if (pulls.ok) for (const number of pulls.value) await reportPull(env, installation, repository, number);
};

/** Reads the check of a commit whose merges budgets took, as a delivery about it arrives. */
const checkCommit = async (env: SmartContractorEnv, { installation, repository, sha }: Checked): Promise<Read<{ budget: string; job: number }[]>> => {
  const merges = env.MERGES.getByName("merges");
  return readPasses(env, { installation, slug: repository.fullName, sha }, await merges.awaiting(repository.id, sha), (budget, job) => merges.settled(budget, job));
};

// spec/index.md, "Story: Pay what is owed"
/**
 * A pull request closed: when it merged, each job the Contractor recorded posting on the issues it closes is merged in
 * the name of the account the user who merged linked, with what proves the merge for a build fee held in escrow, and its
 * check is read.
 * The job waits on its check before its budget takes the merge, so a merge taken is never left unread.
 */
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
    const waiting = await merges.merged(merge);
    if (!(await taken.merge(job, account))) {
      if (waiting) await merges.settled(budget, job);
      continue;
    }
    await merges.took(merge);
    await taken.mergedAs(job, pull.evidence);
    merged.push({ budget, job });
  }
  if (merged.length === 0) return { status: 200, body: { ok: true, merged, passed: [] } };
  const passed = await checkCommit(env, { installation: pull.installation, repository: pull.repository, sha: pull.head });
  return passed.ok ? { status: 200, body: { ok: true, merged, passed: passed.value } } : passed.answer;
};

/** A job whose merge its budget is taking or took, waiting for the check of the merged pull request's head commit to pass. */
export interface Awaiting {
  readonly budget: string;
  readonly job: number;
  readonly base: string;
}

/** Where a job's check is read: the installation that may read it, the repository by id and name, the merged pull request's head commit and base branch, and when the job expires. */
export interface Merge extends Awaiting {
  readonly installation: number;
  readonly repository: number;
  readonly slug: string;
  readonly sha: string;
  readonly expires: number;
}

const RETRY_COLUMNS = [
  ["installation", "INTEGER"],
  ["slug", "TEXT"],
  ["expires", "INTEGER"],
  ["tries", "INTEGER NOT NULL DEFAULT 0"],
  ["retry_at", "INTEGER"],
] as const;

/**
 * The merges budgets took from GitHub whose check has not passed yet, by the repository's id and the merged pull
 * request's head commit: the only commit a job's check is read on, so a later commit never rides on an earlier pass.
 * The alarm reads each such check again after a minute of the Worker's day, then twice as long each time up to an
 * hour of it, until it passes, the budget refuses the pass, or the job expires: a read that failed is never the last
 * one.
 */
export class MergesDO extends DurableObject<MergesEnv> {
  private readonly firstRetryMs: number;
  private readonly lastRetryMs: number;

  constructor(ctx: DurableObjectState, env: MergesEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.firstRetryMs = Math.ceil(Number(env.DAY_LENGTH_MS) / 1440);
    this.lastRetryMs = Math.ceil(Number(env.DAY_LENGTH_MS) / 24);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS awaiting (budget TEXT NOT NULL, job INTEGER NOT NULL, repository INTEGER NOT NULL, sha TEXT NOT NULL, base TEXT NOT NULL, PRIMARY KEY (budget, job))",
    );
    const columns = new Set(ctx.storage.sql.exec<{ name: string }>("PRAGMA table_info(awaiting)").toArray().map(({ name }) => name));
    for (const [column, type] of RETRY_COLUMNS) if (!columns.has(column)) ctx.storage.sql.exec(`ALTER TABLE awaiting ADD COLUMN ${column} ${type}`);
  }

  /** The job's check is read on `sha` from now on: the head commit of the pull request whose merge its budget is taking, which is never another; false when the job already waits. */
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

  /** The job's check is read on the head commit of the pull request whose merge its budget took, in place of any an earlier pull request left whose merge it never took. */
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

  /** The jobs whose check is read on commit `sha` of the repository. */
  async awaiting(repository: number, sha: string): Promise<Awaiting[]> {
    return this.ctx.storage.sql
      .exec<{ budget: string; job: number; base: string }>("SELECT budget, job, base FROM awaiting WHERE repository = ? AND sha = ? ORDER BY budget, job", repository, sha)
      .toArray()
      .map(({ budget, job, base }) => ({ budget, job, base }));
  }

  /** The job's check is no longer read: its budget took the pass, or will never take one. */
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

  // spec/index.md, "A payout, client account call, HCS write or check read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  /** Tells the alerts whether the check the budgets of `awaiting` wait on was read. */
  private async report(awaiting: readonly Awaiting[], read: boolean): Promise<void> {
    for (const budget of new Set(awaiting.map((waiting) => waiting.budget))) {
      const alert = WATCHED.check(await this.env.BUDGETS.getByName(budget).key());
      const alerts = this.env.ALERTS.getByName("alerts");
      await (read ? alerts.cleared(alert.title) : alerts.failed(alert, false)).catch((error: unknown) => console.error("alert", alert.title, error));
    }
  }

  /** The alarm, at the next retry of a check not yet settled, if any. */
  private async schedule(): Promise<void> {
    const [next] = this.ctx.storage.sql.exec<{ at: number | null }>("SELECT MIN(retry_at) AS at FROM awaiting").toArray();
    if (next?.at === null || next?.at === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next.at);
  }
}

/** What telling MultiAgency of a trouble needs of the Worker's env: the App, MultiAgency's own repository it opens issues on, and the accounts and the mirror node it watches. */
type AlertsEnv = GitHubReader &
  Pick<OperatorConfig, "NETWORK" | "OPERATOR_ACCOUNT"> & {
    readonly CONTRACTOR_ACCOUNT: string;
    readonly MIRROR_NODE?: string;
    readonly ALERT_REPOSITORY?: string;
    readonly DAY_LENGTH_MS: string;
    readonly INSTALLATIONS: { getByName(name: string): { installation(slug: string): Promise<{ readonly installation: number } | undefined> } };
  };

const ALERT_LABEL = { name: "alert", color: "d93f0b", description: "Trouble the Worker found with the operator, its allowance or payments" };

const issueFound = (found: { readonly open: boolean } | undefined): AlertIssue => (found === undefined ? "IssueNone" : found.open ? "IssueOpen" : "IssueClosed");

// spec/index.md, "Story: Be told before money stops moving"
/**
 * Each trouble MultiAgency is told of, by its issue's title: since when it has failed with no success, until when, and
 * whether a call reverted; and whether it was told. A trouble is told once, as an issue the App opens on MultiAgency's
 * own repository, and again only once it has cleared and comes back.
 */
export class AlertsDO extends DurableObject<AlertsEnv> {
  private readonly dayMs: number;

  constructor(ctx: DurableObjectState, env: AlertsEnv) {
    super(ctx, env);
    if (!DAY_LENGTH_MS.test(env.DAY_LENGTH_MS)) throw new Error(`DAY_LENGTH_MS is not a whole number of milliseconds: ${env.DAY_LENGTH_MS}`);
    this.dayMs = Number(env.DAY_LENGTH_MS);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS alerts (title TEXT PRIMARY KEY, first INTEGER NOT NULL, last INTEGER NOT NULL, reverted INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0)",
    );
  }

  // spec/index.md, "A payout, client account call, HCS write or check read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
  /** What the Worker retries failed again, or a call reverted: told once it keeps failing. */
  async failed(alert: Alert, reverted: boolean): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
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
    });
  }

  /** What the Worker retries succeeded, or what it watches is fine again: a trouble that comes back is told anew. */
  async cleared(title: string): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM alerts WHERE title = ?", title);
  }

  // spec/index.md, "The operator is low below 50 HBAR, and its allowance below a week's retainer"
  /** Reads the operator's HBAR and what is left of its allowance from the revenue account, as the Worker's clock does once a day, and tells of either that is low. */
  async watch(): Promise<void> {
    const operator = this.env.OPERATOR_ACCOUNT;
    if (operator === undefined) return;
    const revenue = this.env.CONTRACTOR_ACCOUNT;
    const mirror = mirrorOf(this.env);
    const token = this.env.NETWORK === "hedera:mainnet" ? HEDERA_MAINNET_USDC : HEDERA_TESTNET_USDC;
    const read = await Promise.all([mirror.tinybars(operator), mirror.allowance(revenue, operator, token)]).catch((error: unknown) => {
      console.error("alert", "mirror", error);
      return undefined;
    });
    if (read === undefined) return;
    const [tinybars, units] = read;
    const cents = Number(units / UNITS_PER_CENT);
    await this.ctx.blockConcurrencyWhile(async () => {
      for (const [alert, low] of [
        [operatorAlert(operator, tinybars ?? 0), operatorLow(tinybars ?? 0)],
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

  // spec/index.md, "A trouble is told once: an issue opened the first time, the closed one reopened or the open one commented on when it comes back, and nothing more until it has cleared"
  /** Tells of a trouble on MultiAgency's repository unless it was told since it last cleared: opens its issue, reopens it, or comments on it. */
  private async tell(alert: Alert): Promise<void> {
    const [row] = this.ctx.storage.sql.exec<{ told: number }>("SELECT told FROM alerts WHERE title = ?", alert.title).toArray();
    const told = row?.told === 1;
    if (told) return;
    const repository = this.env.ALERT_REPOSITORY;
    if (repository === undefined) {
      console.error("alert", "no repository to tell of it on", alert.title, alert.body);
      return;
    }
    const installed = await this.env.INSTALLATIONS.getByName("installations").installation(repository.toLowerCase());
    if (installed === undefined) {
      console.error("alert", `the App is not installed on ${repository}`, alert.title);
      return;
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
  }
}

/** A claim answered, and the reason it was given, for its issue: what a reply that could not be posted gives back. */
type Claimed = Handled & { readonly answered?: { readonly from: Claimant; readonly reason: string } };

/** The answer to a claim that hires nobody, as the reply for its issue the first time the claimant is given this reason there: a claimant retrying never floods the issue. */
const refused = async (env: SmartContractorEnv, from: Claimant, status: number, body: Record<string, unknown>, reason: string): Promise<Claimed> => {
  if (!(await env.POSTS.getByName("posts").answerOnce(from.repository, from.issue, from.user, reason))) return { status, body: { ...body, recorded: false } };
  return { status, body: { ...body, recorded: false, reply: `@${from.login}: ${reason}.` }, answered: { from, reason } };
};

/** What a hired agent does next, for the reply on the claimed issue: the pull request that closes it, and for a build job the submission its account signs. */
const hiredReply = (origin: string, claim: Claim, id: string, { job, kind, fee, due, agent }: { job: number; kind: JobKind; fee: number; due: string; agent: string }): string => {
  const submit = kind === "Build" ? ` Once it is open, POST ${origin}/api/budgets/${id}/submission with {"job": ${job}, "pullRequest": "<its link>"} for the call ${agent} signs to submit it to its ERC-8183 job in the client account.` : "";
  return `@${claim.login} is hired for ${kind.toLowerCase()} job ${job} of budget ${id}: ${usdc(fee)} USDC, merged by ${due}. Open a pull request whose description says "Closes #${claim.issue}"; the fee is paid to ${agent} once the customer merges it after a passing check.${submit}`;
};

/** What keeping a repository's board needs of the Worker's env. */
type BoardsEnv = GitHubReader & { readonly DAY_LENGTH_MS: string };

// spec/index.md, "Story: See where each job stands"
/**
 * One repository's board, kept for every budget of the repository: made once, through the App's installation on the
 * repository, with each budget's cards placed on it and moved, one budget's asking at a time. Where GitHub refuses the
 * installation or what it asks, as it would again, there is no board for a day.
 */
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

  /** The board as made and the installation it was made through, null where GitHub refused it until a day after, or undefined while it is to be made. */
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

  /** Forgets the board, which is read again the next time: a column or card GitHub no longer has is put back then. */
  private forget(): void {
    this.ctx.storage.sql.exec("DELETE FROM board WHERE id = 0");
  }

  /**
   * The board of `slug`, made through `installation` where it is not yet, with each card `wanted` placed or moved to
   * its column: a card the customer took off the board is put back, and one GitHub refuses is left off it.
   */
  arrange(slug: string, repository: number, installation: number, wanted: readonly Wanted[]): Promise<Arranged> {
    return this.inTurn(() => this.arrangeNow(slug, repository, installation, wanted));
  }

  // spec/index.md, "Story: See where each job stands"
  /** The repository was made private: so is its board, which GitHub is asked again for if it cannot be told now. */
  privatized(): Promise<void> {
    return this.inTurn(async () => {
      const { board, installation } = this.kept();
      if (board === null || board === undefined || installation === undefined) return;
      const read = await readGitHub(this.env, installation, makePrivate(board.id));
      if (!read.ok) this.forget();
    });
  }

  /** Runs `work` once every earlier call's work has ended, so one repository's board is read and changed by one call at a time. */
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
/**
 * Hires the Hedera account a claim's login linked by `claim` for the job the Contractor recorded posting on the claim's
 * issue, with the reply for its issue, which links to `origin`: every `/claim` a person comments is answered, and a
 * comment that claims nothing records nothing.
 */
const hireClaimant = async (
  env: SmartContractorEnv,
  origin: string,
  found: Claim | NotAClaim,
  claim: (budget: DurableObjectStub<BudgetDO>, id: string, hire: Hire) => Promise<Answer>,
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
  const agent = await env.LINKS.getByName("links").account(found.user);
  if (agent === undefined) return refused(env, found, 409, { ok: false, error: "the login is linked to no Hedera account" }, `no Hedera account is linked to your login: link one at ${origin}/link, then claim again`);
  const usdcToken = env.NETWORK === "hedera:mainnet" ? HEDERA_MAINNET_USDC : HEDERA_TESTNET_USDC;
  const holds = await mirrorOf(env).canHold(agent, usdcToken).catch(() => undefined);
  const { status, body } = await claim(env.BUDGETS.getByName(post.budget), post.budget, { job: post.job, asked: found.asked, agent });
  if (!isRecord(body)) return { status, body };
  if (status !== 200 || !isRecord(body.hired)) return typeof body.error === "string" ? refused(env, found, status, body, body.error) : { status, body };
  const reply = hiredReply(origin, found, post.budget, body.hired as { job: number; kind: JobKind; fee: number; due: string; agent: string });
  if (holds === true) return { status, body: { ...body, reply } };
  const warning = holds === false ? `${agent} cannot hold USDC yet` : `whether ${agent} can hold USDC could not be checked`;
  return { status, body: { ...body, associated: holds ?? null, reply: `${reply} ${warning}: associate it with ${usdcToken} before the merge, or nothing is sent.` } };
};

// spec/index.md, "Story: Claim a job"; spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
/** A new issue or comment: a job the Contractor posts in it is recorded; a claim it makes is hired on in the App's name, and the reply is commented on the issue. */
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

/**
 * A delivery from the App: refused unless GitHub signed exactly these bytes with the webhook secret. Installation and
 * repository events update which repositories the Contractor may work on; pull request, check suite and status events
 * record merges and passing checks; issue comments hire on claims; issues and comments the Contractor posts a job on
 * are the cards of a board.
 */
const webhook = async (request: Request, env: SmartContractorEnv, ctx: ExecutionContext): Promise<Handled> => {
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
  if (delivery.kind === "pulled") {
    const { installation, repository, number } = delivery.pull;
    if (!(await env.POSTS.getByName("posts").hasCriteria(repository.id))) return { status: 202, body: { ok: true, ignored: "no issue of the repository has criteria that are checks" } };
    ctx.waitUntil(reportPull(env, installation, repository, number));
    return { status: 202, body: { ok: true, reporting: number } };
  }
  if (delivery.kind === "checked") {
    const passed = await checkCommit(env, delivery.commit);
    if (await env.POSTS.getByName("posts").hasCriteria(delivery.commit.repository.id)) ctx.waitUntil(reportCommit(env, delivery.commit));
    return passed.ok ? { status: 200, body: { ok: true, passed: passed.value } } : passed.answer;
  }
  const applied = await env.INSTALLATIONS.getByName("installations").apply(read.bytes, delivery.change);
  if (delivery.change.kind === "moved" && delivery.change.repository.private) await env.BOARDS.getByName(String(delivery.change.repository.id)).privatized();
  return { status: 200, body: { ok: true, applied } };
};

const REPOSITORY_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)$/;
const JOBS_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)\/jobs$/;

/**
 * Whether the App is installed on a public repository, and where to install it. Anyone may ask, so a private
 * repository answers as one the App is not installed on: the route never confirms that a guessed private name exists.
 */
const installation = async (match: RegExpExecArray, env: SmartContractorEnv): Promise<Response> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return jsonResponse({ ok: false, error: "not a repository: /api/github/repos/<owner>/<name>" }, 400);
  const installed = (await env.INSTALLATIONS.getByName("installations").installation(slug))?.private === false;
  return jsonResponse({ repository: slug, installed, install: installUrl(env) });
};

// spec/index.md, "Story: See where each job stands"; spec/index.md, "A private repository's jobs are shown only to a signed-in GitHub login that can read the repository"
/**
 * Every job the Contractor posted on a repository the App is installed on, in any period, and where each stands: shown
 * to anyone for a public repository, and for a private one only to a signed-in login GitHub says can read it, with each
 * job's agent account and paying transaction only where its budget is shown too. Anyone else is answered as for a
 * repository the App is not installed on, asked to sign in until they have, so no guessed private name is confirmed.
 */
const repositoryJobs = async (match: RegExpExecArray, request: Request, env: SmartContractorEnv): Promise<Response> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return jsonResponse({ ok: false, error: "not a repository: /api/github/repos/<owner>/<name>/jobs" }, 400);
  const installed = await env.INSTALLATIONS.getByName("installations").installation(slug);
  const user = installed?.private === false ? undefined : await sessionUser(env, request);
  let readable = false;
  if (installed?.private === true && user !== undefined) {
    const minted = await installationToken(env, installed.installation);
    if (minted.kind !== "token") return jsonResponse({ ok: false, error: "github_unavailable" }, 502);
    const asked = await canRead(env, minted.token, slug, user.id).catch((error: unknown) => {
      console.error("github", error);
      return null;
    });
    if (asked === null) return jsonResponse({ ok: false, error: "github_unavailable" }, 502);
    readable = asked;
  }
  const hidden = { "cache-control": "private, no-store" };
  if (installed === undefined || !jobsShown(installed.private, user !== undefined, readable)) {
    return user === undefined
      ? jsonResponse({ ok: false, error: "sign in with GitHub to see a private repository's jobs", signIn: `/api/github/login?return=${encodeURIComponent(`/r/${slug}`)}` }, 401, hidden)
      : jsonResponse({ ok: false, error: "not found" }, 404, hidden);
  }
  const { contractor, speaksFor } = await callerOf(request, env, user);
  const posts = await env.POSTS.getByName("posts").ofRepository(installed.id);
  const budgets = [...new Set(posts.map(({ budget }) => budget))];
  const standings = new Map(
    await Promise.all(
      budgets.map(async (budget) => {
        const { customer, standings: stood } = await env.BUDGETS.getByName(budget).stands(posts.filter((post) => post.budget === budget).map(({ job }) => job));
        const linked = jobLinksShown(installed.private, contractor, speaksFor("Customer", customer));
        return [budget, new Map(stood.map((standing) => [standing.job, linked ? standing : { ...standing, agent: null, paid: null }]))] as const;
      }),
    ),
  );
  const jobs = posts.map(({ budget, job, issue, kind }) => ({ ...standings.get(budget)?.get(job), budget, job, kind, issue: `https://github.com/${slug}/issues/${issue}` }));
  return jsonResponse({ ok: true, repository: slug, private: installed.private, jobs }, 200, installed.private ? hidden : {});
};

// spec/index.md, "A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it"
/** Each job the Contractor posted, as it wrote it, by the repository's id and the issue it posted the job on: a job is recorded on the first issue it is posted on, and never changes. */
export class PostsDO extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS posts (budget TEXT NOT NULL, job INTEGER NOT NULL, repository INTEGER NOT NULL, issue INTEGER NOT NULL, content TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (budget, job))",
    );
    ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS posts_by_issue ON posts (repository, issue)");
    if (!ctx.storage.sql.exec<{ name: string }>("PRAGMA table_info(posts)").toArray().some(({ name }) => name === "checks")) {
      ctx.storage.sql.exec("ALTER TABLE posts ADD COLUMN checks TEXT NOT NULL DEFAULT '[]'");
    }
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS reports (repository INTEGER NOT NULL, pull INTEGER NOT NULL, comment INTEGER NOT NULL, claimed INTEGER NOT NULL, stale INTEGER NOT NULL, PRIMARY KEY (repository, pull))");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS answers (repository INTEGER NOT NULL, issue INTEGER NOT NULL, user_id TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (repository, issue, user_id, reason))");
  }

  /** Records `posting` on the repository `repository`, unless its job was posted before: whether it was recorded now. */
  record(repository: number, { budget, job, issue, content, kind, checks }: Posting): boolean {
    return this.ctx.storage.sql.exec("INSERT INTO posts (budget, job, repository, issue, content, kind, checks) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", budget, job, repository, issue, content, kind, checks).rowsWritten > 0;
  }

  // spec/work/index.md, "A criterion holds only when what it asks is seen at the pull request's head, and the report never changes what a job is paid"
  /** The criteria the Contractor posted as checks on each of the issues `issues` of the repository `repository`, as it first posted them; an issue with none is left out. */
  criteriaOn(repository: number, issues: readonly number[]): IssueCriteria[] {
    if (issues.length === 0) return [];
    const rows = this.ctx.storage.sql
      .exec<{ issue: number; checks: string }>(`SELECT issue, checks FROM posts WHERE repository = ? AND issue IN (${issues.map(() => "?").join(", ")}) ORDER BY rowid`, repository, ...issues)
      .toArray();
    return issues.flatMap((issue) => {
      const criteria = checksIn(rows.find((row) => row.issue === issue && checksIn(row.checks).length > 0)?.checks ?? "[]");
      return criteria.length > 0 ? [{ issue, criteria }] : [];
    });
  }

  /** Whether the Contractor posted criteria that are checks on any issue of the repository `repository`. */
  hasCriteria(repository: number): boolean {
    return this.ctx.storage.sql.exec("SELECT 1 FROM posts WHERE repository = ? AND checks != '[]' LIMIT 1", repository).toArray().length > 0;
  }

  /**
   * Claims the report on pull request `pull` of the repository `repository` for this caller: the comment it is in, 0 for
   * none yet; nothing once the customer deleted it, or while another caller holds it, which then reports again after.
   */
  reportClaim(repository: number, pull: number, now: number): { readonly comment: number } | "deleted" | "held" {
    const row = this.ctx.storage.sql.exec<{ comment: number; claimed: number }>("SELECT comment, claimed FROM reports WHERE repository = ? AND pull = ?", repository, pull).toArray()[0];
    if (row !== undefined && row.comment < 0) return "deleted";
    if (row !== undefined && now - row.claimed < REPORT_CLAIM_MS) {
      this.ctx.storage.sql.exec("UPDATE reports SET stale = 1 WHERE repository = ? AND pull = ?", repository, pull);
      return "held";
    }
    this.ctx.storage.sql.exec(
      "INSERT INTO reports (repository, pull, comment, claimed, stale) VALUES (?, ?, 0, ?, 0) ON CONFLICT (repository, pull) DO UPDATE SET claimed = excluded.claimed, stale = 0",
      repository,
      pull,
      now,
    );
    return { comment: row?.comment ?? 0 };
  }

  /** Releases the report on pull request `pull` of the repository `repository`, now in comment `comment` (-1 once deleted, 0 for none): whether a caller came meanwhile, so it is reported again. */
  reportDone(repository: number, pull: number, comment: number): boolean {
    const stale = this.ctx.storage.sql.exec<{ stale: number }>("SELECT stale FROM reports WHERE repository = ? AND pull = ?", repository, pull).toArray()[0]?.stale === 1;
    this.ctx.storage.sql.exec("UPDATE reports SET comment = ?, claimed = 0, stale = 0 WHERE repository = ? AND pull = ?", comment, repository, pull);
    return stale && comment >= 0;
  }

  /** Whether the user `user` was not yet answered `reason` on the issue `issue` of the repository `repository`, recording that it now is. */
  answerOnce(repository: number, issue: number, user: string, reason: string): boolean {
    return this.ctx.storage.sql.exec("INSERT INTO answers (repository, issue, user_id, reason) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", repository, issue, user, reason).rowsWritten > 0;
  }

  /** The user `user` was not given `reason` on the issue `issue` of the repository `repository` after all: the reply could not be posted. */
  forget(repository: number, issue: number, user: string, reason: string): void {
    this.ctx.storage.sql.exec("DELETE FROM answers WHERE repository = ? AND issue = ? AND user_id = ? AND reason = ?", repository, issue, user, reason);
  }

  // spec/index.md, "Story: See where each job stands"
  /** The jobs posted for the budget `budget`, each with the node of the issue it was posted on. */
  ofBudget(budget: string): Posted[] {
    return this.ctx.storage.sql
      .exec<{ job: number; content: string; kind: string }>("SELECT job, content, kind FROM posts WHERE budget = ? ORDER BY job", budget)
      .toArray()
      .map(({ job, content, kind }) => ({ job, content, kind: kind === "Write" ? "Write" : "Build" }));
  }

  // spec/index.md, "Story: See where each job stands"
  /** Every job posted on the repository `repository`, in the order they were posted. */
  ofRepository(repository: number): JobPost[] {
    return this.ctx.storage.sql
      .exec<{ budget: string; job: number; issue: number; kind: string }>("SELECT budget, job, issue, kind FROM posts WHERE repository = ? ORDER BY rowid", repository)
      .toArray()
      .map(({ budget, job, issue, kind }) => ({ budget, job, issue, kind: kind === "Write" ? "Write" : "Build" }));
  }

  /** The jobs posted on the issues `issues` of the repository `repository`, in the order they were posted. */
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

// spec/work/index.md, "A link is stored only when both the GitHub sign-in and the account's signature check out, and changes only with a new sign-in and signature"
/** Each GitHub user's link to the Hedera account it is paid at, and the one challenge it may sign next, kept under the user's id: a login can change hands, an id never does. */
export class LinksDO extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS links (user_id TEXT PRIMARY KEY, account TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS challenges (user_id TEXT PRIMARY KEY, account TEXT NOT NULL, challenge TEXT NOT NULL, expires INTEGER NOT NULL)");
  }

  /** A new challenge for the user `user`, signed in as `login`, to sign with `account`'s key, in place of any it was given before. */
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

  /** The challenge the user `user` was given for `account`, while it can still be signed. */
  pending(user: string, account: string): string | undefined {
    const [row] = this.ctx.storage.sql
      .exec<{ challenge: string; expires: number }>("SELECT challenge, expires FROM challenges WHERE user_id = ? AND account = ?", user, account)
      .toArray();
    return row !== undefined && row.expires > Date.now() ? row.challenge : undefined;
  }

  /** Links the user `user` to `account` as the spec allows, using up the challenge signed: true when the link is now `account`. */
  link(user: string, account: string, challenge: string, signed: boolean): boolean {
    return this.ctx.storage.transactionSync(() => {
      const fresh = signed && this.pending(user, account) === challenge;
      if (fresh) this.ctx.storage.sql.exec("DELETE FROM challenges WHERE user_id = ?", user);
      const current = this.account(user) ?? "";
      const after = linkAfter(current, { login: user, account, signed: fresh });
      if (after !== current) {
        this.ctx.storage.sql.exec("INSERT INTO links (user_id, account) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET account = excluded.account", user, after);
      }
      return fresh && after === account;
    });
  }

  /** Whether some GitHub user is linked to `account`. */
  linked(account: string): boolean {
    return this.ctx.storage.sql.exec("SELECT 1 FROM links WHERE account = ? LIMIT 1", account).toArray().length > 0;
  }

  /** The GitHub users linked to `account`. */
  users(account: string): string[] {
    return this.ctx.storage.sql.exec<{ user_id: string }>("SELECT user_id FROM links WHERE account = ?", account).toArray().map((row) => row.user_id);
  }

  /** The account the user `user` is linked to, if it is. */
  account(user: string): string | undefined {
    const [row] = this.ctx.storage.sql.exec<{ account: string }>("SELECT account FROM links WHERE user_id = ?", user).toArray();
    return row?.account;
  }
}

/** A claim the Contractor hires on: the job, the kind asked for, and the account the claimant's login is linked to. */
interface Hire {
  readonly job: number;
  readonly asked: JobKind;
  readonly agent: string;
}

const usdc = (cents: number): string => (cents / 100).toFixed(2);

const LINK_BODY = 'the body is { "account": "0.0.1234", "challenge": "<the challenge>", "signature": "<base64>" }';

type Endpoint = (typeof instances.Endpoint)[number];

type BudgetRoute =
  | { readonly kind: "ok"; readonly id: string; readonly endpoint: Endpoint }
  | { readonly kind: "invalid" }
  | { readonly kind: "other method" }
  | { readonly kind: "none" };

/** The endpoint of the spec whose method and path the request's are, with the budget it names (spec/index.md, "Story: Reach the Contractor over HTTP"). */
const parseBudgetPath = (method: string, pathname: string): BudgetRoute => {
  let found: BudgetRoute = { kind: "none" };
  for (const endpoint of instances.Endpoint) {
    const raw = idOn(endpoint, pathname);
    if (raw === undefined) continue;
    let id: string;
    try {
      id = decodeURIComponent(raw);
    } catch {
      return { kind: "invalid" };
    }
    if (!SAFE_ID.test(id)) return { kind: "invalid" };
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

const mirrorOf = (env: { readonly MIRROR_NODE?: string; readonly NETWORK: string }) => mirrorNode(env.MIRROR_NODE ?? mirrorNodeUrlForNetwork(env.NETWORK));

const linkedBody = (read: BodyRead) => {
  if (!read.ok || !isRecord(read.data)) return undefined;
  const { account, challenge, signature } = read.data;
  if (typeof account !== "string" || !ACCOUNT.test(account) || typeof challenge !== "string" || typeof signature !== "string") return undefined;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return undefined;
  return { account, challenge, signature: Uint8Array.from(Buffer.from(signature, "base64")) };
};

/** GitHub sign-in, an agent's link from its login to its Hedera account, and the claims agents comment, relayed as the Contractor; undefined for any other path. */
const agentRoute = async (request: Request, url: URL, env: SmartContractorEnv): Promise<Response | undefined> => {
  const route = `${request.method} ${url.pathname}`;
  const links = () => env.LINKS.getByName("links");
  const signInFirst = () => jsonResponse({ ok: false, error: "sign in with GitHub first" }, 401);
  if (route === "GET /api/github/login" || route === "GET /api/github/callback") {
    if (!signInConfigured(env)) return jsonResponse({ error: "github_sign_in_not_configured" }, 503);
    return secured(route === "GET /api/github/login" ? startSignIn(env, url) : await finishSignIn(env, request, url));
  }
  if (route === "GET /api/github/session") {
    const user = await sessionUser(env, request);
    return user === undefined ? signInFirst() : jsonResponse({ login: user.login, account: (await links().account(user.id)) ?? null });
  }
  if (route === "POST /api/link/challenge") {
    const user = await sessionUser(env, request);
    if (user === undefined) return signInFirst();
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    const account = read.ok && isRecord(read.data) && typeof read.data.account === "string" && ACCOUNT.test(read.data.account) ? read.data.account : undefined;
    if (account === undefined) return jsonResponse({ ok: false, error: 'the body is { "account": "0.0.1234" }' }, 400);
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
    const key = await mirrorOf(env).accountKey(account).catch((error: unknown) => {
      console.error("mirror", error);
      return null;
    });
    if (key === null) return jsonResponse({ error: "mirror_unavailable" }, 502);
    if (key === undefined) return jsonResponse({ ok: false, error: `${account} has no single Ed25519 or ECDSA key on the mirror node` }, 400);
    const signed = signedBy(key, challenge, signature);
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
    const { status, body } = await hireClaimant(env, url.origin, found, (budget, id, hire) => budget.claim(id, authorization, hire));
    return jsonResponse(body, status);
  }
  return undefined;
};

const FUNDING_BODY = 'the body is { "repository": "owner/repo", "account": "0.0.1234", "amount": "<USDC units, in whole cents>", "goal": "<optional, up to 500 characters>" }';
const MERGED_BODY = 'the body is { "job": 1, "pullRequest": "https://github.com/owner/repo/pull/1", "mergeCommit": "<40 hex digits>", "mergedAt": "<ISO 8601>" }';
const UNITS = /^[1-9][0-9]{0,19}$/;
const UINT64_MAX = 2n ** 64n - 1n;

/** What a request for funding calls names, when it is that. */
const fundingBody = (read: BodyRead) => {
  if (!read.ok || !isRecord(read.data)) return undefined;
  const { repository, account, amount, goal } = read.data;
  const parsed = typeof repository === "string" ? parseRepository(repository) : undefined;
  if (parsed === undefined || typeof account !== "string" || !ACCOUNT.test(account) || typeof amount !== "string" || !UNITS.test(amount)) return undefined;
  if (goal !== undefined && (typeof goal !== "string" || goal.length > 500)) return undefined;
  const units = BigInt(amount);
  if (units % UNITS_PER_CENT !== 0n || units > UINT64_MAX) return undefined;
  return { repository: parsed, account, units, goal };
};

// spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Pay what is owed"
/** The calls a customer signs to fund a budget, and the evidence of a merge the Contractor relays; undefined for any other path. */
const SUBMISSION_BODY = 'send { "job": <job number>, "pullRequest": "https://github.com/<owner>/<repo>/pull/<n>" }';

const accountRoute = async (request: Request, url: URL, env: SmartContractorEnv): Promise<Response | undefined> => {
  const match = /^\/api\/budgets\/([^/]+)\/(funding|merged|submission|refunds)$/.exec(url.pathname);
  if (match === null || request.method !== (match[2] === "refunds" ? "GET" : "POST")) return undefined;
  const id = match[1];
  if (!SAFE_ID.test(id)) return jsonResponse({ ok: false, error: "invalid budget id" }, 400);
  if (match[2] === "refunds") {
    const shown = await shownBudget(request, env, id);
    if (shown instanceof Response) return shown;
    if (!env.CLIENT_ACCOUNT_CONTRACT || !env.COMMERCE_CONTRACT) return jsonResponse({ error: "client_account_not_configured" }, 503, shown.headers);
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
    return "error" in recorded ? jsonResponse({ ok: false, error: recorded.error }, 409) : jsonResponse({ ok: true, job, evidence: recorded.evidence });
  }
  if (!env.CLIENT_ACCOUNT_CONTRACT || !env.COMMERCE_CONTRACT) return jsonResponse({ error: "client_account_not_configured" }, 503);
  if (match[2] === "submission") {
    const job = read.ok && isRecord(read.data) && Number.isSafeInteger(read.data.job) && Number(read.data.job) >= 1 ? Number(read.data.job) : undefined;
    const pullRequest = read.ok && isRecord(read.data) && typeof read.data.pullRequest === "string" ? read.data.pullRequest : undefined;
    if (job === undefined || pullRequest === undefined || parseEvidence({ pullRequest, mergeCommit: "0".repeat(40), mergedAt: "1970-01-01T00:00:00Z" }) === undefined) {
      return jsonResponse({ ok: false, error: SUBMISSION_BODY }, 400);
    }
    const shown = await shownBudget(request, env, id, job);
    if (shown instanceof Response) return shown;
    const found = await budget.submission(job, pullRequest);
    return "error" in found ? jsonResponse({ ok: false, error: found.error }, 409, shown.headers) : jsonResponse({ ok: true, ...found }, 200, shown.headers);
  }
  const body = fundingBody(read);
  if (body === undefined) return jsonResponse({ ok: false, error: FUNDING_BODY }, 400);
  const expected = budgetId(body.repository, new Date());
  if (expected !== id && legacyBudgetId(body.repository, new Date()) !== id) return jsonResponse({ ok: false, error: `this week, ${body.repository.owner}/${body.repository.name} funds budget ${expected}` }, 409);
  const shown = await shownBudget(request, env, id);
  if (shown instanceof Response) return shown;
  const account = await accountOf(request, env);
  if (account instanceof Response) return account;
  if (account !== body.account || !(await env.LINKS.getByName("links").linked(account))) return jsonResponse({ ok: false, error: NOT_LINKED }, 403, shown.headers);
  const periodEnd = weekEnd(id)!;
  const refused = await budget.fundingRefused(body.account, Number(body.units / UNITS_PER_CENT), periodEnd);
  if (refused !== undefined) return jsonResponse({ ok: false, error: refused }, 409, shown.headers);
  const usdc = env.NETWORK === "hedera:mainnet" ? HEDERA_MAINNET_USDC : HEDERA_TESTNET_USDC;
  const calls = fundingCalls({ usdc, account: env.CLIENT_ACCOUNT_CONTRACT, ...(env.CLIENT_ACCOUNT_ADDRESS ? { accountAddress: env.CLIENT_ACCOUNT_ADDRESS } : {}), budgetKey: await env.BUDGETS.getByName(id).key(), units: body.units, periodEnd });
  return jsonResponse({ calls, periodEnd, ...(body.goal === undefined ? {} : { goal: body.goal }) }, 200, shown.headers);
};

type RetainerVetting = Pick<SmartContractorEnv, "LINKS" | "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY" | "GITHUB_API">;

interface Retained {
  readonly slug: string;
  readonly id: number;
  readonly installation: number;
}

/** The repository the App is installed on whose budget this week, or in the week budgets were named so before, is `id`. */
const retainedRepository = async (env: SmartContractorEnv, id: string): Promise<Retained | undefined> => {
  const now = new Date();
  return (await env.INSTALLATIONS.getByName("installations").installed()).find(({ slug }) => {
    const repository = parseRepository(slug);
    return repository !== undefined && (budgetId(repository, now) === id || legacyBudgetId(repository, now) === id);
  });
};

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
/**
 * The budget `id` and how to answer it, to whoever may read it, or, for `job`, to its hired agent too; anyone else's
 * answer, as for a repository the App is not installed on: asked to sign in until signed in, then not found.
 */
const shownBudget = async (request: Request, env: SmartContractorEnv, id: string, job?: number): Promise<{ readonly snapshot: BudgetSnapshot; readonly headers: Record<string, string> } | Response> => {
  const repository = (await env.INSTALLATIONS.getByName("installations").installed()).find(({ slug }) => {
    const named = parseRepository(slug);
    return named !== undefined && isBudgetOf(named, id);
  });
  const snapshot = await env.BUDGETS.getByName(id).read(id);
  const user = await sessionUser(env, request);
  const { contractor, speaksFor } = await callerOf(request, env, user);
  const open = repository !== undefined && !repository.private;
  const customer = speaksFor("Customer", snapshot.budget.customer);
  const shown = job === undefined ? budgetShown(open, contractor, customer) : submissionShown(open, contractor, customer, speaksFor("Agent", jobAt(snapshot.budget, job).agent));
  if (shown) return { snapshot, headers: open ? {} : UNSHARED };
  if (user === undefined) return jsonResponse({ ok: false, error: "sign in with GitHub", signIn: `/api/github/login?return=${encodeURIComponent(`/r?id=${id}`)}` }, 401, UNSHARED);
  return jsonResponse({ error: "not found" }, 404, UNSHARED);
};

const UNSHARED = { "cache-control": "private, no-store" };

/** Whether the caller is the Contractor, by its bearer token, and whether they speak for an account as `role`: by that role's bearer token for it, or by a GitHub sign-in linked to it. */
const callerOf = async (request: Request, env: SmartContractorEnv, user: { readonly id: string } | undefined) => {
  const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, request.headers.get("authorization")));
  const linked = user === undefined ? undefined : await env.LINKS.getByName("links").account(user.id);
  return {
    contractor: caller?.by === "Contractor",
    speaksFor: (role: "Customer" | "Agent", account: string) => account !== "" && ((caller?.by === role && caller.who === account) || linked === account),
  };
};

/** The account a request speaks for, the person a customer's bearer token signs in or the account a GitHub sign-in linked at /link; or why it speaks for none. */
const accountOf = async (request: Request, env: SmartContractorEnv): Promise<string | Response> => {
  const caller = await Effect.runPromise(bearer(env.BEARER_TOKENS, request.headers.get("authorization")));
  if (caller?.by === "Customer") return caller.who;
  const user = await sessionUser(env, request);
  if (user === undefined) return jsonResponse({ ok: false, error: "sign in with GitHub, or send the customer's bearer token" }, 401);
  return (await env.LINKS.getByName("links").account(user.id)) ?? jsonResponse({ ok: false, error: NOT_LINKED }, 403);
};

/** What a funding transaction that is not the caller's own is answered: as one that funded nothing here, so it never tells whom a budget's funding was from. */
const NO_FUNDED_EVENT = "the client account emitted no Funded event for this budget in the transaction";

const readBudget = async (request: Request, env: SmartContractorEnv, id: string): Promise<Response> => {
  const shown = await shownBudget(request, env, id);
  return shown instanceof Response ? shown : jsonResponse(shown.snapshot, 200, shown.headers);
};

const NOT_RETAINER: Answer = {
  status: 403,
  body: {
    ok: false,
    error:
      "only an admin of a repository the App is installed on, paying from a Hedera account linked to their GitHub login at /link, retains the Contractor for it. Nothing was charged: an admin may retry the same payment",
  },
  headers: {},
};

/** How soon a refusal to retain, after the payment is held, or to preview, after it is asked for, is answered at the earliest: longer than asking GitHub whether a login is an admin takes. */
const REFUSAL_FLOOR_MS = 2_000;

// spec/index.md, "Only a customer pays a retainer, a positive amount, and only the budget's customer once there is one"
/**
 * Why `payer` may not retain the Contractor for `repository`, before the payment is settled: undefined when a GitHub
 * login linked to it is the admin of a repository the App is installed on. Every such refusal, a GitHub failure for
 * anyone not yet confirmed as the admin among them, answers alike and no sooner than {@link REFUSAL_FLOOR_MS}, so a
 * payer never learns whether the App is installed on a repository it is not an admin of.
 */
const notRetainer = async (env: RetainerVetting, repository: Retained | undefined, payer: string): Promise<Answer | undefined> => {
  const users = repository === undefined ? [] : await env.LINKS.getByName("links").users(payer);
  const admin = await anAdmin(env, repository, users);
  return admin === "unconfigured" ? GITHUB_NOT_CONFIGURED : admin ? undefined : NOT_RETAINER;
};

const GITHUB_NOT_CONFIGURED: Answer = { status: 503, body: { error: "github_not_configured" }, headers: {} };

/**
 * Whether one of the GitHub users `users`, by id, is an admin of `repository`, one the App is installed on, as GitHub
 * says now, trying each in turn: one GitHub could not be asked about is not confirmed, and the next is tried.
 */
const anAdmin = async (env: RetainerVetting, repository: Retained | undefined, users: readonly string[]): Promise<boolean | "unconfigured"> => {
  if (repository === undefined || users.length === 0) return false;
  const minted = await installationToken(env, repository.installation);
  if (minted.kind === "unconfigured") return "unconfigured";
  if (minted.kind === "refused") return false;
  for (const user of users) {
    const admin = await isAdmin(env, minted.token, repository.slug, user).catch((error: unknown) => {
      console.error("github", error);
      return false;
    });
    if (admin) return true;
  }
  return false;
};

/** Waits until `floor`, a time in milliseconds, has passed. */
const notBefore = (floor: number): Promise<void> => Effect.runPromise(Effect.sleep(`${Math.max(0, floor - Date.now())} millis`));

const PREVIEW_PATH = /^\/api\/github\/repos\/([^/]+)\/([^/]+)\/preview$/;

const NOT_PREVIEWED: Handled = {
  status: 403,
  body: { ok: false, error: "only a GitHub login signed in here with admin rights on a repository the App is installed on sees its preview" },
};

/** The work find-work would find in a repository now: each candidate's source, link and title, and the warnings. */
interface Preview {
  readonly repository: string;
  readonly candidates: readonly { readonly source: string; readonly link: string; readonly title: string }[];
  readonly warnings: readonly string[];
}

const PREVIEW_MS = 600_000;

/**
 * The most dependencies a preview reads. A Worker on Cloudflare's free plan makes at most 50 subrequests per invocation
 * (https://developers.cloudflare.com/workers/platform/limits/, "Subrequests per invocation"). A preview spends about ten
 * on minting two installation tokens, asking whether the caller is an admin and one page each of the repository's runs,
 * issues, comments, tree and manifest, one more per workflow file, and about three per dependency: its latest release,
 * the release its range installs, and its advisories. Ten dependencies leave about ten for workflows and further pages.
 */
const PREVIEW_DEPENDENCIES = 10;

/** A repository's preview as read through one installation of the App, the GitHub users found to be its admins, and the issues the public pages show, each kept for {@link PREVIEW_MS}, then forgotten. */
export class PreviewsDO extends DurableObject {
  private async kept<T>(key: string): Promise<T | undefined> {
    const found = await this.ctx.storage.get<{ until: number; value: T }>(key);
    return found !== undefined && found.until > Date.now() ? found.value : undefined;
  }

  private async keep(key: string, value: unknown): Promise<void> {
    const until = Date.now() + PREVIEW_MS;
    await this.ctx.storage.put(key, { until, value });
    await this.ctx.storage.setAlarm(until);
  }

  /** Whether the GitHub user `user` was found to be an admin of the repository within {@link PREVIEW_MS}. */
  admin(user: string): Promise<boolean> {
    return this.kept<true>(`admin:${user}`).then((admin) => admin === true);
  }

  admitted(user: string): Promise<void> {
    return this.keep(`admin:${user}`, true);
  }

  /** The repository's preview, when it was read within {@link PREVIEW_MS}. */
  preview(): Promise<Preview | undefined> {
    return this.kept<Preview>("preview");
  }

  previewed(preview: Preview): Promise<void> {
    return this.keep("preview", preview);
  }

  /** The issues read under `key` within {@link PREVIEW_MS}. */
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
/**
 * The work find-work would find in the repository now, read through the App's installation on it and written nowhere,
 * and kept for {@link PREVIEW_MS} for that installation. Every refusal answers alike, a GitHub failure while asking
 * whether the caller is an admin included, and no sooner than {@link REFUSAL_FLOOR_MS} after it is asked for, so a caller
 * never learns whether the App is installed on a repository they are not an admin of, or whether it exists.
 */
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
  const work = Effect.provide(findWorkIn(slug as Slug, [], env.CONTRACTOR_LOGIN ?? `${env.GITHUB_APP_SLUG}[bot]`, PREVIEW_DEPENDENCIES), NpmRegistry);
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
/**
 * What `read` reads of GitHub with a token for `installation`, kept in `kept` under `key` for {@link PREVIEW_MS}: GitHub is
 * asked nothing while a read is kept, and a failed read is not kept.
 */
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
    console.error("github", error);
    return undefined;
  });
  if (issues === undefined) return { ok: false, answer: GITHUB_UNAVAILABLE };
  await kept.issuesRead(key, issues);
  return { ok: true, value: issues };
};

/**
 * A repository's issues, or its issue `number`, to anyone, read through the App's installation on it and kept for
 * {@link PREVIEW_MS}: only for a public repository the App is installed on. A private one is answered exactly as one the
 * App is not installed on, before GitHub is asked anything.
 */
const repositoryIssues = async (match: RegExpExecArray, env: SmartContractorEnv): Promise<Handled> => {
  const slug = slugOf(match[1] ?? "", match[2] ?? "");
  if (slug === undefined) return { status: 400, body: { ok: false, error: "not a repository: /api/github/repos/<owner>/<name>/issues" } };
  const found = await env.INSTALLATIONS.getByName("installations").installation(slug);
  if (found === undefined || !issuesShown(true, found.private)) return NO_PUBLIC_REPOSITORY;
  const kept = env.PREVIEWS.getByName(`${found.installation}/${slug}`);
  if (match[3] === undefined) {
    const read = await keptIssues(env, found.installation, kept, "all", (token) => publicIssues(env, token, slug));
    return read.ok ? { status: 200, body: { issues: read.value } } : read.answer;
  }
  const number = Number(match[3]);
  const read = await keptIssues(env, found.installation, kept, String(number), async (token) => {
    const issue = await publicIssue(env, token, slug, number);
    return issue === "missing" ? [] : issue && [issue];
  });
  if (!read.ok) return read.answer;
  const [issue] = read.value;
  return issue === undefined ? { status: 404, body: { ok: false, error: "no such issue" } } : { status: 200, body: issue };
};

/**
 * The open `agent-ready` issues the Contractor posted, to anyone, in the public repositories the App is installed on,
 * found by one search through one of their installations and kept for {@link PREVIEW_MS}; which repositories qualify is
 * asked anew each time, so a repository made private or uninstalled drops out at once.
 */
const postedOpenJobs = async (env: SmartContractorEnv): Promise<Handled> => {
  const open = (await env.INSTALLATIONS.getByName("installations").installed()).filter((repository) => issuesShown(true, repository.private));
  const [first] = open;
  if (first === undefined) return { status: 200, body: { jobs: [] } };
  const login = env.CONTRACTOR_LOGIN ?? `${env.GITHUB_APP_SLUG}[bot]`;
  const read = await keptIssues(env, first.installation, env.PREVIEWS.getByName("jobs"), "jobs", (token) => postedJobs(env, token, login));
  if (!read.ok) return read.answer;
  const slugs = new Set(open.map(({ slug }) => slug));
  return { status: 200, body: { jobs: read.value.filter((issue) => isOpenJob(issue) && slugs.has(`${issue.owner}/${issue.repo}`.toLowerCase())) } };
};

const worker = {
  // spec/index.md, "The operator is low below 50 HBAR, and its allowance below a week's retainer"
  scheduled(_controller: ScheduledController, env: SmartContractorEnv, ctx: ExecutionContext): void {
    ctx.waitUntil(env.ALERTS.getByName("alerts").watch());
  },
  async fetch(request: Request, env: SmartContractorEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/health") {
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/api/github/webhook") {
      if (request.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405);
      const { status, body } = await webhook(request, env, ctx);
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
      const answered = await answer(read.data, url.origin, request.headers.get("authorization"), (routed) => worker.fetch(routed, env, ctx));
      return answered === undefined ? new Response(null, { status: 202, headers: securityHeaders }) : jsonResponse(answered);
    }
    const route = parseBudgetPath(request.method, url.pathname);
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
      const held = await hold(request, env);
      if (held.kind === "answer") {
        const { status, headers } = held.response;
        return jsonResponse(await held.response.json(), status, Object.fromEntries(headers));
      }
      const owner = await env.PAYMENTS.getByName("payments").claim(held.held.identity, id);
      if (owner !== id) {
        return jsonResponse({ ok: false, error: "this payment has already been used" }, 409);
      }
      const { status, body, headers } = await stub.retain(id, url.pathname, held.held, await retainedRepository(env, id));
      return jsonResponse(body, status, headers);
    }
    const read = await readJsonBounded(request, MAX_BODY_BYTES);
    if (endpoint.does === "fund") {
      const accounts = hederaClientAccounts(env);
      if (accounts === undefined) return jsonResponse({ error: "client_account_not_configured" }, 503);
      const transaction = accountTransaction(read);
      if (transaction === undefined) return jsonResponse({ ok: false, error: FUND_BODY }, 400);
      const account = await accountOf(request, env);
      if (account instanceof Response) return account;
      const found = await Effect.runPromise(
        accounts.funding(await env.BUDGETS.getByName(id).key(), transaction).pipe(
          Effect.map((funding) => ({ kind: "funded" as const, funding })),
          Effect.catchTags({
            Unconfirmed: () => Effect.succeed({ kind: "answer" as const, status: 503, body: { error: "funding_unconfirmed", message: TRANSACTION_UNCONFIRMED } }),
            NotFunding: ({ reason, ofBudget }) => Effect.succeed({ kind: "answer" as const, status: 400, body: { ok: false, error: reason }, ofBudget }),
            Unreachable: ({ reason }) =>
              Effect.as(
                Effect.sync(() => console.error("mirror", reason)),
                { kind: "answer" as const, status: 502, body: { error: "mirror_unavailable" } },
              ),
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
      const accounts = hederaClientAccounts(env);
      if (accounts === undefined) return jsonResponse({ error: "client_account_not_configured" }, 503);
      const transaction = accountTransaction(read);
      if (transaction === undefined) return jsonResponse({ ok: false, error: STOP_BODY }, 400);
      const account = await accountOf(request, env);
      if (account instanceof Response) return account;
      const found = await Effect.runPromise(
        accounts.stopping(await stub.key(), transaction).pipe(
          Effect.map((stopping) => ({ kind: "stopped" as const, stopping })),
          Effect.catchTags({
            Unconfirmed: () => Effect.succeed({ kind: "answer" as const, status: 503, body: { error: "stop_unconfirmed", message: TRANSACTION_UNCONFIRMED } }),
            NotStopping: ({ reason }) => Effect.succeed({ kind: "answer" as const, status: 400, body: { ok: false, error: reason } }),
            Unreachable: ({ reason }) =>
              Effect.as(
                Effect.sync(() => console.error("mirror", reason)),
                { kind: "answer" as const, status: 502, body: { error: "mirror_unavailable" } },
              ),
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
