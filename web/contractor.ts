import { config, toUnits } from "./config.ts";
import type { Wallet } from "./hedera.ts";
import { type PaymentRequirements, paymentHeaders, paymentRequired, settledTransactionId, settlement } from "./x402.ts";

export type { PaymentRequirements } from "./x402.ts";

/** One contract call the Contractor hands back for the customer to sign: the USDC approval, then `fund` (#19). */
export interface ContractCall {
  readonly label: string;
  readonly contractId: string;
  readonly data: string;
  readonly gas: number;
}

export type Repository = { readonly owner: string; readonly name: string } & { readonly __brand: "Repository" };

const part = /^[A-Za-z0-9._-]{1,39}$/;

export function parseRepository(input: string): Repository | undefined {
  const [owner, name, ...rest] = input.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "").split("/");
  return owner && name && rest.length === 0 && part.test(owner) && part.test(name) ? ({ owner, name } as Repository) : undefined;
}

/** The ISO week a date falls in, as `yyyy-ww`. */
export function isoWeek(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-${String(week).padStart(2, "0")}`;
}

const maxBudgetId = 64;

const fnv1a = (text: string) => {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
};

/**
 * One customer's retainer and budget for a week share this id: `<owner>-<repo>-<yyyy-ww>` (#8).
 * The week is never cut: a repository too long to fit keeps its prefix and a hash of its full name instead.
 */
export function budgetId(repository: Repository, date: Date): string {
  const week = `-${isoWeek(date)}`;
  const name = `${repository.owner}-${repository.name}`.toLowerCase();
  const room = maxBudgetId - week.length;
  const fitted = name.length <= room ? name : `${name.slice(0, room - 9)}-${fnv1a(name)}`;
  return `${fitted}${week}`;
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

/** The calls that fund the budget, as the Contractor returns them, each signed and submitted in order (#19). */
export async function fundBudget(wallet: Wallet, id: string, usdc: number, onSigned: (call: ContractCall, transactionId: string) => void): Promise<void> {
  const { executeCall } = await import("./hedera.ts");
  const answer = await postJson(budgetPath(id, "funding"), { account: wallet.account, amount: toUnits(usdc).toString() });
  if (!answer.ok) throw await refusal(answer, "The Contractor has no funding calls for this budget yet");
  const { calls } = (await answer.json()) as { readonly calls: readonly ContractCall[] };
  const signable = [config.network.usdc, config.escrowContract].filter((id) => id !== "");
  const stranger = calls.find((call) => !signable.includes(call.contractId));
  if (stranger !== undefined) throw new Error(`Refusing to sign a call to ${stranger.contractId}: only USDC and the escrow contract are expected`);
  for (const call of calls) onSigned(call, await executeCall(wallet, call));
}

export const githubSignIn = `/api/github/login?return=${encodeURIComponent("/link")}`;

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
