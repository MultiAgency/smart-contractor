import { config, toUnits } from "./config.ts";
import type { Wallet } from "./hedera.ts";
import { type PaymentRequirements, paymentHeaders, paymentRequired, settledTransactionId, settlement } from "./x402.ts";

export type { PaymentRequirements } from "./x402.ts";

import { type ContractCall, fundingRefusal, refundRefusal, stopCall } from "../src/hedera/calls.ts";

export type { ContractCall } from "../src/hedera/calls.ts";
export { budgetId, isoWeek, parseRepository, type Repository } from "../src/github/repository.ts";
import { type Repository, budgetId, legacyBudgetId } from "../src/github/repository.ts";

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

export async function budgetStanding(id: string): Promise<{ readonly retainer: number; readonly funded: number }> {
  const body = await budgetBody(id);
  return { retainer: (body?.budget?.retainer ?? 0) / 100, funded: (body?.budget?.funded ?? 0) / 100 };
}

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
async function budgetKey(id: string): Promise<string> {
  const read = await fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin" }).catch(() => undefined);
  const body = read?.ok ? ((await read.json().catch(() => undefined)) as { readonly key?: unknown } | undefined) : undefined;
  if (typeof body?.key !== "string" || !/^[0-9a-f]{64}$/.test(body.key)) throw new Error("Sign in with GitHub as the budget's customer: its key is shown only to them");
  return body.key;
}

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
  const known = config.clientAccountContract === "" ? [] : [config.clientAccountContract, ...config.retiredClientAccounts];
  if (account === undefined || !known.includes(account)) {
    if (calls.length > 0) throw new Error(`Refusing to sign: the calls are for ${account ?? "no"} client account, not one this site knows`);
    return { active: false, calls };
  }
  const refused = refundRefusal(calls, account, await budgetKey(id));
  if (refused !== undefined) throw new Error(`Refusing to sign: ${refused}`);
  return { account, active, calls };
}

export async function payBack(wallet: Wallet, calls: readonly ContractCall[], onSigned: (call: ContractCall, transactionId: string) => void): Promise<void> {
  const { executeCall } = await import("./hedera.ts");
  for (const call of calls) onSigned(call, await executeCall(wallet, call));
}

export async function recordFunding(id: string, transaction: string): Promise<void> {
  const recorded = await postJson(budgetPath(id, "fund"), { transaction });
  if (!recorded.ok) throw await refusal(recorded, `Funded in ${transaction}, but the Contractor has not recorded it yet; try again to record it`);
}

// spec/index.md, "Story: Get back what is not spent"
export async function signStop(wallet: Wallet, id: string, account: string, customer: string): Promise<string> {
  if (wallet.account !== customer) throw new Error(`Refusing to sign: ${wallet.account} is not the budget's customer, ${customer}, whose stop alone stops it`);
  const { executeCall } = await import("./hedera.ts");
  return executeCall(wallet, stopCall(account, await budgetKey(id)));
}

export async function recordStop(id: string, transaction: string): Promise<void> {
  const recorded = await postJson(budgetPath(id, "stop"), { transaction });
  if (!recorded.ok) throw await refusal(recorded, `Stopped in ${transaction}, but the Contractor has not recorded it yet; try again to record it`);
}

export const githubSignIn = `/api/github/login?return=${encodeURIComponent("/link")}`;

export const checkoutSignIn = `/api/github/login?return=${encodeURIComponent("/app/setup")}`;

export async function githubLink(): Promise<{ readonly login: string; readonly account: string | undefined } | undefined> {
  const answer = await fetch("/api/github/session", { credentials: "same-origin" }).catch(() => undefined);
  if (answer === undefined || !answer.ok) return undefined;
  const body = (await answer.json().catch(() => undefined)) as { readonly login?: unknown; readonly account?: unknown } | undefined;
  return typeof body?.login === "string" ? { login: body.login, account: typeof body.account === "string" ? body.account : undefined } : undefined;
}

export async function githubSession(): Promise<string | undefined> {
  const answer = await fetch("/api/github/session", { credentials: "same-origin" }).catch(() => undefined);
  if (answer === undefined || !answer.ok) return undefined;
  const body = (await answer.json().catch(() => undefined)) as { readonly login?: unknown } | undefined;
  return typeof body?.login === "string" ? body.login : undefined;
}

export async function linkAccount(wallet: Wallet): Promise<void> {
  const { signMessage } = await import("./hedera.ts");
  const asked = await postJson("/api/link/challenge", { account: wallet.account });
  if (!asked.ok) throw await refusal(asked, "No challenge to sign");
  const { challenge } = (await asked.json()) as { readonly challenge: string };
  const signed = await signMessage(wallet, challenge);
  const linked = await postJson("/api/link", { account: wallet.account, challenge, ...signed });
  if (!linked.ok) throw await refusal(linked, "The link was refused");
}

export interface WorkPreview {
  readonly candidates: readonly { readonly source: string; readonly link: string; readonly title: string }[];
  readonly warnings: readonly string[];
}

export async function workPreview(repository: Repository): Promise<WorkPreview | undefined> {
  const answer = await fetch(`/api/github/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/preview`, { credentials: "same-origin" });
  if (answer.status === 403) return undefined;
  if (!answer.ok) throw await refusal(answer, "The Contractor could not read the repository");
  return (await answer.json()) as WorkPreview;
}
