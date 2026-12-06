import { config, toUnits } from "./config.ts";
import type { Wallet } from "./hedera.ts";
import { type PaymentRequirements, paymentHeaders, paymentRequired, settledTransactionId, settlement } from "./x402.ts";

export type { PaymentRequirements } from "./x402.ts";

import { type ContractCall, fundingRefusal, refundRefusal, stopCall } from "../src/hedera/calls.ts";

export type { ContractCall } from "../src/hedera/calls.ts";
export { budgetId, isoWeek, parseRepository, type Repository } from "../src/github/repository.ts";
import { type Repository, budgetId, legacyBudgetId } from "../src/github/repository.ts";

/** The repository's budget this week: under its name before `<owner>.<repo>` if it was retained under that name this week, else under its own. */
export async function currentBudget<T extends { readonly budget?: { readonly retainer?: number } } | { readonly kind: "hidden" }>(repository: Repository, date: Date, read: (id: string) => Promise<T | undefined>): Promise<{ readonly id: string; readonly body: T | undefined }> {
  const legacy = legacyBudgetId(repository, date);
  const id = budgetId(repository, date);
  const current = read(id);
  current.catch(() => undefined);
  const old = legacy === undefined ? undefined : await read(legacy).catch(() => undefined);
  return legacy !== undefined && old !== undefined && "budget" in old && (old.budget?.retainer ?? 0) > 0 ? { id: legacy, body: old } : { id, body: await current };
}

const budgetBody = async (id: string) => {
  const read = await fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin" }).catch(() => undefined);
  return read?.ok ? ((await read.json().catch(() => undefined)) as { readonly budget?: { readonly retainer?: number; readonly funded?: number } } | undefined) : undefined;
};

export const currentBudgetId = async (repository: Repository, date: Date): Promise<string> => (await currentBudget(repository, date, budgetBody)).id;

/** What the Contractor holds for the budget so far, in USDC (the books keep cents): the retainer paid and the amount funded; zero for a budget it has never seen. */
export async function budgetStanding(id: string): Promise<{ readonly retainer: number; readonly funded: number }> {
  const body = await budgetBody(id);
  return { retainer: (body?.budget?.retainer ?? 0) / 100, funded: (body?.budget?.funded ?? 0) / 100 };
}

/** The account's USDC from the mirror node: undefined when it has not associated USDC or the mirror node could not say. */
export async function usdcBalance(account: string): Promise<number | undefined> {
  const read = await fetch(`${config.network.mirror}/api/v1/accounts/${encodeURIComponent(account)}/tokens?token.id=${config.network.usdc}`).catch(() => undefined);
  const body = read?.ok ? ((await read.json().catch(() => undefined)) as { readonly tokens?: readonly { readonly balance?: number }[] } | undefined) : undefined;
  const balance = body?.tokens?.[0]?.balance;
  return balance === undefined ? undefined : balance / 10 ** config.usdcDecimals;
}

const budgetPath = (id: string, step: string) => `/api/budgets/${encodeURIComponent(id)}/${step}`;

async function refusal(response: Response, what: string): Promise<Error> {
  const body = (await response.json().catch(() => undefined)) as { readonly error?: string } | undefined;
  return new Error(`${what}: ${body?.error ?? `HTTP ${response.status}`}`);
}

const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), credentials: "same-origin" });

/** Why the wallet must not sign what a 402 asks for as the retainer, or undefined when it is the retainer: its amount, in USDC, to MultiAgency, with the facilitator paying the fee. */
export function retainerMismatch(asked: PaymentRequirements): string | undefined {
  if (config.multiAgencyAccount === "") return "No MultiAgency account is configured to pay the retainer to";
  const expected = {
    amount: toUnits(config.retainer.usdc).toString(),
    asset: config.network.usdc,
    payTo: config.multiAgencyAccount,
    feePayer: config.network.facilitator.feePayer,
  };
  const actual = { amount: asked.amount, asset: asked.asset, payTo: asked.payTo, feePayer: asked.extra?.feePayer };
  const wrong = (Object.keys(expected) as (keyof typeof expected)[]).filter((field) => actual[field] !== expected[field]);
  return wrong.length === 0 ? undefined : `Refusing to sign: the retainer asked for ${wrong.map((field) => `${field} ${String(actual[field])}, not ${expected[field]}`).join("; ")}`;
}

/** Pays the period's retainer over x402: the route answers 402, the wallet signs, the retry carries the payment (#8). */
export async function payRetainer(wallet: Wallet, id: string): Promise<string> {
  const { signPayment } = await import("./hedera.ts");
  const body = { amount: Number(toUnits(config.retainer.usdc)) };
  const asked = await postJson(budgetPath(id, "retain"), body);
  if (asked.status !== 402) throw await refusal(asked, "The retainer route is not taking payments yet");
  const required = await paymentRequired(asked);
  const accepted = required?.accepts.find((option) => option.scheme === "exact" && option.network === config.network.caip2 && option.asset === config.network.usdc);
  if (required === undefined || accepted === undefined) throw new Error(`The Contractor asked for no payment on ${config.network.caip2}`);
  const mismatch = retainerMismatch(accepted);
  if (mismatch !== undefined) throw new Error(mismatch);
  const signed = await signPayment(wallet, accepted);
  const paid = await postJson(budgetPath(id, "retain"), body, paymentHeaders(required, accepted, signed));
  if (!paid.ok) throw await refusal(paid, "The retainer was not recorded");
  return settledTransactionId(settlement(paid), signed.transactionId);
}

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
/** The budget's key in the client account, as the budget the customer reads answers it: 64 hex digits. */
async function budgetKey(id: string): Promise<string> {
  const read = await fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin" }).catch(() => undefined);
  const body = read?.ok ? ((await read.json().catch(() => undefined)) as { readonly key?: unknown } | undefined) : undefined;
  if (typeof body?.key !== "string" || !/^[0-9a-f]{64}$/.test(body.key)) throw new Error("Sign in with GitHub as the budget's customer: its key is shown only to them");
  return body.key;
}

/**
 * Funds the budget: the Contractor returns USDC's approval and the client account's `fund` for the repository and amount, the
 * page refuses them unless they are exactly that, then each is signed and submitted in order (#19). The funding is
 * recorded by `recordFunding`, which `onSigned` is given the funding's transaction to retry on its own.
 */
export async function fundBudget(wallet: Wallet, id: string, repository: string, usdc: number, goal: string, onSigned: (call: ContractCall, transactionId: string) => void): Promise<string> {
  const { executeCall } = await import("./hedera.ts");
  if (config.clientAccountContract === "") throw new Error("No client account contract is configured to fund");
  const units = toUnits(usdc);
  const answer = await postJson(budgetPath(id, "funding"), { repository, account: wallet.account, amount: units.toString(), ...(goal.trim() === "" ? {} : { goal: goal.trim() }) });
  if (!answer.ok) throw await refusal(answer, "The Contractor has no funding calls for this budget");
  const { calls } = (await answer.json()) as { readonly calls: readonly ContractCall[] };
  const expected = { usdc: config.network.usdc, account: config.clientAccountContract, ...(config.clientAccountAddress === "" ? {} : { accountAddress: config.clientAccountAddress }), budgetKey: await budgetKey(id), units };
  const refused = fundingRefusal(calls, expected, Math.floor(Date.now() / 1000));
  if (refused !== undefined) throw new Error(`Refusing to sign: ${refused}`);
  let funded = "";
  for (const call of calls) {
    funded = await executeCall(wallet, call);
    onSigned(call, funded);
  }
  return funded;
}

/** The client account holding a budget, as this site knows it, and what it holds for the customer now. */
export interface Held {
  /** The client account holding the budget, when it is one this site knows. */
  readonly account?: string;
  /** Whether it holds the budget active, so its customer may stop it there. */
  readonly active: boolean;
  /** The calls anyone may sign for it to pay the customer back. */
  readonly calls: readonly ContractCall[];
}

// spec/index.md, "Nobody has to ask for what is not spent"
/**
 * The client account holding budget `id` and what it owes its customer back now, refused unless that account is one
 * this site knows and each call is its own refund or settle of that budget.
 */
export async function heldFor(id: string): Promise<Held> {
  const answer = await fetch(budgetPath(id, "refunds"), { credentials: "same-origin" });
  if (!answer.ok) throw await refusal(answer, "What the client account holds could not be read");
  const { account, active = false, calls } = (await answer.json()) as { readonly account?: string; readonly active?: boolean; readonly calls: readonly ContractCall[] };
  const known = config.clientAccountContract === "" ? [] : [config.clientAccountContract, ...config.retiredClientAccounts];
  if (account === undefined || !known.includes(account)) {
    if (calls.length > 0) throw new Error(`Refusing to sign: the calls are for ${account ?? "no"} client account, not one this site knows`);
    return { active: false, calls };
  }
  const refused = refundRefusal(calls, account, await budgetKey(id));
  if (refused !== undefined) throw new Error(`Refusing to sign: ${refused}`);
  return { account, active, calls };
}

/** Signs and submits each refund call in order; the client account pays the budget's customer, whoever signs. */
export async function payBack(wallet: Wallet, calls: readonly ContractCall[], onSigned: (call: ContractCall, transactionId: string) => void): Promise<void> {
  const { executeCall } = await import("./hedera.ts");
  for (const call of calls) onSigned(call, await executeCall(wallet, call));
}

/** Records the funding of the budget from the client account transaction that made it; safe to retry with the same transaction. */
export async function recordFunding(id: string, transaction: string): Promise<void> {
  const recorded = await postJson(budgetPath(id, "fund"), { transaction });
  if (!recorded.ok) throw await refusal(recorded, `Funded in ${transaction}, but the Contractor has not recorded it yet; try again to record it`);
}

// spec/index.md, "Story: Get back what is not spent"
/**
 * Signs the client account's `stop` of the budget from the wallet, which refunds what is uncommitted to its customer in
 * the same transaction; refused before signing unless the wallet is the budget's customer, whose stop alone stops it.
 * The transaction, to record with `recordStop`.
 */
export async function signStop(wallet: Wallet, id: string, account: string, customer: string): Promise<string> {
  if (wallet.account !== customer) throw new Error(`Refusing to sign: ${wallet.account} is not the budget's customer, ${customer}, whose stop alone stops it`);
  const { executeCall } = await import("./hedera.ts");
  return executeCall(wallet, stopCall(account, await budgetKey(id)));
}

/** Records the stop of the budget from the client account transaction that made it; safe to retry with the same transaction. */
export async function recordStop(id: string, transaction: string): Promise<void> {
  const recorded = await postJson(budgetPath(id, "stop"), { transaction });
  if (!recorded.ok) throw await refusal(recorded, `Stopped in ${transaction}, but the Contractor has not recorded it yet; try again to record it`);
}

export const githubSignIn = `/api/github/login?return=${encodeURIComponent("/link")}`;

export const checkoutSignIn = `/api/github/login?return=${encodeURIComponent("/app/setup")}`;

/** The signed-in GitHub login and the Hedera account it is linked to, or undefined when signed out. */
export async function githubLink(): Promise<{ readonly login: string; readonly account: string | undefined } | undefined> {
  const answer = await fetch("/api/github/session", { credentials: "same-origin" }).catch(() => undefined);
  if (answer === undefined || !answer.ok) return undefined;
  const body = (await answer.json().catch(() => undefined)) as { readonly login?: unknown; readonly account?: unknown } | undefined;
  return typeof body?.login === "string" ? { login: body.login, account: typeof body.account === "string" ? body.account : undefined } : undefined;
}

/** The GitHub login of this browser's session, from the App's sign-in (#24), or undefined when signed out. */
export async function githubSession(): Promise<string | undefined> {
  const answer = await fetch("/api/github/session", { credentials: "same-origin" }).catch(() => undefined);
  if (answer === undefined || !answer.ok) return undefined;
  const body = (await answer.json().catch(() => undefined)) as { readonly login?: unknown } | undefined;
  return typeof body?.login === "string" ? body.login : undefined;
}

/** Links the signed-in GitHub login to the wallet's account with a signed challenge (#22). */
export async function linkAccount(wallet: Wallet): Promise<void> {
  const { signMessage } = await import("./hedera.ts");
  const asked = await postJson("/api/link/challenge", { account: wallet.account });
  if (!asked.ok) throw await refusal(asked, "No challenge to sign");
  const { challenge } = (await asked.json()) as { readonly challenge: string };
  const signed = await signMessage(wallet, challenge);
  const linked = await postJson("/api/link", { account: wallet.account, challenge, ...signed });
  if (!linked.ok) throw await refusal(linked, "The link was refused");
}

/** The work find-work would find in the repository now, as the Contractor shows only to an admin of it signed in with GitHub. */
export interface WorkPreview {
  readonly candidates: readonly { readonly source: string; readonly link: string; readonly title: string }[];
  readonly warnings: readonly string[];
}

/** The repository's preview, or undefined where the Contractor shows none to this browser's GitHub login. */
export async function workPreview(repository: Repository): Promise<WorkPreview | undefined> {
  const answer = await fetch(`/api/github/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/preview`, { credentials: "same-origin" });
  if (answer.status === 403) return undefined;
  if (!answer.ok) throw await refusal(answer, "The Contractor could not read the repository");
  return (await answer.json()) as WorkPreview;
}
