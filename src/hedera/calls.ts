// spec/index.md, "Story: Fund a budget"; spec/index.md, "Story: Pay what is owed"
import { keccak_256 } from "@noble/hashes/sha3.js";

export interface ContractCall {
  readonly label: string;
  readonly contractId: string;
  readonly data: string;
  readonly gas: number;
}

const ENTITY = /^0\.0\.(\d+)$/;
const HEX_WORD = /^[0-9a-f]{64}$/;
const UINT64_MAX = 2n ** 64n - 1n;

export const evmAddress = (entity: string): string | undefined => {
  const match = ENTITY.exec(entity);
  if (match === null) return undefined;
  const num = BigInt(match[1]);
  return num > 2n ** 64n - 1n ? undefined : `0x${num.toString(16).padStart(40, "0")}`;
};

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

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

export const EXPIRY_MARGIN_MS = 5 * 60_000;

export const completable = (now: number, expiresAt: number): boolean => now < expiresAt - EXPIRY_MARGIN_MS;

export interface AccountAt {
  readonly contract: string;
  readonly address: string;
  readonly commerce: string;
}

export interface ClientAccountSettings {
  readonly CLIENT_ACCOUNT_CONTRACT?: string;
  readonly CLIENT_ACCOUNT_ADDRESS?: string;
  readonly COMMERCE_CONTRACT?: string;
  readonly RETIRED_CLIENT_ACCOUNTS?: string;
}

const ENTITY_ID = /^0\.0\.\d+$/;

const isAccountAt = (entry: unknown): entry is AccountAt =>
  typeof entry === "object" && entry !== null && ENTITY_ID.test(String((entry as AccountAt).contract)) && EVM_ADDRESS.test(String((entry as AccountAt).address)) && ENTITY_ID.test(String((entry as AccountAt).commerce));

export const clientAccountsIn = ({ CLIENT_ACCOUNT_CONTRACT, CLIENT_ACCOUNT_ADDRESS, COMMERCE_CONTRACT, RETIRED_CLIENT_ACCOUNTS }: ClientAccountSettings): readonly AccountAt[] => {
  if (!CLIENT_ACCOUNT_CONTRACT || !COMMERCE_CONTRACT) return [];
  const current = { contract: CLIENT_ACCOUNT_CONTRACT, address: CLIENT_ACCOUNT_ADDRESS || evmAddress(CLIENT_ACCOUNT_CONTRACT), commerce: COMMERCE_CONTRACT };
  const retired: unknown = RETIRED_CLIENT_ACCOUNTS ? JSON.parse(RETIRED_CLIENT_ACCOUNTS) : [];
  if (!isAccountAt(current)) throw new Error(`CLIENT_ACCOUNT_CONTRACT, CLIENT_ACCOUNT_ADDRESS or COMMERCE_CONTRACT is malformed: ${JSON.stringify(current)}`);
  if (!Array.isArray(retired) || !retired.every(isAccountAt)) throw new Error("RETIRED_CLIENT_ACCOUNTS is not a list of { contract, address, commerce }");
  return [current, ...retired].map(({ contract, address, commerce }) => ({ contract, address: address.toLowerCase(), commerce }));
};

export type BudgetKey = string;

export interface Funding {
  readonly usdc: string;
  readonly account: string;
  readonly accountAddress?: string;
  readonly budgetKey: BudgetKey;
  readonly units: bigint;
  readonly periodEnd: number;
}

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

export const commitData = (customer: string, budgetKey: BudgetKey, job: number, agent: string, units: bigint, deadline: number, description: string): string =>
  `0x${SELECTORS.commit}${addressWord(customer)}${budgetKey}${word(BigInt(job))}${addressWord(agent)}${word(units)}${word(BigInt(deadline))}${word(7n * 32n)}${text(description)}`;

export const completeData = (customer: string, budgetKey: BudgetKey, job: number, evidence: string): string =>
  `0x${SELECTORS.complete}${addressWord(customer)}${budgetKey}${word(BigInt(job))}${evidence}`;

export const submitData = (jobId: bigint, deliverable: string): string => `0x${SELECTORS.submit}${word(jobId)}${deliverable}${word(3n * 32n)}${word(0n)}`;

export const settleData = (customer: string, budgetKey: BudgetKey, job: number): string => `0x${SELECTORS.settle}${addressWord(customer)}${budgetKey}${word(BigInt(job))}`;

export const refundUncommittedData = (customer: string, budgetKey: BudgetKey): string => `0x${SELECTORS.refundUncommitted}${addressWord(customer)}${budgetKey}`;

export const stopCall = (account: string, budgetKey: BudgetKey): ContractCall => {
  if (evmAddress(account) === undefined || !HEX_WORD.test(budgetKey)) throw new Error(`not a client account and budget key: ${account}, ${budgetKey}`);
  return { label: "Stop the budget", contractId: account, data: `0x${SELECTORS.stop}${budgetKey}`, gas: STOP_GAS };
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
  ...(held.status === ACCOUNT_ACTIVE && now > held.periodEnd && held.uncommitted > 0n ? [{ label: "Refund what no job holds", contractId: account, data: refundUncommittedData(customer, budgetKey), gas: REFUND_GAS }] : []),
  ...jobs
    .filter((job) => refundsFee(job, now))
    .map(({ job }) => ({ label: `Settle job ${job}`, contractId: account, data: settleData(customer, budgetKey, job), gas: SETTLE_GAS })),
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

const ARITY: Partial<Record<Fn, number>> = { approve: 2, fund: 3, refundUncommitted: 2, settle: 3 };

const REFUND_GAS_OF: Partial<Record<Fn, number>> = { refundUncommitted: REFUND_GAS, settle: SETTLE_GAS };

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

export const fundingRefusal = (calls: readonly ContractCall[], expected: Omit<Funding, "periodEnd">, now: number): string | undefined => {
  const spender = spenderOf(expected.account, expected.accountAddress);
  if (calls.length !== 2) return `expected two calls, the approval and the funding, not ${calls.length}`;
  const decodedCalls: { readonly call: ContractCall; readonly decoded: Decoded }[] = [];
  for (const call of calls) {
    const decoded = decodeCall(call.data);
    if (decoded === undefined) return `${call.label} calls a function the Contractor never asks a customer to sign`;
    if (decoded.words.length !== ARITY[decoded.fn]) return `${call.label} does not carry the arguments of ${decoded.fn}`;
    decodedCalls.push({ call, decoded });
  }
  const [approval, funding] = decodedCalls;
  const [approveWords, fundWords] = [approval.decoded.words, funding.decoded.words];
  if (approval.decoded.fn !== "approve" || approval.call.contractId !== expected.usdc) return `the first call must be USDC's approve, not ${approval.decoded.fn} on ${approval.call.contractId}`;
  if (spender === undefined || approveWords[0] !== addressWord(spender)) return `the approval names spender 0x${approveWords[0].slice(24)}, not the client account ${spender}`;
  if (BigInt(`0x${approveWords[1]}`) !== expected.units) return `the approval is for ${BigInt(`0x${approveWords[1]}`)} units, not the ${expected.units} entered`;
  if (funding.decoded.fn !== "fund" || funding.call.contractId !== expected.account) return `the second call must be the client account's fund, not ${funding.decoded.fn} on ${funding.call.contractId}`;
  if (fundWords[0] !== expected.budgetKey.toLowerCase()) return "the funding names another budget";
  if (BigInt(`0x${fundWords[1]}`) !== expected.units) return `the funding is for ${BigInt(`0x${fundWords[1]}`)} units, not the ${expected.units} entered`;
  if (BigInt(`0x${fundWords[2]}`) <= BigInt(now)) return "the funding's period is already over";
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
