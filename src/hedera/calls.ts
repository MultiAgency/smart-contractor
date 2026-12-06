// spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Pay what is owed"
import { keccak_256 } from "@noble/hashes/sha3.js";

/** One contract call on Hedera: the contract's id, its ABI-encoded data as 0x-prefixed hex, and the gas it may use. */
export interface ContractCall {
  readonly label: string;
  readonly contractId: string;
  readonly data: string;
  readonly gas: number;
}

const ENTITY = /^0\.0\.(\d+)$/;
const HEX_WORD = /^[0-9a-f]{64}$/;
const UINT64_MAX = 2n ** 64n - 1n;

/** The long-zero EVM address of a Hedera entity `0.0.n`, lower case, or undefined for anything else. */
export const evmAddress = (entity: string): string | undefined => {
  const match = ENTITY.exec(entity);
  if (match === null) return undefined;
  const num = BigInt(match[1]);
  return num > 2n ** 64n - 1n ? undefined : `0x${num.toString(16).padStart(40, "0")}`;
};

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The address the client account approves as spender: its EVM address when given, else its long-zero address. */
const spenderOf = (account: string, accountAddress: string | undefined): string | undefined =>
  accountAddress !== undefined && accountAddress !== "" ? (EVM_ADDRESS.test(accountAddress) ? accountAddress.toLowerCase() : undefined) : evmAddress(account);

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const selector = (signature: string) => hex(keccak_256(new TextEncoder().encode(signature))).slice(0, 8);
const word = (value: bigint) => value.toString(16).padStart(64, "0");
const addressWord = (address: string) => address.slice(2).toLowerCase().padStart(64, "0");

export const SELECTORS = {
  approve: selector("approve(address,uint256)"),
  fund: selector("fund(bytes32,uint64,uint64)"),
  commit: selector("commit(address,bytes32,uint32,address,uint64,uint64,string)"),
  complete: selector("complete(address,bytes32,uint32,bytes32)"),
  submit: selector("submit(uint256,bytes32,bytes)"),
  settle: selector("settle(address,bytes32,uint32)"),
  refundUncommitted: selector("refundUncommitted(address,bytes32)"),
  stop: selector("stop(bytes32)"),
  budgets: selector("budgets(address,bytes32)"),
  jobs: selector("jobs(address,bytes32,uint32)"),
  getJob: selector("getJob(uint256)"),
} as const;

type Fn = keyof typeof SELECTORS;

const FUNDING_GAS = { approve: 800_000, fund: 300_000 } as const;
export const COMMIT_GAS = 600_000;
export const COMPLETE_GAS = 150_000;
export const SUBMIT_GAS = 60_000;
export const SETTLE_GAS = 200_000;
export const REFUND_GAS = 200_000;
export const STOP_GAS = 200_000;

/** How far from an ERC-8183 job's expiry the Contractor keeps clear: longer than a signed call stays valid, 180 seconds, and than any clock skew. */
export const EXPIRY_MARGIN_MS = 5 * 60_000;

/** Whether the Contractor may still sign a job's `complete`: only while even a call signed now could not land after it expires, which the kernel would refuse once the job has expired. */
export const completable = (now: number, expiresAt: number): boolean => now < expiresAt - EXPIRY_MARGIN_MS;

/** A client account and the ERC-8183 kernel its jobs run on: their contract ids, and the account's EVM address, which Hedera names it by as a spender and in views. */
export interface AccountAt {
  readonly contract: string;
  readonly address: string;
  readonly commerce: string;
}

/** The settings that name the client accounts: the current one, which new budgets fund, its kernel, and the retired ones as JSON. */
export interface ClientAccountSettings {
  readonly CLIENT_ACCOUNT_CONTRACT?: string;
  readonly CLIENT_ACCOUNT_ADDRESS?: string;
  readonly COMMERCE_CONTRACT?: string;
  /** `[{ "contract": "0.0.x", "address": "0x…", "commerce": "0.0.y" }, …]`: client accounts no budget funds any more, which still settle and refund the budgets they hold. */
  readonly RETIRED_CLIENT_ACCOUNTS?: string;
}

const ENTITY_ID = /^0\.0\.\d+$/;

const isAccountAt = (entry: unknown): entry is AccountAt =>
  typeof entry === "object" && entry !== null && ENTITY_ID.test(String((entry as AccountAt).contract)) && EVM_ADDRESS.test(String((entry as AccountAt).address)) && ENTITY_ID.test(String((entry as AccountAt).commerce));

/** The client accounts configured, the current one first; empty where `CLIENT_ACCOUNT_CONTRACT` or `COMMERCE_CONTRACT` is not set. Throws on a malformed setting, so a misconfigured Worker never starts. */
export const clientAccountsIn = ({ CLIENT_ACCOUNT_CONTRACT, CLIENT_ACCOUNT_ADDRESS, COMMERCE_CONTRACT, RETIRED_CLIENT_ACCOUNTS }: ClientAccountSettings): readonly AccountAt[] => {
  if (!CLIENT_ACCOUNT_CONTRACT || !COMMERCE_CONTRACT) return [];
  const current = { contract: CLIENT_ACCOUNT_CONTRACT, address: CLIENT_ACCOUNT_ADDRESS || evmAddress(CLIENT_ACCOUNT_CONTRACT), commerce: COMMERCE_CONTRACT };
  const retired: unknown = RETIRED_CLIENT_ACCOUNTS ? JSON.parse(RETIRED_CLIENT_ACCOUNTS) : [];
  if (!isAccountAt(current)) throw new Error(`CLIENT_ACCOUNT_CONTRACT, CLIENT_ACCOUNT_ADDRESS or COMMERCE_CONTRACT is malformed: ${JSON.stringify(current)}`);
  if (!Array.isArray(retired) || !retired.every(isAccountAt)) throw new Error("RETIRED_CLIENT_ACCOUNTS is not a list of { contract, address, commerce }");
  return [current, ...retired].map(({ contract, address, commerce }) => ({ contract, address: address.toLowerCase(), commerce }));
};

/** A budget's key in the client account, its hash, as 64 hex digits with no prefix. */
export type BudgetKey = string;

/** What funding a budget takes: USDC's and the client account's ids (and the client account's EVM address when it was created through the EVM, as Hedera names it as a spender only by that address), the budget's key, the amount in USDC units, and when the period ends, in seconds since the epoch. */
export interface Funding {
  readonly usdc: string;
  readonly account: string;
  readonly accountAddress?: string;
  readonly budgetKey: BudgetKey;
  readonly units: bigint;
  readonly periodEnd: number;
}

/** The two calls the customer signs, in order, to fund a budget: USDC's approval of the client account for the amount, then the client account's `fund`. */
export const fundingCalls = ({ usdc, account, accountAddress, budgetKey, units, periodEnd }: Funding): readonly ContractCall[] => {
  const spender = spenderOf(account, accountAddress);
  if (spender === undefined || evmAddress(usdc) === undefined) throw new Error(`not Hedera entities: ${usdc}, ${account}`);
  if (!HEX_WORD.test(budgetKey) || units <= 0n || units > UINT64_MAX) throw new Error("a budget key of 32 bytes and an amount within uint64");
  return [
    { label: "Approve USDC", contractId: usdc, data: `0x${SELECTORS.approve}${addressWord(spender)}${word(units)}`, gas: FUNDING_GAS.approve },
    { label: "Fund the budget", contractId: account, data: `0x${SELECTORS.fund}${budgetKey}${word(units)}${word(BigInt(periodEnd))}`, gas: FUNDING_GAS.fund },
  ];
};

const text = (value: string): string => {
  const bytes = hex(new TextEncoder().encode(value));
  return `${word(BigInt(bytes.length / 2))}${bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0")}`;
};

/** The client account's `commit` of a job on the customer's budget, opening its ERC-8183 job: the customer's and the agent's EVM addresses, the fee in USDC units, the deadline in seconds since the epoch, and the job's description. */
export const commitData = (customer: string, budgetKey: BudgetKey, job: number, agent: string, units: bigint, deadline: number, description: string): string =>
  `0x${SELECTORS.commit}${addressWord(customer)}${budgetKey}${word(BigInt(job))}${addressWord(agent)}${word(units)}${word(BigInt(deadline))}${word(7n * 32n)}${text(description)}`;

/** The client account's `complete` of a job on the customer's budget, as the evaluator of its ERC-8183 job, its reason the hash of the evidence that it merged: the kernel pays the agent and the account books the fee released. */
export const completeData = (customer: string, budgetKey: BudgetKey, job: number, evidence: string): string =>
  `0x${SELECTORS.complete}${addressWord(customer)}${budgetKey}${word(BigInt(job))}${evidence}`;

/** The ERC-8183 kernel's `submit` of a job by its agent, its deliverable the HMAC of the pull request's link under its budget's key. */
export const submitData = (jobId: bigint, deliverable: string): string => `0x${SELECTORS.submit}${word(jobId)}${deliverable}${word(3n * 32n)}${word(0n)}`;

/** The client account's `settle` of a job on the customer's budget, booking its paid fee as released or returning its refunded fee to the customer. */
export const settleData = (customer: string, budgetKey: BudgetKey, job: number): string => `0x${SELECTORS.settle}${addressWord(customer)}${budgetKey}${word(BigInt(job))}`;

/** The client account's `refundUncommitted` of the customer's budget whose period is over, returning what no job holds to the customer. */
export const refundUncommittedData = (customer: string, budgetKey: BudgetKey): string => `0x${SELECTORS.refundUncommitted}${addressWord(customer)}${budgetKey}`;

/** The call the customer signs from the account that funded the budget keyed `budgetKey` to stop it: the client account refunds what is uncommitted to them in the same transaction. */
export const stopCall = (account: string, budgetKey: BudgetKey): ContractCall => {
  if (evmAddress(account) === undefined || !HEX_WORD.test(budgetKey)) throw new Error(`not a client account and budget key: ${account}, ${budgetKey}`);
  return { label: "Stop the budget", contractId: account, data: `0x${SELECTORS.stop}${budgetKey}`, gas: STOP_GAS };
};

/** The client account's `budgets` view of the customer's budget, whose first word is its status. */
export const budgetsData = (customer: string, budgetKey: BudgetKey): string => `0x${SELECTORS.budgets}${addressWord(customer)}${budgetKey}`;

/** A budget as the client account holds it: its status (1 Active), when its period ends, in seconds since the epoch, and what no job holds, in USDC units. */
export interface AccountBudget {
  readonly status: number;
  readonly periodEnd: number;
  readonly uncommitted: bigint;
}

/** The budget the client account's `budgets` answered: its status, period end and uncommitted amount are the first, second and fourth words. */
export const accountBudgetOf = (answer: string): AccountBudget | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  return words.length < 7 ? undefined : { status: Number(BigInt(`0x${words[0]}`)), periodEnd: Number(BigInt(`0x${words[1]}`)), uncommitted: BigInt(`0x${words[3]}`) };
};

/** Whether the client account has settled a job, from its `jobs` answer: its own status, the second word, is 2 Released or 3 Refunded. */
export const accountSettledOf = (answer: string): boolean | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  if (words.length < 3) return undefined;
  const status = BigInt(`0x${words[1]}`);
  return status === 2n || status === 3n;
};

/** The client account's `jobs` view of a job on the customer's budget, whose first word is its ERC-8183 job id. */
export const jobsData = (customer: string, budgetKey: BudgetKey, job: number): string => `0x${SELECTORS.jobs}${addressWord(customer)}${budgetKey}${word(BigInt(job))}`;

/** The ERC-8183 kernel's `getJob` view. */
export const getJobData = (jobId: bigint): string => `0x${SELECTORS.getJob}${word(jobId)}`;

/** The ERC-8183 status `getJob` answered, from the struct's eighth field: 0 Open, 1 Funded, 2 Submitted, 3 Completed, 4 Rejected, 5 Expired. */
export const jobStatusOf = (answer: string): number | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  return words.length < 9 ? undefined : Number(BigInt(`0x${words[8]}`));
};

/** When an ERC-8183 job expires, in seconds since the epoch, from the struct's seventh field of `getJob`'s answer. */
export const expiredAtOf = (answer: string): number | undefined => {
  const words = answer.replace(/^0x/, "").match(/.{64}/g) ?? [];
  return words.length < 9 ? undefined : Number(BigInt(`0x${words[7]}`));
};

/** A build job the client account holds committed, with its ERC-8183 job's status and when that job expires, in seconds since the epoch. */
export interface HeldJob {
  readonly job: number;
  readonly status: number;
  readonly expiredAt: number;
}

/** The client account's status of an active budget. */
export const ACCOUNT_ACTIVE = 1;

/** The ERC-8183 statuses of a job, as the kernel's `JobStatus` numbers them. */
export const KERNEL = { open: 0, funded: 1, submitted: 2, completed: 3, rejected: 4, expired: 5 } as const;

/** Whether the client account's `settle` of a job pays its fee back to the customer at `now`: its ERC-8183 job was rejected or expired, or is past its expiry while still open to work. */
const refundsFee = ({ status, expiredAt }: HeldJob, now: number): boolean =>
  status === KERNEL.rejected || status === KERNEL.expired || ((status === KERNEL.funded || status === KERNEL.submitted) && now >= expiredAt);

// spec/index.md, "Nobody has to ask for what is not spent"
/**
 * The calls anyone may make on the client account at `now`, in seconds since the epoch, to settle what it owes the customer:
 * `refundUncommitted` once the period is over and something is uncommitted, and `settle` of each committed job whose fee
 * it would pay back. The client account pays only the customer.
 */
export const dueRefunds = (account: string, customer: string, budgetKey: BudgetKey, held: AccountBudget, jobs: readonly HeldJob[], now: number): ContractCall[] => [
  ...(held.status === ACCOUNT_ACTIVE && now > held.periodEnd && held.uncommitted > 0n ? [{ label: "Refund what no job holds", contractId: account, data: refundUncommittedData(customer, budgetKey), gas: REFUND_GAS }] : []),
  ...jobs
    .filter((job) => refundsFee(job, now))
    .map(({ job }) => ({ label: `Settle job ${job}`, contractId: account, data: settleData(customer, budgetKey, job), gas: SETTLE_GAS })),
];

/** A call's function and its 32-byte arguments, as hex words, when its selector is one the Contractor makes and its data is whole words. */
export const decodeCall = (data: string): { readonly fn: Fn; readonly words: readonly string[] } | undefined => {
  const body = data.replace(/^0x/, "").toLowerCase();
  const fn = (Object.keys(SELECTORS) as Fn[]).find((name) => body.startsWith(SELECTORS[name]));
  const rest = body.slice(8);
  if (fn === undefined || rest.length % 64 !== 0 || !/^[0-9a-f]*$/.test(rest)) return undefined;
  return { fn, words: rest.match(/.{64}/g) ?? [] };
};

const ARITY: Partial<Record<Fn, number>> = { approve: 2, fund: 3, refundUncommitted: 2, settle: 3 };

const REFUND_GAS_OF: Partial<Record<Fn, number>> = { refundUncommitted: REFUND_GAS, settle: SETTLE_GAS };

/**
 * Why the page must not have the wallet sign the calls it was handed to pay a budget back, or undefined when each is
 * the client account's own `refundUncommitted` or `settle` of the budget keyed `budgetKey`, at the gas the Contractor sets for it.
 */
export const refundRefusal = (calls: readonly ContractCall[], account: string, budgetKey: BudgetKey): string | undefined => {
  for (const call of calls) {
    const decoded = decodeCall(call.data);
    const gas = decoded === undefined ? undefined : REFUND_GAS_OF[decoded.fn];
    if (decoded === undefined || gas === undefined) return `${call.label} calls a function other than the client account's refundUncommitted or settle`;
    if (call.contractId !== account) return `${call.label} calls ${call.contractId}, not the client account ${account}`;
    if (decoded.words.length !== ARITY[decoded.fn] || decoded.words[1] !== budgetKey) return `${call.label} is not for this budget`;
    if (call.gas !== gas) return `${call.label} asks for ${call.gas} gas, not ${gas}`;
  }
  return undefined;
};

/**
 * Why the page must not have the wallet sign the calls it was handed to fund a budget, or undefined when they are
 * exactly USDC's `approve(account, amount)` and then the client account's `fund(budgetKey, amount, …)` for a period not yet over.
 */
export const fundingRefusal = (calls: readonly ContractCall[], expected: Omit<Funding, "periodEnd">, now: number): string | undefined => {
  const spender = spenderOf(expected.account, expected.accountAddress);
  if (calls.length !== 2) return `expected two calls, the approval and the funding, not ${calls.length}`;
  const [approval, funding] = calls.map((call) => ({ call, decoded: decodeCall(call.data) }));
  for (const { call, decoded } of [approval, funding]) {
    if (decoded === undefined) return `${call.label} calls a function the Contractor never asks a customer to sign`;
    if (decoded.words.length !== ARITY[decoded.fn]) return `${call.label} does not carry the arguments of ${decoded.fn}`;
  }
  const [approveWords, fundWords] = [approval.decoded!.words, funding.decoded!.words];
  if (approval.decoded!.fn !== "approve" || approval.call.contractId !== expected.usdc) return `the first call must be USDC's approve, not ${approval.decoded!.fn} on ${approval.call.contractId}`;
  if (spender === undefined || approveWords[0] !== addressWord(spender)) return `the approval names spender 0x${approveWords[0].slice(24)}, not the client account ${spender}`;
  if (BigInt(`0x${approveWords[1]}`) !== expected.units) return `the approval is for ${BigInt(`0x${approveWords[1]}`)} units, not the ${expected.units} entered`;
  if (funding.decoded!.fn !== "fund" || funding.call.contractId !== expected.account) return `the second call must be the client account's fund, not ${funding.decoded!.fn} on ${funding.call.contractId}`;
  if (fundWords[0] !== expected.budgetKey.toLowerCase()) return "the funding names another budget";
  if (BigInt(`0x${fundWords[1]}`) !== expected.units) return `the funding is for ${BigInt(`0x${fundWords[1]}`)} units, not the ${expected.units} entered`;
  if (BigInt(`0x${fundWords[2]}`) <= BigInt(now)) return "the funding's period is already over";
  return undefined;
};

/** The SHA-256 of a merge, as 64 hex digits: of its pull request's link, its merge commit and when it merged, one to a line. */
export const evidenceOf = async ({ pullRequest, mergeCommit, mergedAt }: MergeEvidence): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${pullRequest}\n${mergeCommit}\n${mergedAt}`));
  return hex(new Uint8Array(digest));
};

/** What proves a job merged, kept in the budget's own log and never on-chain: its pull request's link, merge commit and merge time. */
export interface MergeEvidence {
  readonly pullRequest: string;
  readonly mergeCommit: string;
  readonly mergedAt: string;
}

const PULL_REQUEST = /^https:\/\/github\.com\/[A-Za-z0-9._-]{1,39}\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9]\d{0,9}$/;
const COMMIT = /^[0-9a-f]{40}$/;

/** A merge's evidence, when what was sent is one: a GitHub pull request's link, a full commit SHA and an ISO 8601 time. */
export const parseEvidence = (value: unknown): MergeEvidence | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const { pullRequest, mergeCommit, mergedAt } = value as Record<string, unknown>;
  if (typeof pullRequest !== "string" || !PULL_REQUEST.test(pullRequest)) return undefined;
  if (typeof mergeCommit !== "string" || !COMMIT.test(mergeCommit)) return undefined;
  if (typeof mergedAt !== "string" || Number.isNaN(Date.parse(mergedAt))) return undefined;
  return { pullRequest, mergeCommit, mergedAt };
};

const WEEK = /-(\d{4})-(\d{2})$/;

/** When the ISO week a budget's id ends with is over, in seconds since the epoch: the Monday after it, 00:00 UTC. */
export const weekEnd = (budgetId: string): number | undefined => {
  const match = WEEK.exec(budgetId);
  if (match === null) return undefined;
  const [year, week] = [Number(match[1]), Number(match[2])];
  if (week < 1 || week > 53) return undefined;
  const jan4 = Date.UTC(year, 0, 4);
  const mondayOfWeek1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000;
  return (mondayOfWeek1 + week * 7 * 86_400_000) / 1000;
};
