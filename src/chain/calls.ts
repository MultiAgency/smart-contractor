// spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Pay what is owed"
import { keccak_256 } from "@noble/hashes/sha3.js";
import { verifyTypedData } from "ethers";
import type { Shown } from "./lane.ts";
import type { Log, Rpc } from "./rpc.ts";

export interface ContractCall {
  readonly label: string;
  readonly to: string;
  readonly data: string;
  readonly gas: number;
}

const HEX_WORD = /^[0-9a-f]{64}$/;
const UINT64_MAX = 2n ** 64n - 1n;
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/;

export const isAddress = (value: unknown): value is string => typeof value === "string" && EVM_ADDRESS.test(value);

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const selector = (signature: string) => hex(keccak_256(new TextEncoder().encode(signature))).slice(0, 8);
const word = (value: bigint) => value.toString(16).padStart(64, "0");
const addressWord = (address: string) => address.slice(2).toLowerCase().padStart(64, "0");

export const SELECTORS = {
  fundWithAuthorization: selector("fundWithAuthorization(address,bytes32,uint64,uint64,uint256,uint256,bytes)"),
  commit: selector("commit(address,bytes32,uint32,address,uint64,uint64,string)"),
  complete: selector("complete(address,bytes32,uint32,bytes32)"),
  submit: selector("submit(uint256,bytes32,bytes)"),
  settle: selector("settle(address,bytes32,uint32)"),
  refundUncommitted: selector("refundUncommitted(address,bytes32)"),
  stop: selector("stop(bytes32)"),
  budgets: selector("budgets(address,bytes32)"),
  jobs: selector("jobs(address,bytes32,uint32)"),
  getJob: selector("getJob(uint256)"),
  transferFrom: selector("transferFrom(address,address,uint256)"),
  allowance: selector("allowance(address,address)"),
  authorizationState: selector("authorizationState(address,bytes32)"),
  log: selector("log(bytes32,uint64,bytes)"),
} as const;

type Fn = keyof typeof SELECTORS;

export const FUND_GAS = 300_000;
export const VALID_FROM_SECONDS = 600;
export const COMMIT_GAS = 600_000;
export const COMPLETE_GAS = 150_000;
export const SUBMIT_GAS = 60_000;
export const SETTLE_GAS = 200_000;
export const REFUND_GAS = 200_000;
export const STOP_GAS = 200_000;
export const PAYOUT_GAS = 120_000;
export const BOOKS_GAS = 200_000;

export const EXPIRY_MARGIN_MS = 5 * 60_000;

export const completable = (now: number, expiresAt: number): boolean => now < expiresAt - EXPIRY_MARGIN_MS;

export interface AccountAt {
  readonly address: string;
  readonly commerce: string;
}

export interface ClientAccountSettings {
  readonly CLIENT_ACCOUNT_ADDRESS?: string;
  readonly COMMERCE_ADDRESS?: string;
  readonly RETIRED_CLIENT_ACCOUNTS?: string;
}

const isAccountAt = (entry: unknown): entry is AccountAt =>
  typeof entry === "object" && entry !== null && isAddress((entry as AccountAt).address) && isAddress((entry as AccountAt).commerce);

export const clientAccountsIn = ({ CLIENT_ACCOUNT_ADDRESS, COMMERCE_ADDRESS, RETIRED_CLIENT_ACCOUNTS }: ClientAccountSettings): readonly AccountAt[] => {
  if (!CLIENT_ACCOUNT_ADDRESS || !COMMERCE_ADDRESS) return [];
  const current = { address: CLIENT_ACCOUNT_ADDRESS.toLowerCase(), commerce: COMMERCE_ADDRESS.toLowerCase() };
  const retired: unknown = RETIRED_CLIENT_ACCOUNTS ? JSON.parse(RETIRED_CLIENT_ACCOUNTS) : [];
  if (!isAccountAt(current)) throw new Error(`CLIENT_ACCOUNT_ADDRESS or COMMERCE_ADDRESS is not an address: ${JSON.stringify(current)}`);
  const lowered = Array.isArray(retired) ? retired.map((entry: unknown) => (typeof entry === "object" && entry !== null ? { address: String((entry as AccountAt).address).toLowerCase(), commerce: String((entry as AccountAt).commerce).toLowerCase() } : entry)) : [];
  if (!Array.isArray(retired) || !lowered.every(isAccountAt)) throw new Error("RETIRED_CLIENT_ACCOUNTS is not a list of { address, commerce }");
  return [current, ...lowered];
};

export type BudgetKey = string;

export interface FundingAuthorization {
  readonly usdc: { readonly address: string; readonly name: string; readonly version: string };
  readonly chainId: number;
  readonly account: string;
  readonly customer: string;
  readonly budgetKey: BudgetKey;
  readonly units: bigint;
  readonly periodEnd: number;
  readonly validAfter: number;
}

const RECEIVE_TYPES = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

const bytesOfHex = (body: string) => Uint8Array.from(body.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));

export const fundingNonce = (account: string, budgetKey: BudgetKey, periodEnd: number): string => hex(keccak_256(bytesOfHex(`${addressWord(account)}${budgetKey}${word(BigInt(periodEnd))}`)));

const fundingChecked = (funding: FundingAuthorization): FundingAuthorization => {
  const { usdc, account, customer, budgetKey, units, periodEnd, validAfter } = funding;
  if (!isAddress(account) || !isAddress(usdc.address) || !isAddress(customer)) throw new Error(`not addresses: ${usdc.address}, ${account}, ${customer}`);
  if (!HEX_WORD.test(budgetKey) || units <= 0n || units > UINT64_MAX) throw new Error("a budget key of 32 bytes and an amount within uint64");
  if (!Number.isSafeInteger(validAfter) || !Number.isSafeInteger(periodEnd) || validAfter >= periodEnd) throw new Error("an authorization valid from before the period ends");
  return funding;
};

// spec/index.md, "Story: Fund a budget"
export const fundingTyped = (funding: FundingAuthorization) => {
  const { usdc, chainId, account, customer, budgetKey, units, periodEnd, validAfter } = fundingChecked(funding);
  return {
    types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], ...RECEIVE_TYPES },
    primaryType: "ReceiveWithAuthorization",
    domain: { name: usdc.name, version: usdc.version, chainId, verifyingContract: usdc.address },
    message: { from: customer, to: account, value: String(units), validAfter: String(validAfter), validBefore: String(periodEnd), nonce: `0x${fundingNonce(account, budgetKey, periodEnd)}` },
  } as const;
};

export const fundData = (funding: FundingAuthorization, signature: string): string => {
  const { customer, budgetKey, units, periodEnd, validAfter } = fundingChecked(funding);
  return `0x${SELECTORS.fundWithAuthorization}${addressWord(customer)}${budgetKey}${word(units)}${word(BigInt(periodEnd))}${word(BigInt(validAfter))}${word(BigInt(periodEnd))}${word(7n * 32n)}${bytesOf(signature)}`;
};

export const payoutData = (from: string, to: string, cents: number): string | undefined =>
  isAddress(to) && Number.isSafeInteger(cents) && cents > 0 ? transferFromData(from, to, BigInt(cents) * 10_000n) : undefined;

export const TRANSFER = `0x${hex(keccak_256(new TextEncoder().encode("Transfer(address,address,uint256)")))}`;

export const addressTopic = (address: string): string => `0x${addressWord(address)}`;

export const payoutShows = (usdc: string, from: string, to: string, cents: number): Shown => ({
  address: usdc.toLowerCase(),
  topics: [TRANSFER, addressTopic(from), addressTopic(to)],
  data: `0x${word(BigInt(cents) * 10_000n)}`,
});

export const transferFromData = (from: string, to: string, units: bigint): string => `0x${SELECTORS.transferFrom}${addressWord(from)}${addressWord(to)}${word(units)}`;

export const allowanceData = (owner: string, spender: string): string => `0x${SELECTORS.allowance}${addressWord(owner)}${addressWord(spender)}`;

export const authorizationStateData = (authorizer: string, nonce: string): string => `0x${SELECTORS.authorizationState}${addressWord(authorizer)}${nonce.replace(/^0x/, "").toLowerCase()}`;

const text = (value: string): string => {
  const bytes = hex(new TextEncoder().encode(value));
  return `${word(BigInt(bytes.length / 2))}${bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0")}`;
};

export const commitData = (customer: string, budgetKey: BudgetKey, job: number, agent: string, units: bigint, deadline: number, description: string): string =>
  `0x${SELECTORS.commit}${addressWord(customer)}${budgetKey}${word(BigInt(job))}${addressWord(agent)}${word(units)}${word(BigInt(deadline))}${word(7n * 32n)}${text(description)}`;

export const completeData = (customer: string, budgetKey: BudgetKey, job: number, evidence: string): string =>
  `0x${SELECTORS.complete}${addressWord(customer)}${budgetKey}${word(BigInt(job))}${evidence}`;

const bytesOf = (data: string) => {
  const body = data.slice(2);
  return `${word(BigInt(body.length / 2))}${body.padEnd(Math.ceil(body.length / 64) * 64, "0")}`;
};

export const submitData = (jobId: bigint, deliverable: string, signature = "0x"): string => `0x${SELECTORS.submit}${word(jobId)}${deliverable}${word(3n * 32n)}${bytesOf(signature)}`;

const SUBMIT_TYPES = { Submit: [{ name: "jobId", type: "uint256" }, { name: "deliverable", type: "bytes32" }] };

export const submitTyped = (chainId: number, kernel: string, jobId: bigint, deliverable: string) => ({
  types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], ...SUBMIT_TYPES },
  primaryType: "Submit",
  domain: { name: "AgenticCommerce", version: "1", chainId, verifyingContract: kernel },
  message: { jobId: String(jobId), deliverable: `0x${deliverable}` },
});

const SIGNATURE = /^0x[0-9a-f]{130}$/i;

export const submissionSigner = (typed: ReturnType<typeof submitTyped>, signature: string): string | undefined => {
  if (!SIGNATURE.test(signature)) return undefined;
  try {
    return verifyTypedData(typed.domain, SUBMIT_TYPES, typed.message, signature).toLowerCase();
  } catch {
    return undefined;
  }
};

export const fundingSigner = (typed: ReturnType<typeof fundingTyped>, signature: string): string | undefined => {
  if (!SIGNATURE.test(signature)) return undefined;
  try {
    return verifyTypedData(typed.domain, RECEIVE_TYPES, typed.message, signature).toLowerCase();
  } catch {
    return undefined;
  }
};

export const settleData = (customer: string, budgetKey: BudgetKey, job: number): string => `0x${SELECTORS.settle}${addressWord(customer)}${budgetKey}${word(BigInt(job))}`;

export const refundUncommittedData = (customer: string, budgetKey: BudgetKey): string => `0x${SELECTORS.refundUncommitted}${addressWord(customer)}${budgetKey}`;

export const stopCall = (account: string, budgetKey: BudgetKey): ContractCall => {
  if (!isAddress(account) || !HEX_WORD.test(budgetKey)) throw new Error(`not a client account and budget key: ${account}, ${budgetKey}`);
  return { label: "Stop the budget", to: account, data: `0x${SELECTORS.stop}${budgetKey}`, gas: STOP_GAS };
};

export const booksLogData = (budgetKey: BudgetKey, seq: number, message: string): string => {
  const bytes = hex(new TextEncoder().encode(message));
  return `0x${SELECTORS.log}${budgetKey}${word(BigInt(seq))}${word(3n * 32n)}${word(BigInt(bytes.length / 2))}${bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0")}`;
};

export const budgetsData = (customer: string, budgetKey: BudgetKey): string => `0x${SELECTORS.budgets}${addressWord(customer)}${budgetKey}`;

export interface AccountBudget {
  readonly status: number;
  readonly periodEnd: number;
  readonly uncommitted: bigint;
}

export const accountBudgetOf = (answer: string): AccountBudget | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  return words.length < 7 ? undefined : { status: Number(BigInt(`0x${words[0]}`)), periodEnd: Number(BigInt(`0x${words[1]}`)), uncommitted: BigInt(`0x${words[3]}`) };
};

export const FUNDED = "0x42f714e74dfd5b4c6381a5b2fcd57cee62b8cf60405b37c44c64d73674f55c3b";

export const STOPPED = "0xc167316d53fbdff5ab2c8e45514426acd104c84efb1e239fe4b517ebb32ba88e";

const ACCOUNT_STOPPED = 2;

const eventIn = async (chain: Rpc, account: string, customer: string, budgetKey: BudgetKey, holds: (status: number) => boolean, topic: string, what: string): Promise<string | undefined> => {
  const holdsAt = async (block: string) => holds(accountBudgetOf(await chain.call(account, budgetsData(customer, budgetKey), block))?.status ?? 0);
  const at = (block: bigint) => holdsAt(`0x${block.toString(16)}`);
  if (!(await holdsAt("latest"))) return undefined;
  const tip = BigInt((await chain.block()).number);
  let held = tip;
  let before: bigint | undefined;
  for (let back = 1n; before === undefined && held > 0n; back *= 2n) {
    const block = tip > back ? tip - back : 0n;
    if (await at(block)) held = block;
    else before = block;
  }
  while (before !== undefined && held - before > 1n) {
    const middle = (before + held) / 2n;
    if (await at(middle)) held = middle;
    else before = middle;
  }
  const [event] = before === undefined ? [] : await chain.logs({ address: account, topics: [topic, `0x${budgetKey}`, `0x${addressWord(customer)}`], fromBlock: held, toBlock: held });
  if (event === undefined) throw new Error(`the client account holds this budget ${what} by ${customer}, but its event was not found`);
  return event.transactionHash;
};

const FUNDED_DATA = /^0x([0-9a-f]{64})([0-9a-f]{64})$/;
const CUSTOMER_TOPIC = /^0x0{24}([0-9a-f]{40})$/;
const UNITS_PER_CENT = 10_000n;

// spec/index.md, "Story: Fund a budget"
export const fundingOf = (event: Log): { readonly transaction: string; readonly account: string; readonly funder: string; readonly cents: number; readonly periodEnd: number } | string => {
  const words = FUNDED_DATA.exec(event.data);
  const customer = CUSTOMER_TOPIC.exec(event.topics[2] ?? "");
  if (words === null || customer === null) return "the Funded event is not the client account's";
  const units = BigInt(`0x${words[1]}`);
  if (units % UNITS_PER_CENT !== 0n) return `the amount is not a whole number of cents: ${units} units of USDC`;
  return { transaction: event.transactionHash, account: event.address, funder: `0x${customer[1]}`, cents: Number(units / UNITS_PER_CENT), periodEnd: Number(BigInt(`0x${words[2]}`)) };
};

// spec/index.md, "Story: Fund a budget"
export const fundingIn = (chain: Rpc, account: string, customer: string, budgetKey: BudgetKey): Promise<string | undefined> =>
  eventIn(chain, account, customer, budgetKey, (status) => status !== 0, FUNDED, "funded");

// spec/index.md, "Story: Get back what is not spent"
export const stoppingIn = (chain: Rpc, account: string, customer: string, budgetKey: BudgetKey): Promise<string | undefined> =>
  eventIn(chain, account, customer, budgetKey, (status) => status === ACCOUNT_STOPPED, STOPPED, "stopped");

export const accountSettledOf = (answer: string): boolean | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  if (words.length < 3) return undefined;
  const status = BigInt(`0x${words[1]}`);
  return status === 2n || status === 3n;
};

export const jobsData = (customer: string, budgetKey: BudgetKey, job: number): string => `0x${SELECTORS.jobs}${addressWord(customer)}${budgetKey}${word(BigInt(job))}`;

export const getJobData = (jobId: bigint): string => `0x${SELECTORS.getJob}${word(jobId)}`;

export const jobStatusOf = (answer: string): number | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  return words.length < 9 ? undefined : Number(BigInt(`0x${words[8]}`));
};

export const expiredAtOf = (answer: string): number | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  return words.length < 9 ? undefined : Number(BigInt(`0x${words[7]}`));
};

export interface HeldJob {
  readonly job: number;
  readonly status: number;
  readonly expiredAt: number;
}

export const ACCOUNT_ACTIVE = 1;

export const KERNEL = { open: 0, funded: 1, submitted: 2, completed: 3, rejected: 4, expired: 5 } as const;

const refundsFee = ({ status, expiredAt }: HeldJob, now: number): boolean =>
  status === KERNEL.rejected || status === KERNEL.expired || ((status === KERNEL.funded || status === KERNEL.submitted) && now >= expiredAt);

// spec/index.md, "Nobody has to ask for what is not spent"
export const dueRefunds = (account: string, customer: string, budgetKey: BudgetKey, held: AccountBudget, jobs: readonly HeldJob[], now: number): ContractCall[] => [
  ...(held.status === ACCOUNT_ACTIVE && now > held.periodEnd && held.uncommitted > 0n ? [{ label: "Refund what no job holds", to: account, data: refundUncommittedData(customer, budgetKey), gas: REFUND_GAS }] : []),
  ...jobs
    .filter((job) => refundsFee(job, now))
    .map(({ job }) => ({ label: `Settle job ${job}`, to: account, data: settleData(customer, budgetKey, job), gas: SETTLE_GAS })),
];

interface Decoded {
  readonly fn: Fn;
  readonly words: readonly string[];
}

export const decodeCall = (data: string): Decoded | undefined => {
  const body = data.replace(/^0x/, "").toLowerCase();
  const fn = (Object.keys(SELECTORS) as Fn[]).find((name) => body.startsWith(SELECTORS[name]));
  const rest = body.slice(8);
  if (fn === undefined || rest.length % 64 !== 0 || !/^[0-9a-f]*$/.test(rest)) return undefined;
  return { fn, words: rest.match(/.{64}/g) ?? [] };
};

const ARITY: Partial<Record<Fn, number>> = { refundUncommitted: 2, settle: 3 };

const REFUND_GAS_OF: Partial<Record<Fn, number>> = { refundUncommitted: REFUND_GAS, settle: SETTLE_GAS };

export const refundRefusal = (calls: readonly ContractCall[], account: string, budgetKey: BudgetKey): string | undefined => {
  for (const call of calls) {
    const decoded = decodeCall(call.data);
    const gas = decoded === undefined ? undefined : REFUND_GAS_OF[decoded.fn];
    if (decoded === undefined || gas === undefined) return `${call.label} calls a function other than the client account's refundUncommitted or settle`;
    if (call.to !== account) return `${call.label} calls ${call.to}, not the client account ${account}`;
    if (decoded.words.length !== ARITY[decoded.fn] || decoded.words[1] !== budgetKey) return `${call.label} is not for this budget`;
    if (call.gas !== gas) return `${call.label} asks for ${call.gas} gas, not ${gas}`;
  }
  return undefined;
};

export const evidenceOf = async ({ pullRequest, mergeCommit, mergedAt }: MergeEvidence): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${pullRequest}\n${mergeCommit}\n${mergedAt}`));
  return hex(new Uint8Array(digest));
};

export interface MergeEvidence {
  readonly pullRequest: string;
  readonly mergeCommit: string;
  readonly mergedAt: string;
}

const PULL_REQUEST = /^https:\/\/github\.com\/[A-Za-z0-9._-]{1,39}\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9]\d{0,9}$/;
const COMMIT = /^[0-9a-f]{40}$/;

export const parseEvidence = (value: unknown): MergeEvidence | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const { pullRequest, mergeCommit, mergedAt } = value as Record<string, unknown>;
  if (typeof pullRequest !== "string" || !PULL_REQUEST.test(pullRequest)) return undefined;
  if (typeof mergeCommit !== "string" || !COMMIT.test(mergeCommit)) return undefined;
  if (typeof mergedAt !== "string" || Number.isNaN(Date.parse(mergedAt))) return undefined;
  return { pullRequest, mergeCommit, mergedAt };
};

const WEEK = /-(\d{4})-(\d{2})$/;

export const weekEnd = (budgetId: string): number | undefined => {
  const match = WEEK.exec(budgetId);
  if (match === null) return undefined;
  const [year, week] = [Number(match[1]), Number(match[2])];
  if (week < 1 || week > 53) return undefined;
  const jan4 = Date.UTC(year, 0, 4);
  const mondayOfWeek1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000;
  return (mondayOfWeek1 + week * 7 * 86_400_000) / 1000;
};
