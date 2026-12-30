import { claimFee } from "../gen/index.ts";
import { Effect } from "effect";
import { config, toUnits } from "./config.ts";
import type { Wallet } from "./wallet.ts";
import { type PaymentRequirements, paymentHeaders, paymentRequired, settlement } from "./x402.ts";

export type { PaymentRequirements } from "./x402.ts";

import { type ContractCall, VALID_FROM_SECONDS, fundingIn, fundingTyped, refundRefusal, stopCall, weekEnd } from "../src/chain/calls.ts";
import { present } from "../src/present.ts";
import { TRANSACTION_HASH, rpc } from "../src/chain/rpc.ts";
import { confirmed } from "../src/chain/confirmed.vibe";

export type { ContractCall } from "../src/chain/calls.ts";
export { budgetId, isoWeek, parseRepository, type Repository } from "../src/github/repository.ts";
import { isoWeek, type Repository } from "../src/github/repository.ts";

const BALANCE_OF = "0x70a08231";

const calendar = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

export function checkoutWeek(date: Date) {
  const end = present(weekEnd(`week-${isoWeek(date)}`), "the end of this week") * 1000;
  return { end, deadline: `${calendar.format(end)} at 00:00 UTC`, lastDay: end - date.getTime() <= 86_400_000 };
}

export const suggestedBudget = "1.00";

export function checkoutAmounts(retained: boolean, budget: string, balance: number | null | undefined) {
  const fee = retained ? 0 : Math.round(config.retainer.usdc * 100);
  const build = validBudget(budget) ? Math.round(Number(budget) * 100) : 0;
  const available = typeof balance === "number" ? Math.floor(Math.round(balance * 10 ** config.usdcDecimals) / 10 ** (config.usdcDecimals - 2)) : undefined;
  return {
    remaining: (fee + build) / 100,
    short: available === undefined ? 0 : Math.max(0, fee + build - available) / 100,
    payShort: available !== undefined && fee > available,
    fundShort: available !== undefined && build > available,
    builds: Math.floor(build / claimFee),
    perBuild: claimFee / 100,
  };
}

export function validBudget(input: string): boolean {
  const amount = Number(input);
  return /^\d+(?:\.\d{1,2})?$/.test(input) && amount > 0 && Number.isSafeInteger(Math.round(amount * 10 ** config.usdcDecimals));
}

export async function usdcBalance(account: string): Promise<number | undefined> {
  const answer = await rpc(config.chain.rpc).call(config.usdc.address, `${BALANCE_OF}${account.slice(2).padStart(64, "0")}`).catch(() => undefined);
  return answer === undefined || answer === "0x" ? undefined : Number(BigInt(answer)) / 10 ** config.usdcDecimals;
}

const budgetPath = (id: string, step: string) => `/api/budgets/${encodeURIComponent(id)}/${step}`;

async function refusal(response: Response, what: string): Promise<Error> {
  const body = (await response.json().catch(() => undefined)) as { readonly error?: string } | undefined;
  return new Error(`${what}: ${body?.error ?? `HTTP ${response.status}`}`);
}

const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), credentials: "same-origin" });

const postConfirmed = (path: string, body: unknown, headers: Record<string, string> = {}) => Effect.runPromise(confirmed(() => postJson(path, body, headers)));

export const confirming = `Waiting for ${config.chain.name} to confirm it, about two minutes`;

export function retainerMismatch(asked: PaymentRequirements): string | undefined {
  if (config.multiAgencyAccount === "") return "No MultiAgency account is configured to pay the retainer to";
  const expected = {
    amount: toUnits(config.retainer.usdc).toString(),
    asset: config.usdc.address,
    payTo: config.multiAgencyAccount,
    name: config.usdc.name,
    version: config.usdc.version,
  };
  const actual = { amount: asked.amount, asset: asked.asset.toLowerCase(), payTo: asked.payTo.toLowerCase(), name: asked.extra?.name, version: asked.extra?.version };
  const wrong = (Object.keys(expected) as (keyof typeof expected)[]).filter((field) => actual[field] !== expected[field]);
  return wrong.length === 0 ? undefined : `Refusing to sign: the retainer asked for ${wrong.map((field) => `${field} ${String(actual[field])}, not ${expected[field]}`).join("; ")}`;
}

export async function payRetainer(wallet: Wallet, id: string, onSigned: () => void): Promise<string | undefined> {
  const { signPayment } = await import("./wallet.ts");
  const body = { amount: Number(toUnits(config.retainer.usdc)) };
  const asked = await postJson(budgetPath(id, "retain"), body);
  if (asked.status !== 402) throw await refusal(asked, "The retainer route is not taking payments yet");
  const required = await paymentRequired(asked);
  const accepted = required?.accepts.find((option) => option.scheme === "exact" && option.network === config.chain.caip2 && option.asset.toLowerCase() === config.usdc.address);
  if (required === undefined || accepted === undefined) throw new Error(`The Contractor asked for no payment on ${config.chain.name}`);
  const mismatch = retainerMismatch(accepted);
  if (mismatch !== undefined) throw new Error(mismatch);
  const signed = await signPayment(wallet, accepted);
  onSigned();
  const paid = await postConfirmed(budgetPath(id, "retain"), body, paymentHeaders(required, accepted, signed));
  if (!paid.ok) throw await refusal(paid, "The retainer was not recorded");
  const paidIn = settlement(paid)?.transaction?.toLowerCase();
  return paidIn !== undefined && TRANSACTION_HASH.test(paidIn) ? paidIn : undefined;
}

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
async function budgetKey(id: string): Promise<string> {
  const read = await fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin" }).catch(() => undefined);
  const body = read?.ok ? ((await read.json().catch(() => undefined)) as { readonly key?: unknown } | undefined) : undefined;
  if (typeof body?.key !== "string" || !/^[0-9a-f]{64}$/.test(body.key)) throw new Error("Sign in with GitHub as the budget's customer: its key is shown only to them");
  return body.key;
}

// spec/index.md, "Story: Fund a budget"
export async function fundBudget(wallet: Wallet, id: string, repository: string, usdc: number): Promise<string> {
  const { signTyped } = await import("./wallet.ts");
  if (config.clientAccountAddress === "") throw new Error("No client account contract is configured to fund");
  const units = toUnits(usdc);
  const asked = { repository, account: wallet.account, amount: units.toString() };
  const checked = await postJson(budgetPath(id, "funding"), asked);
  if (!checked.ok) throw await refusal(checked, "The Contractor will not take this funding");
  const validAfter = Math.floor(Date.now() / 1000) - VALID_FROM_SECONDS;
  const typed = fundingTyped({
    usdc: config.usdc,
    chainId: config.chain.id,
    account: config.clientAccountAddress,
    customer: wallet.account,
    budgetKey: await budgetKey(id),
    units,
    periodEnd: present(weekEnd(id), `the week of budget ${id}`),
    validAfter,
  });
  const signature = await signTyped(wallet, typed);
  const sent = await postJson(budgetPath(id, "funding"), { ...asked, validAfter, signature });
  if (!sent.ok) throw await refusal(sent, "The Contractor did not send the funding");
  const { transaction } = (await sent.json()) as { readonly transaction: string };
  return transaction;
}

// spec/index.md, "Story: Fund a budget"
export async function fundedOnChain(account: string, id: string): Promise<string | undefined> {
  if (config.clientAccountAddress === "") throw new Error("No client account contract is configured to fund");
  const key = await budgetKey(id);
  return fundingIn(rpc(config.chain.rpc), config.clientAccountAddress, account, key).catch((error: unknown) => {
    throw new Error(`Couldn't read whether the client account already holds this budget funded, so nothing was signed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

export interface Held {
  readonly account?: string;
  readonly active: boolean;
  readonly calls: readonly ContractCall[];
}

// spec/index.md, "Nobody has to ask for what is not spent"
export async function heldFor(id: string): Promise<Held> {
  const answer = await fetch(budgetPath(id, "refunds"), { credentials: "same-origin" });
  if (!answer.ok) throw await refusal(answer, "What the client account holds could not be read");
  const { account, active = false, calls } = (await answer.json()) as { readonly account?: string; readonly active?: boolean; readonly calls: readonly ContractCall[] };
  const known = config.clientAccountAddress === "" ? [] : [config.clientAccountAddress, ...config.retiredClientAccounts];
  if (account === undefined || !known.includes(account)) {
    if (calls.length > 0) throw new Error(`Refusing to sign: the calls are for ${account ?? "no"} client account, not one this site knows`);
    return { active: false, calls };
  }
  const refused = refundRefusal(calls, account, await budgetKey(id));
  if (refused !== undefined) throw new Error(`Refusing to sign: ${refused}`);
  return { account, active, calls };
}

export async function payBack(wallet: Wallet, calls: readonly ContractCall[], onSigned: (call: ContractCall, transactionId: string) => void): Promise<void> {
  const { executeCall } = await import("./wallet.ts");
  for (const call of calls) onSigned(call, await executeCall(wallet, call));
}

export class NotFunding extends Error {}

export async function recordFunding(id: string, transaction: string): Promise<void> {
  const recorded = await postConfirmed(budgetPath(id, "fund"), { transaction });
  if (recorded.status === 400) throw new NotFunding((await refusal(recorded, `${transaction} funds nothing here`)).message);
  if (!recorded.ok) throw await refusal(recorded, `Funded in ${transaction}, but the Contractor has not recorded it yet; try again to record it`);
}

// spec/index.md, "Story: Get back what is not spent"
export async function signStop(wallet: Wallet, id: string, account: string, customer: string): Promise<string> {
  if (wallet.account !== customer) throw new Error(`Refusing to sign: ${wallet.account} is not the budget's customer, ${customer}, whose stop alone stops it`);
  const { executeCall } = await import("./wallet.ts");
  return executeCall(wallet, stopCall(account, await budgetKey(id)));
}

export async function recordStop(id: string, transaction: string): Promise<void> {
  const recorded = await postConfirmed(budgetPath(id, "stop"), { transaction });
  if (!recorded.ok) throw await refusal(recorded, `Stopped in ${transaction}, but the Contractor has not recorded it yet; try again to record it`);
}

export const signInAt = (path: string) => `/api/github/login?return=${encodeURIComponent(path)}`;

export const githubSignIn = (job?: string) => signInAt(job === undefined ? "/link" : `/link?job=${job.slice("/jobs/".length)}`);

export interface Listed {
  readonly slug: string;
  readonly private?: boolean;
}

export type Mine = { readonly kind: "signed out" } | { readonly kind: "unread" } | { readonly kind: "listed"; readonly repositories: readonly Listed[] };

// spec/index.md, "Story: Choose a repository"
export async function myRepositories(): Promise<Mine> {
  const answer = await fetch("/api/github/repositories", { credentials: "same-origin", signal: AbortSignal.timeout(8000) }).catch(() => undefined);
  if (answer?.status === 401) return { kind: "signed out" };
  if (answer === undefined || !answer.ok) throw new Error("Couldn't read your repositories");
  const { repositories } = (await answer.json()) as { readonly repositories: readonly Listed[] | null };
  if (repositories !== null && !Array.isArray(repositories)) throw new Error("Couldn’t read your repositories.");
  return repositories === null ? { kind: "unread" } : { kind: "listed", repositories };
}

// spec/index.md, "Story: Choose a repository"
export async function browsedRepositories(): Promise<readonly Listed[]> {
  const answer = await fetch("/api/github/repos", { signal: AbortSignal.timeout(8000) }).catch(() => undefined);
  if (answer === undefined || !answer.ok) throw new Error("Couldn't read the repositories");
  return ((await answer.json()) as { readonly repositories: readonly Listed[] }).repositories;
}

export async function githubLink(): Promise<{ readonly login: string; readonly account: string | undefined } | undefined> {
  const answer = await fetch("/api/github/session", { credentials: "same-origin" }).catch(() => undefined);
  if (answer === undefined || !answer.ok) return undefined;
  const body = (await answer.json().catch(() => undefined)) as { readonly login?: unknown; readonly account?: unknown } | undefined;
  return typeof body?.login === "string" ? { login: body.login, account: typeof body.account === "string" ? body.account : undefined } : undefined;
}

export async function signOut(): Promise<void> {
  await fetch("/api/github/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
}

export async function linkAccount(wallet: Wallet): Promise<void> {
  const { signMessage } = await import("./wallet.ts");
  const asked = await postJson("/api/link/challenge", { account: wallet.account });
  if (!asked.ok) throw await refusal(asked, "No challenge to sign");
  const { challenge } = (await asked.json()) as { readonly challenge: string };
  const signature = await signMessage(wallet, challenge);
  const linked = await postJson("/api/link", { account: wallet.account, challenge, signature });
  if (!linked.ok) throw await refusal(linked, "The link was refused");
}

export async function appInstalled(repository: Repository): Promise<boolean> {
  const answer = await fetch(`/api/github/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`, { credentials: "same-origin" });
  if (!answer.ok) throw await refusal(answer, "Whether the App is installed could not be read");
  const body = (await answer.json().catch(() => undefined)) as { readonly installed?: unknown } | undefined;
  if (typeof body?.installed !== "boolean") throw new Error("Couldn’t check GitHub App access.");
  return body.installed;
}

export interface WorkPreview {
  readonly candidates: readonly { readonly source: string; readonly link: string; readonly title: string }[];
  readonly warnings: readonly string[];
}

export async function workPreview(repository: Repository): Promise<WorkPreview | undefined> {
  const answer = await fetch(`/api/github/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/preview`, { credentials: "same-origin" });
  if (answer.status === 403) return undefined;
  if (!answer.ok) throw await refusal(answer, "The Contractor could not read the repository");
  const preview = (await answer.json().catch(() => undefined)) as WorkPreview | undefined;
  if (!Array.isArray(preview?.candidates) || !Array.isArray(preview.warnings)) throw new Error("Couldn’t load the preview.");
  return preview;
}
