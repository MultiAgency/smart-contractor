import { readFileSync } from "node:fs";
import { createBlock } from "@ethereumjs/block";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM } from "@ethereumjs/evm";
import { bytesToHex, createAddressFromString, hexToBytes } from "@ethereumjs/util";
import { AbiCoder, Interface, getAddress, sha256, toUtf8Bytes } from "ethers";
import { describe, expect, it } from "vitest";
import { compile } from "../src/chain/solidity.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const compiled = compile({
  "ClientAccount.sol": source("../contracts/ClientAccount.sol"),
  "AgenticCommerce.sol": source("../contracts/AgenticCommerce.sol"),
  "TestUsdc.sol": source("fixtures/TestUsdc.sol"),
  "Books.sol": source("../contracts/Books.sol"),
});
const accountAbi = new Interface(compiled.ClientAccount.abi as never);
const commerceAbi = new Interface(compiled.AgenticCommerce.abi as never);
const usdcAbi = new Interface(compiled.TestUsdc.abi as never);
const booksAbi = new Interface(compiled.Books.abi as never);

const day = 86_400;
const GRACE_SECONDS = 3 * day;
const usdc = (amount: number) => BigInt(Math.round(amount * 1_000_000));
const caps = { perJob: usdc(100), perDay: usdc(250) };
const zero = "0x" + "00".repeat(20);
const people = { deployer: "0x" + "d0".repeat(20), contractor: "0x" + "c0".repeat(20), owner: "0x" + "0e".repeat(20), next: "0x" + "ee".repeat(20), ana: "0x" + "a1".repeat(20), bob: "0x" + "b2".repeat(20), eve: "0x" + "e5".repeat(20), ben: "0x" + "be".repeat(20), cat: "0x" + "ca".repeat(20) };
type Person = keyof typeof people;
const budgetOf = (id: string) => sha256(toUtf8Bytes(id));
const deliverable = sha256(toUtf8Bytes("https://github.com/o/r/pull/1 abc123"));
const evidence = sha256(toUtf8Bytes("https://github.com/o/r/pull/1 abc123 2026-12-05T12:00:00Z"));
const issue = "https://github.com/o/r/issues/7";
const week = 7 * day;
const mondayAfter = (t: number) => t - ((t - 4 * day) % week) + week;

interface Event {
  readonly contract: "account" | "commerce";
  readonly name: string;
  readonly args: Record<string, unknown>;
}

type Outcome = { readonly ok: true; readonly result: readonly unknown[]; readonly events: readonly Event[] } | { readonly ok: false; readonly error: string };

const errorName = (answer: string) => accountAbi.parseError(answer)?.name ?? commerceAbi.parseError(answer)?.name ?? `reverted ${answer}`;

const world = async (config: { perJob?: bigint; perDay?: bigint } = {}) => {
  const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
  const evm = await createEVM({ common });
  let now = mondayAfter(1_800_000_000) + 3600;
  const block = () => createBlock({ header: { timestamp: BigInt(now), number: 1n, gasLimit: 30_000_000n } }, { common });
  const run = async (from: string, to: string | undefined, data: string) =>
    evm.runCall({ caller: createAddressFromString(from), to: to === undefined ? undefined : createAddressFromString(to), data: hexToBytes(data as `0x${string}`), gasLimit: 10_000_000n, block: block() });
  const deploy = async (from: string, bytecode: string, encodedArgs = "0x") => {
    const result = await run(from, undefined, bytecode + encodedArgs.slice(2));
    if (result.execResult.exceptionError !== undefined || result.createdAddress === undefined) return undefined;
    return getAddress(result.createdAddress.toString());
  };
  const coder = AbiCoder.defaultAbiCoder();
  const token = await deploy(people.deployer, compiled.TestUsdc.bytecode);
  if (token === undefined) throw new Error("TestUsdc did not deploy");
  const commerce = await deploy(people.deployer, compiled.AgenticCommerce.bytecode, coder.encode(["address"], [token]));
  if (commerce === undefined) throw new Error("AgenticCommerce did not deploy");
  const accountArgs = [token, people.contractor, people.owner, commerce, config.perJob ?? caps.perJob, config.perDay ?? caps.perDay];
  const account = await deploy(people.contractor, compiled.ClientAccount.bytecode, coder.encode(["address", "address", "address", "address", "uint64", "uint64"], accountArgs));
  if (account === undefined) throw new Error("ClientAccount did not deploy");

  const send = async (abi: Interface, to: string, as: string, method: string, values: readonly unknown[]): Promise<Outcome> => {
    const result = await run(as in people ? people[as as Person] : as, to, abi.encodeFunctionData(method, values));
    const answer = bytesToHex(result.execResult.returnValue);
    if (result.execResult.exceptionError !== undefined) return { ok: false, error: errorName(answer) };
    const events = (result.execResult.logs ?? []).flatMap(([address, topics, data]): Event[] => {
      const from = getAddress(bytesToHex(address));
      const [contract, parser] = from === account ? (["account", accountAbi] as const) : from === commerce ? (["commerce", commerceAbi] as const) : [undefined, undefined];
      const log = parser?.parseLog({ topics: topics.map(bytesToHex), data: bytesToHex(data) });
      return contract === undefined || log == null ? [] : [{ contract, name: log.name, args: Object.fromEntries(log.fragment.inputs.map((input, i) => [input.name, log.args[i]])) }];
    });
    return { ok: true, result: [...abi.decodeFunctionResult(method, answer)], events };
  };
  const view = async (abi: Interface, to: string, method: string, values: readonly unknown[] = []) => {
    const outcome = await send(abi, to, "deployer", method, values);
    if (!outcome.ok) throw new Error(`${method} reverted: ${outcome.error}`);
    return outcome.result;
  };

  const balance = async (who: Person | "account" | "commerce") =>
    (await view(usdcAbi, token, "balanceOf", [who === "account" ? account : who === "commerce" ? commerce : people[who]]))[0] as bigint;
  const call = (as: Person, method: string, ...values: unknown[]) => send(accountAbi, account, as, method, values);
  const acp = (as: string, method: string, ...values: unknown[]) => send(commerceAbi, commerce, as, method, values);
  const budget = async (customer: Person, id: string) => {
    const [status, periodEnd, funded, uncommitted, committed, released, refunded] = await view(accountAbi, account, "budgets", [people[customer], budgetOf(id)]);
    return { status: Number(status), periodEnd, funded, uncommitted, committed, released, refunded } as {
      status: number; periodEnd: bigint; funded: bigint; uncommitted: bigint; committed: bigint; released: bigint; refunded: bigint;
    };
  };
  const job = async (customer: Person, id: string, number: number) => {
    const [jobId, status, fee] = await view(accountAbi, account, "jobs", [people[customer], budgetOf(id), number]);
    return { jobId: jobId as bigint, status: Number(status), fee: fee as bigint };
  };
  const onChain = async (jobId: bigint) => {
    const [found] = await view(commerceAbi, commerce, "getJob", [jobId]);
    const j = found as { id: bigint; client: string; provider: string; evaluator: string; description: string; budget: bigint; expiredAt: bigint; status: bigint; hook: string };
    return { id: j.id, client: j.client, provider: j.provider, evaluator: j.evaluator, description: j.description, budget: j.budget, expiredAt: j.expiredAt, status: Number(j.status), hook: j.hook };
  };
  const jobIdOf = async (customer: Person, id: string, number: number) => (await job(customer, id, number)).jobId;

  return {
    account,
    commerce,
    token,
    deploy,
    get now() {
      return now;
    },
    get weekEnd() {
      return mondayAfter(now);
    },
    advance: (seconds: number) => {
      now += seconds;
    },
    call,
    acp,
    balance,
    budget,
    job,
    onChain,
    usdc: (as: string, method: string, ...values: unknown[]) => send(usdcAbi, token, as, method, values),
    fund: async (as: Person, id: string, amount: bigint, periodEnd: number) => {
      await send(usdcAbi, token, as, "mint", [people[as], amount]);
      await send(usdcAbi, token, as, "approve", [account, amount]);
      return call(as, "fund", budgetOf(id), amount, periodEnd);
    },
    commit: (customer: Person, id: string, number: number, agent: Person, fee: bigint, deadline: number, as: Person = "contractor") =>
      call(as, "commit", people[customer], budgetOf(id), number, people[agent], fee, deadline, issue),
    submit: async (customer: Person, id: string, number: number, as: Person = "ben") => acp(as, "submit", await jobIdOf(customer, id, number), deliverable, "0x"),
    complete: (customer: Person, id: string, number: number, as: Person = "contractor") => call(as, "complete", people[customer], budgetOf(id), number, evidence),
    reject: (customer: Person, id: string, number: number, as: Person = "contractor") => call(as, "reject", people[customer], budgetOf(id), number, evidence),
    settle: (customer: Person, id: string, number: number, as: Person = "eve") => call(as, "settle", people[customer], budgetOf(id), number),
  };
};

type World = Awaited<ReturnType<typeof world>>;
const Status = { Unfunded: 0, Active: 1, Stopped: 2, Closed: 3, Ended: 4 } as const;
const JobStatus = { Unhired: 0, Committed: 1, Released: 2, Refunded: 3 } as const;
const Acp = { Open: 0, Funded: 1, Submitted: 2, Completed: 3, Rejected: 4, Expired: 5 } as const;
const refused = (error: string) => ({ ok: false, error });
const id = "multiagency-smart-contractor-2026-49";

const conserved = async (w: World, budgets: readonly (readonly [Person, string])[], agents: readonly Person[] = ["ben"]) => {
  const books = await Promise.all(budgets.map(([customer, each]) => w.budget(customer, each)));
  for (const b of books) expect(b.funded).toBe(b.released + b.refunded + b.committed + b.uncommitted);
  const held = (await w.balance("account")) + (await w.balance("commerce"));
  let paid = 0n;
  for (const agent of agents) paid += await w.balance(agent);
  expect(held + paid).toBe(books.reduce((sum, b) => sum + b.funded - b.refunded, 0n));
  expect(paid >= books.reduce((sum, b) => sum + b.released, 0n)).toBe(true);
};

const funded = async (amount = usdc(300)) => {
  const w = await world();
  const periodEnd = w.weekEnd;
  expect(await w.fund("ana", id, amount, periodEnd)).toMatchObject({ ok: true });
  return { w, periodEnd };
};

describe('The job kernel follows ERC-8183 (spec/index.md, "Story: Trust the money")', () => {
  it("runs a job from Open to Funded to Submitted to Completed, paying the provider once, with the standard's events", async () => {
    const w = await world();
    const expiredAt = w.now + day;
    const created = await w.acp("ana", "createJob", zero, people.contractor, expiredAt, issue, zero);
    expect(created).toMatchObject({ ok: true, result: [1n], events: [{ contract: "commerce", name: "JobCreated", args: { jobId: 1n, client: getAddress(people.ana), provider: zero, evaluator: getAddress(people.contractor), expiredAt: BigInt(expiredAt) } }] });
    expect(await w.acp("ana", "fund", 1n, 0n, "0x")).toEqual(refused("ZeroBudget"));
    expect(await w.acp("ben", "setProvider", 1n, people.ben, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.acp("ana", "setProvider", 1n, zero, "0x")).toEqual(refused("NoProvider"));
    expect(await w.acp("ana", "setBudget", 1n, usdc(40), "0x")).toMatchObject({ ok: true, events: [{ name: "BudgetSet", args: { jobId: 1n, amount: usdc(40) } }] });
    expect(await w.acp("ana", "fund", 1n, usdc(40), "0x")).toEqual(refused("NoProvider"));
    expect(await w.acp("ana", "setProvider", 1n, people.ben, "0x")).toMatchObject({ ok: true, events: [{ name: "ProviderSet", args: { jobId: 1n, provider: getAddress(people.ben) } }] });
    expect(await w.acp("ana", "setProvider", 1n, people.cat, "0x")).toEqual(refused("ProviderAlreadySet"));
    expect(await w.acp("ben", "setBudget", 1n, usdc(50), "0x")).toMatchObject({ ok: true });
    expect(await w.acp("eve", "setBudget", 1n, usdc(1), "0x")).toEqual(refused("Unauthorized"));
    await w.usdc("ana", "mint", people.ana, usdc(50));
    await w.usdc("ana", "approve", w.commerce, usdc(50));
    expect(await w.acp("ana", "fund", 1n, usdc(40), "0x")).toEqual(refused("BudgetMismatch"));
    expect(await w.acp("ben", "fund", 1n, usdc(50), "0x")).toEqual(refused("Unauthorized"));
    expect(await w.acp("ana", "fund", 1n, usdc(50), "0x")).toMatchObject({ ok: true, events: [{ name: "JobFunded", args: { jobId: 1n, client: getAddress(people.ana), amount: usdc(50) } }] });
    expect(await w.acp("ana", "setBudget", 1n, usdc(1), "0x")).toEqual(refused("WrongStatus"));
    expect(await w.acp("contractor", "complete", 1n, evidence, "0x")).toEqual(refused("WrongStatus"));
    expect(await w.acp("ana", "submit", 1n, deliverable, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.acp("ben", "submit", 1n, deliverable, "0x")).toMatchObject({ ok: true, events: [{ name: "JobSubmitted", args: { jobId: 1n, provider: getAddress(people.ben), deliverable } }] });
    expect(await w.acp("ana", "complete", 1n, evidence, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.acp("contractor", "complete", 1n, evidence, "0x")).toMatchObject({
      ok: true,
      events: [{ name: "JobCompleted", args: { jobId: 1n, evaluator: getAddress(people.contractor), reason: evidence } }, { name: "PaymentReleased", args: { jobId: 1n, provider: getAddress(people.ben), amount: usdc(50) } }],
    });
    expect(await w.acp("contractor", "complete", 1n, evidence, "0x")).toEqual(refused("WrongStatus"));
    expect(await w.acp("contractor", "reject", 1n, evidence, "0x")).toEqual(refused("WrongStatus"));
    expect(await w.acp("eve", "claimRefund", 1n)).toEqual(refused("WrongStatus"));
    expect([await w.balance("ben"), await w.balance("commerce")]).toEqual([usdc(50), 0n]);
    expect(await w.onChain(1n)).toMatchObject({ id: 1n, status: Acp.Completed, budget: usdc(50), description: issue });
  });

  it("creates a job only with an evaluator, an expiry in the future and no hook, and numbers jobs from one", async () => {
    const w = await world();
    expect(await w.acp("ana", "createJob", people.ben, zero, w.now + day, issue, zero)).toEqual(refused("NoEvaluator"));
    expect(await w.acp("ana", "createJob", people.ben, people.contractor, w.now, issue, zero)).toEqual(refused("ExpiryNotInFuture"));
    expect(await w.acp("ana", "createJob", people.ben, people.contractor, w.now + day, issue, people.eve)).toEqual(refused("HooksUnsupported"));
    expect(await w.acp("ana", "createJob", people.ben, people.contractor, w.now + day, issue, zero)).toMatchObject({ ok: true, result: [1n] });
    expect(await w.acp("bob", "createJob", people.ben, people.contractor, w.now + day, issue, zero)).toMatchObject({ ok: true, result: [2n] });
    expect(await w.acp("eve", "getJob", 3n)).toEqual(refused("NoSuchJob"));
  });

  it("lets the client reject an open job, the evaluator reject a funded or submitted one with a refund to the client, and anyone claim a refund once it expires", async () => {
    const w = await world();
    const open = async (as: Person, expiredAt: number) => {
      const made = await w.acp(as, "createJob", people.ben, people.contractor, expiredAt, issue, zero);
      if (!made.ok) throw new Error(made.error);
      const jobId = made.result[0] as bigint;
      await w.acp(as, "setBudget", jobId, usdc(10), "0x");
      return jobId;
    };
    const fundIt = async (as: Person, jobId: bigint) => {
      await w.usdc(as, "mint", people[as], usdc(10));
      await w.usdc(as, "approve", w.commerce, usdc(10));
      return w.acp(as, "fund", jobId, usdc(10), "0x");
    };
    const first = await open("ana", w.now + day);
    expect(await w.acp("contractor", "reject", first, evidence, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.acp("ana", "reject", first, evidence, "0x")).toMatchObject({ ok: true, events: [{ name: "JobRejected", args: { rejector: getAddress(people.ana) } }] });
    expect(await fundIt("ana", first)).toEqual(refused("WrongStatus"));

    const second = await open("ana", w.now + day);
    await fundIt("ana", second);
    expect(await w.acp("ana", "reject", second, evidence, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.acp("contractor", "reject", second, evidence, "0x")).toMatchObject({ ok: true, events: [{ name: "JobRejected" }, { name: "Refunded", args: { jobId: second, client: getAddress(people.ana), amount: usdc(10) } }] });
    expect(await w.balance("ana")).toBe(usdc(20));

    const third = await open("bob", w.now + day);
    await fundIt("bob", third);
    await w.acp("ben", "submit", third, deliverable, "0x");
    expect(await w.acp("eve", "claimRefund", third)).toEqual(refused("NotExpired"));
    w.advance(day);
    expect(await w.acp("eve", "claimRefund", third)).toMatchObject({ ok: true, events: [{ name: "JobExpired", args: { jobId: third } }, { name: "Refunded", args: { client: getAddress(people.bob), amount: usdc(10) } }] });
    expect([await w.balance("bob"), await w.balance("eve"), await w.balance("commerce")]).toEqual([usdc(10), 0n, 0n]);
    expect(await w.acp("contractor", "complete", third, evidence, "0x")).toEqual(refused("WrongStatus"));

    const fourth = await open("bob", w.now + day);
    w.advance(day);
    expect(await fundIt("bob", fourth)).toEqual(refused("PastExpiry"));
  });

  it("keeps a job submitted when its provider cannot take USDC, so a later completion pays it", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    await w.submit("ana", id, 1);
    await w.usdc("deployer", "refuse", people.ben, true);
    expect(await w.complete("ana", id, 1)).toEqual(refused("TransferFailed"));
    expect((await w.onChain((await w.job("ana", id, 1)).jobId)).status).toBe(Acp.Submitted);
  });
});

describe('The client account holds a budget (spec/index.md, "Story: Fund a budget")', () => {
  it("pulls what the customer approved, keys it by funder and hash, and says so in an event", async () => {
    const w = await world();
    const periodEnd = w.weekEnd;
    const outcome = await w.fund("ana", id, usdc(300), periodEnd);
    expect(outcome).toMatchObject({ ok: true, events: [{ name: "Funded", args: { budgetKey: budgetOf(id), customer: getAddress(people.ana), amount: usdc(300), periodEnd: BigInt(periodEnd) } }] });
    expect(await w.budget("ana", id)).toMatchObject({ status: Status.Active, funded: usdc(300), uncommitted: usdc(300) });
    expect([await w.balance("ana"), await w.balance("account")]).toEqual([0n, usdc(300)]);
  });

  it("is funded once per funder, a positive amount, for a period that ends after now, from an allowance that covers it", async () => {
    const w = await world();
    const end = w.weekEnd;
    expect(await w.fund("ana", id, 0n, end)).toEqual(refused("ZeroAmount"));
    expect(await w.fund("ana", id, usdc(1), w.now)).toEqual(refused("PeriodOver"));
    expect(await w.fund("ana", id, usdc(1), end - week)).toEqual(refused("PeriodOver"));
    await w.usdc("bob", "mint", people.bob, usdc(10));
    expect(await w.call("bob", "fund", budgetOf(id), usdc(10), end)).toEqual(refused("TransferFailed"));
    expect(await w.fund("ana", id, usdc(5), end)).toMatchObject({ ok: true });
    expect(await w.fund("ana", id, usdc(5), end)).toEqual(refused("AlreadyFunded"));
  });

  it("lets a squatter who funds a customer's hash first open only a budget of their own", async () => {
    const w = await world();
    const end = w.weekEnd;
    expect(await w.fund("eve", id, usdc(1), end)).toMatchObject({ ok: true });
    expect(await w.fund("ana", id, usdc(300), end)).toMatchObject({ ok: true });
    expect(await w.commit("ana", id, 1, "ben", usdc(40), end)).toMatchObject({ ok: true });
    expect(await w.call("eve", "stop", budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Stopped" }, { name: "Refunded", args: { customer: getAddress(people.eve), amount: usdc(1) } }] });
    expect(await w.budget("ana", id)).toMatchObject({ status: Status.Active, uncommitted: usdc(260), committed: usdc(40) });
    expect(await w.commit("eve", id, 1, "cat", usdc(1), end)).toEqual(refused("NotActive"));
    await conserved(w, [["ana", id], ["eve", id]]);
  });

  it("lets the kernel pull what it funds jobs with from the moment it is deployed", async () => {
    const w = await world();
    expect(await w.usdc("eve", "allowance", w.account, w.commerce)).toMatchObject({ ok: true, result: [2n ** 256n - 1n] });
  });

  it("refuses a deployment with no token, no Contractor, no owner, no kernel or one paying another token, or a per-job cap above the daily one", async () => {
    const w = await world();
    const coder = AbiCoder.defaultAbiCoder();
    const other = await w.deploy(people.eve, compiled.AgenticCommerce.bytecode, coder.encode(["address"], [people.eve]));
    expect(await w.deploy(people.eve, compiled.AgenticCommerce.bytecode, coder.encode(["address"], [zero]))).toBeUndefined();
    const types = ["address", "address", "address", "address", "uint64", "uint64"];
    const deploys = [
      [w.token, people.contractor, people.owner, w.commerce, caps.perJob, caps.perDay],
      [zero, people.contractor, people.owner, w.commerce, caps.perJob, caps.perDay],
      [w.token, zero, people.owner, w.commerce, caps.perJob, caps.perDay],
      [w.token, people.contractor, zero, w.commerce, caps.perJob, caps.perDay],
      [w.token, people.contractor, people.owner, other, caps.perJob, caps.perDay],
      [w.token, people.contractor, people.owner, w.commerce, 0, caps.perDay],
      [w.token, people.contractor, people.owner, w.commerce, caps.perDay + 1n, caps.perDay],
    ];
    const made = [];
    for (const args of deploys) made.push((await w.deploy(people.eve, compiled.ClientAccount.bytecode, coder.encode(types, args))) !== undefined);
    expect(made).toEqual([true, false, false, false, false, false, false]);
  });
});

describe('The Contractor hires agents from the budget (spec/index.md, "Story: Hire agents for jobs")', () => {
  it("opens an ERC-8183 job for each hire, funded from the budget, with the client account as client and evaluator and the agent as provider", async () => {
    const { w, periodEnd } = await funded();
    const outcome = await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) return;
    expect(outcome.events.map((event) => `${event.contract}.${event.name}`)).toEqual(["commerce.JobCreated", "account.Committed", "commerce.BudgetSet", "commerce.JobFunded"]);
    expect(outcome.events[1].args).toMatchObject({ budgetKey: budgetOf(id), customer: getAddress(people.ana), job: 1n, jobId: 1n, agent: getAddress(people.ben), fee: usdc(40), deadline: BigInt(periodEnd) });
    expect(await w.onChain(1n)).toEqual({
      id: 1n, client: w.account, provider: getAddress(people.ben), evaluator: w.account, description: issue, budget: usdc(40), expiredAt: BigInt(periodEnd + GRACE_SECONDS), status: Acp.Funded, hook: zero,
    });
    expect(await w.budget("ana", id)).toMatchObject({ uncommitted: usdc(260), committed: usdc(40) });
    expect(await w.job("ana", id, 1)).toEqual({ jobId: 1n, status: JobStatus.Committed, fee: usdc(40) });
    expect([await w.balance("account"), await w.balance("commerce")]).toEqual([usdc(260), usdc(40)]);
    await conserved(w, [["ana", id]]);
  });

  it("refuses anyone but the Contractor, job zero or a taken job, no agent, a fee of nothing, over the per-job cap or over what is uncommitted, and a deadline in the past or after the period", async () => {
    const { w, periodEnd } = await funded(usdc(120));
    const soon = w.now + day;
    expect(await w.commit("ana", id, 1, "ben", usdc(10), soon, "ana")).toEqual(refused("NotContractor"));
    expect(await w.commit("ana", id, 0, "ben", usdc(10), soon)).toEqual(refused("NoSuchJob"));
    expect(await w.call("contractor", "commit", people.ana, budgetOf(id), 1, zero, usdc(10), soon, issue)).toEqual(refused("NoAgent"));
    expect(await w.commit("ana", id, 1, "ben", 0n, soon)).toEqual(refused("ZeroAmount"));
    expect(await w.commit("ana", id, 1, "ben", caps.perJob + 1n, soon)).toEqual(refused("FeeOverJobCap"));
    expect(await w.commit("ana", id, 1, "ben", usdc(10), w.now)).toEqual(refused("BadDeadline"));
    expect(await w.commit("ana", id, 1, "ben", usdc(10), periodEnd + 1)).toEqual(refused("BadDeadline"));
    expect(await w.commit("ana", id, 1, "ben", usdc(100), soon)).toMatchObject({ ok: true });
    expect(await w.commit("ana", id, 2, "cat", usdc(21), soon)).toEqual(refused("FeeOverUncommitted"));
    expect(await w.commit("ana", id, 1, "cat", usdc(1), soon)).toEqual(refused("JobTaken"));
    expect(await w.commit("ana", id, 2 ** 32 - 1, "cat", usdc(20), soon)).toMatchObject({ ok: true });
    expect(await w.commit("bob", id, 1, "ben", usdc(10), soon)).toEqual(refused("NotActive"));
    await conserved(w, [["ana", id]], ["ben", "cat"]);
  });

  it("lets only the owner hand the Contractor's role to another key, which then completes and rejects jobs hired under the old one, while the owner moves no money", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    await w.commit("ana", id, 2, "cat", usdc(30), periodEnd);
    await w.submit("ana", id, 1);
    expect(await w.call("contractor", "setContractor", people.next)).toEqual(refused("NotOwner"));
    expect(await w.call("owner", "setContractor", zero)).toEqual(refused("BadConfig"));
    expect(await w.call("owner", "setContractor", people.next)).toMatchObject({ ok: true, events: [{ name: "ContractorChanged", args: { previous: getAddress(people.contractor), next: getAddress(people.next) } }] });
    expect(await w.complete("ana", id, 1)).toEqual(refused("NotContractor"));
    expect(await w.commit("ana", id, 3, "ben", usdc(1), periodEnd)).toEqual(refused("NotContractor"));
    expect(await w.complete("ana", id, 1, "next")).toMatchObject({ ok: true });
    expect(await w.reject("ana", id, 2, "next")).toMatchObject({ ok: true });
    for (const method of ["commit", "complete", "reject", "close"]) expect((await w.call("owner", method, people.ana, budgetOf(id), 3, people.owner, usdc(1), periodEnd, issue).catch(() => refused("NotContractor")))).not.toMatchObject({ ok: true });
    expect([await w.balance("ben"), await w.balance("ana"), await w.balance("owner")]).toEqual([usdc(40), usdc(30), 0n]);
    await conserved(w, [["ana", id]], ["ben", "cat"]);
  });

  it("commits at most the daily cap across every budget, and the cap resets the next day", async () => {
    const w = await world();
    const end = w.weekEnd;
    await w.fund("ana", "one", usdc(300), end);
    await w.fund("bob", "two", usdc(300), end);
    expect(await w.commit("ana", "one", 1, "ben", usdc(100), end)).toMatchObject({ ok: true });
    expect(await w.commit("bob", "two", 1, "ben", usdc(100), end)).toMatchObject({ ok: true });
    expect(await w.commit("ana", "one", 2, "ben", usdc(100), end)).toEqual(refused("OverDayCap"));
    w.advance(day);
    expect(await w.commit("ana", "one", 2, "ben", usdc(100), end)).toMatchObject({ ok: true });
    await conserved(w, [["ana", "one"], ["bob", "two"]]);
  });
});

describe('The Contractor pays what is owed (spec/index.md, "Story: Pay what is owed")', () => {
  it("pays the agent once they submit and the Contractor completes through the client account with the merge as its reason, booking it released in the same call, never past the job's expiry", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    expect(await w.complete("ana", id, 1)).toEqual(refused("WrongStatus"));
    expect(await w.submit("ana", id, 1, "cat")).toEqual(refused("Unauthorized"));
    expect(await w.submit("ana", id, 1)).toMatchObject({ ok: true });
    expect(await w.settle("ana", id, 1)).toEqual(refused("NotDue"));
    expect(await w.complete("ana", id, 1, "ana")).toEqual(refused("NotContractor"));
    expect(await w.acp("contractor", "complete", 1n, evidence, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.complete("ana", id, 1)).toMatchObject({
      ok: true,
      events: [
        { contract: "commerce", name: "JobCompleted", args: { evaluator: w.account, reason: evidence } },
        { contract: "commerce", name: "PaymentReleased", args: { provider: getAddress(people.ben), amount: usdc(40) } },
        { contract: "account", name: "Released", args: { customer: getAddress(people.ana), job: 1n, jobId: 1n, fee: usdc(40) } },
      ],
    });
    expect(await w.balance("ben")).toBe(usdc(40));
    expect(await w.complete("ana", id, 1)).toEqual(refused("NotCommitted"));
    expect(await w.settle("ana", id, 1)).toEqual(refused("NotCommitted"));

    await w.commit("ana", id, 2, "ben", usdc(10), periodEnd);
    await w.submit("ana", id, 2);
    w.advance(periodEnd + GRACE_SECONDS - w.now);
    expect(await w.complete("ana", id, 2)).toEqual(refused("PastExpiry"));
    expect(await w.settle("ana", id, 2)).toMatchObject({ ok: true, events: [{ name: "JobExpired" }, { name: "Refunded" }, { name: "Refunded", args: { job: 2n, amount: usdc(10) } }] });
    expect(await w.budget("ana", id)).toMatchObject({ committed: 0n, released: usdc(40), refunded: usdc(10) });
    expect(await w.balance("ana")).toBe(usdc(10));
    await conserved(w, [["ana", id]]);
  });

  it("books nothing for a job never hired, and job zero is no job", async () => {
    const { w } = await funded();
    expect(await w.settle("ana", id, 2)).toEqual(refused("NotCommitted"));
    expect(await w.settle("ana", id, 0)).toEqual(refused("NoSuchJob"));
  });
});

describe('The customer gets back what is not spent (spec/index.md, "Story: Get back what is not spent")', () => {
  it("refunds a job not completed by its deadline and three days of grace, to the customer, once, whoever asks, and then never pays it", async () => {
    const { w } = await funded();
    const deadline = w.now + 2 * day;
    await w.commit("ana", id, 1, "ben", usdc(40), deadline);
    await w.submit("ana", id, 1);
    w.advance(2 * day + GRACE_SECONDS - 1);
    expect(await w.settle("ana", id, 1)).toEqual(refused("NotDue"));
    w.advance(1);
    expect(await w.settle("ana", id, 1, "eve")).toMatchObject({ ok: true, events: [{ name: "JobExpired" }, { name: "Refunded" }, { name: "Refunded", args: { job: 1n, customer: getAddress(people.ana), amount: usdc(40) } }] });
    expect([await w.balance("ana"), await w.balance("eve"), await w.balance("ben")]).toEqual([usdc(40), 0n, 0n]);
    expect(await w.settle("ana", id, 1)).toEqual(refused("NotCommitted"));
    expect(await w.complete("ana", id, 1)).toEqual(refused("NotCommitted"));
    await conserved(w, [["ana", id]]);
  });

  it("refunds the customer when the Contractor rejects a job through the client account, or when anyone claimed its refund from the kernel directly", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    await w.commit("ana", id, 2, "cat", usdc(30), periodEnd);
    expect(await w.reject("ana", id, 1, "ana")).toEqual(refused("NotContractor"));
    expect(await w.acp("contractor", "reject", (await w.job("ana", id, 1)).jobId, evidence, "0x")).toEqual(refused("Unauthorized"));
    expect(await w.reject("ana", id, 1)).toMatchObject({ ok: true, events: [{ name: "JobRejected" }, { name: "Refunded" }, { contract: "account", name: "Refunded", args: { job: 1n, amount: usdc(40) } }] });
    expect([await w.balance("account"), await w.balance("ana")]).toEqual([usdc(230), usdc(40)]);
    expect(await w.settle("ana", id, 1)).toEqual(refused("NotCommitted"));
    w.advance(periodEnd - w.now + GRACE_SECONDS);
    expect(await w.acp("eve", "claimRefund", (await w.job("ana", id, 2)).jobId)).toMatchObject({ ok: true });
    expect(await w.settle("ana", id, 2)).toMatchObject({ ok: true, events: [{ name: "Refunded", args: { job: 2n, amount: usdc(30) } }] });
    expect(await w.balance("ana")).toBe(usdc(70));
    await conserved(w, [["ana", id]], ["ben", "cat"]);
  });

  it("lets only the customer stop, refunds what is uncommitted at once, hires nothing more, and still pays a job hired before", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    expect(await w.call("eve", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Stopped" }, { name: "Refunded", args: { job: 0n, amount: usdc(260) } }] });
    expect(await w.balance("ana")).toBe(usdc(260));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("contractor", "close", people.ana, budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.commit("ana", id, 2, "cat", usdc(1), periodEnd)).toEqual(refused("NotActive"));
    await w.submit("ana", id, 1);
    expect(await w.complete("ana", id, 1)).toMatchObject({ ok: true });
    expect(await w.budget("ana", id)).toMatchObject({ status: Status.Stopped, uncommitted: 0n, released: usdc(40), refunded: usdc(260) });
    await conserved(w, [["ana", id]]);
  });

  it("lets only the Contractor close, refunding what is uncommitted to the customer", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    expect(await w.call("ana", "close", people.ana, budgetOf(id))).toEqual(refused("NotContractor"));
    expect(await w.call("contractor", "close", people.ana, budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Closed" }, { name: "Refunded", args: { customer: getAddress(people.ana), amount: usdc(260) } }] });
    expect(await w.balance("ana")).toBe(usdc(260));
    expect(await w.call("contractor", "close", people.ana, budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    await conserved(w, [["ana", id]]);
  });

  it("lets anyone end the budget once its period is over, refunding what is uncommitted to the customer, and hire nothing more", async () => {
    const { w, periodEnd } = await funded();
    await w.commit("ana", id, 1, "ben", usdc(40), periodEnd);
    w.advance(periodEnd - w.now);
    expect(await w.call("eve", "refundUncommitted", people.ana, budgetOf(id))).toEqual(refused("NotDue"));
    w.advance(1);
    expect(await w.commit("ana", id, 2, "cat", usdc(1), periodEnd)).toEqual(refused("BadDeadline"));
    expect(await w.call("eve", "refundUncommitted", people.ana, budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Refunded", args: { customer: getAddress(people.ana), amount: usdc(260) } }] });
    expect([await w.balance("ana"), await w.balance("eve")]).toEqual([usdc(260), 0n]);
    expect(await w.call("eve", "refundUncommitted", people.ana, budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.budget("ana", id)).toMatchObject({ status: Status.Ended });
    await conserved(w, [["ana", id]]);
  });

  it("ends nothing never funded", async () => {
    const w = await world();
    expect(await w.call("eve", "refundUncommitted", people.ana, budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("contractor", "close", people.ana, budgetOf(id))).toEqual(refused("NotActive"));
  });
});

describe('The money adds up (spec/index.md, "Story: Trust the money"; spec/index.md, "The budget is conserved: what was funded is the build fees paid, plus what was refunded, plus the build fees committed, plus what is uncommitted")', () => {
  it("keeps every budget conserved, the contracts holding exactly what is unresolved, and refunds going only to each customer, over random calls", async () => {
    const w = await world();
    const budgets = [["ana", "one"], ["bob", "two"]] as const;
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed % n;
    };
    for (const [customer, each] of budgets) await w.fund(customer, each, usdc(300), w.weekEnd + week);
    const callers = ["contractor", "ana", "bob", "eve", "ben"] as const;
    for (let step = 0; step < 200; step += 1) {
      const [customer, each] = budgets[next(budgets.length)];
      const job = 1 + next(3);
      const as = callers[next(callers.length)];
      const hired = (await w.job(customer, each, job)).jobId;
      switch (next(9)) {
        case 0: await w.commit(customer, each, job, "ben", usdc(1 + next(120)), w.now + 1 + next(12 * day), as); break;
        case 1: if (hired > 0n) await w.acp(as, "submit", hired, deliverable, "0x"); break;
        case 2: await w.complete(customer, each, job, as); break;
        case 3: await w.reject(customer, each, job, as); break;
        case 4: if (hired > 0n) await w.acp(as, "claimRefund", hired); break;
        case 5: await w.settle(customer, each, job, as); break;
        case 6: {
          const stopping = next(10) === 0;
          if (stopping) await w.call(as, "stop", budgetOf(each)); else if (next(10) === 0) await w.call(as, "close", people[customer], budgetOf(each));
          break;
        }
        case 7: await w.call(as, "refundUncommitted", people[customer], budgetOf(each)); break;
        default: w.advance(next(day)); break;
      }
      await conserved(w, budgets);
    }
    expect(await w.balance("eve")).toBe(0n);
    expect(await w.balance("ana")).toBe((await w.budget("ana", "one")).refunded);
    expect(await w.balance("bob")).toBe((await w.budget("bob", "two")).refunded);
  });
});

describe('The books are written by the operator alone (spec/index.md, "Story: Trust the money")', () => {
  const books = async () => {
    const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
    const evm = await createEVM({ common });
    const block = createBlock({ header: { timestamp: 1_800_000_000n, number: 1n, gasLimit: 30_000_000n } }, { common });
    const run = (from: Person, to: string | undefined, data: string) =>
      evm.runCall({ caller: createAddressFromString(people[from]), to: to === undefined ? undefined : createAddressFromString(to), data: hexToBytes(data as `0x${string}`), gasLimit: 10_000_000n, block });
    const args = (writer: string, owner: string) => AbiCoder.defaultAbiCoder().encode(["address", "address"], [writer, owner]).slice(2);
    const deployed = await run("deployer", undefined, compiled.Books.bytecode + args(people.contractor, people.owner));
    const at = getAddress(deployed.createdAddress!.toString());
    const call = async (from: Person, method: string, values: readonly unknown[]) => {
      const result = await run(from, at, booksAbi.encodeFunctionData(method, values));
      const answer = bytesToHex(result.execResult.returnValue);
      if (result.execResult.exceptionError !== undefined) return { ok: false, error: booksAbi.parseError(answer)?.name };
      return { ok: true, events: (result.execResult.logs ?? []).map(([, topics, data]) => booksAbi.parseLog({ topics: topics.map(bytesToHex), data: bytesToHex(data) })) };
    };
    return { call, refusesNoOne: (await run("deployer", undefined, compiled.Books.bytecode + args(zero, people.owner))).execResult.exceptionError !== undefined };
  };

  it("logs a budget's event in order only from the writer, and only the owner replaces the writer", async () => {
    const { call, refusesNoOne } = await books();
    expect(refusesNoOne).toBe(true);
    const key = budgetOf("o.r-2026-49");
    const logged = await call("contractor", "log", [key, 1, toUtf8Bytes('{"v":1}')]);
    expect(logged).toMatchObject({ ok: true });
    expect(logged.events?.[0]).toMatchObject({ name: "Logged", args: [key, 1n, "0x" + Buffer.from('{"v":1}').toString("hex")] });
    expect(await call("eve", "log", [key, 2, "0x"])).toEqual({ ok: false, error: "NotWriter" });
    expect(await call("contractor", "setWriter", [people.next])).toEqual({ ok: false, error: "NotOwner" });
    expect(await call("owner", "setWriter", [zero])).toEqual({ ok: false, error: "BadConfig" });
    expect(await call("owner", "setWriter", [people.next])).toMatchObject({ ok: true });
    expect(await call("contractor", "log", [key, 2, "0x"])).toEqual({ ok: false, error: "NotWriter" });
    expect(await call("next", "log", [key, 2, "0x"])).toMatchObject({ ok: true });
  });
});
