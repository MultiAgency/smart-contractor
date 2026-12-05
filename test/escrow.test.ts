import { readFileSync } from "node:fs";
import { createBlock } from "@ethereumjs/block";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM } from "@ethereumjs/evm";
import { bytesToHex, createAddressFromString, hexToBytes } from "@ethereumjs/util";
import { AbiCoder, Interface, getAddress, sha256, toUtf8Bytes } from "ethers";
import { describe, expect, it } from "vitest";
import { compile } from "../src/hedera/escrow.ts";

const compiled = compile({
  "Escrow.sol": readFileSync(new URL("../contracts/Escrow.sol", import.meta.url), "utf8"),
  "TestUsdc.sol": readFileSync(new URL("fixtures/TestUsdc.sol", import.meta.url), "utf8"),
});
const escrowAbi = new Interface(compiled.Escrow.abi as never);
const usdcAbi = new Interface(compiled.TestUsdc.abi as never);

const day = 86_400;
const GRACE_SECONDS = 3 * day;
const usdc = (amount: number) => BigInt(Math.round(amount * 1_000_000));
const caps = { perCall: usdc(100), perDay: usdc(250) };
const people = { deployer: "0x" + "d0".repeat(20), contractor: "0x" + "c0".repeat(20), ana: "0x" + "a1".repeat(20), bob: "0x" + "b2".repeat(20), eve: "0x" + "e5".repeat(20), ben: "0x" + "be".repeat(20), cat: "0x" + "ca".repeat(20) };
type Person = keyof typeof people;
const budgetOf = (id: string) => sha256(toUtf8Bytes(id));
const evidence = sha256(toUtf8Bytes("https://github.com/o/r/pull/1 abc123 2026-12-05T12:00:00Z"));

interface Event {
  readonly name: string;
  readonly args: Record<string, unknown>;
}

type Outcome = { readonly ok: true; readonly result: readonly unknown[]; readonly events: readonly Event[] } | { readonly ok: false; readonly error: string };

const world = async (config: { maxJobs?: number; perCall?: bigint; perDay?: bigint } = {}) => {
  const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
  const evm = await createEVM({ common });
  let now = 1_800_000_000;
  const block = () => createBlock({ header: { timestamp: BigInt(now), number: 1n, gasLimit: 30_000_000n } }, { common });
  const run = async (from: string, to: string | undefined, data: string) =>
    evm.runCall({ caller: createAddressFromString(from), to: to === undefined ? undefined : createAddressFromString(to), data: hexToBytes(data as `0x${string}`), gasLimit: 10_000_000n, block: block() });
  const deploy = async (from: string, bytecode: string, encodedArgs = "0x") => {
    const result = await run(from, undefined, bytecode + encodedArgs.slice(2));
    if (result.execResult.exceptionError !== undefined || result.createdAddress === undefined) return undefined;
    return getAddress(result.createdAddress.toString());
  };
  const token = await deploy(people.deployer, compiled.TestUsdc.bytecode);
  if (token === undefined) throw new Error("TestUsdc did not deploy");
  const args = [token, people.contractor, config.maxJobs ?? 3, config.perCall ?? caps.perCall, config.perDay ?? caps.perDay] as const;
  const escrow = await deploy(people.contractor, compiled.Escrow.bytecode, AbiCoder.defaultAbiCoder().encode(["address", "address", "uint8", "uint64", "uint64"], args));
  if (escrow === undefined) throw new Error("Escrow did not deploy");

  const send = async (abi: Interface, to: string, as: Person, method: string, values: readonly unknown[]): Promise<Outcome> => {
    const result = await run(people[as], to, abi.encodeFunctionData(method, values));
    const answer = bytesToHex(result.execResult.returnValue);
    if (result.execResult.exceptionError !== undefined) return { ok: false, error: escrowAbi.parseError(answer)?.name ?? `reverted ${answer}` };
    const events = (result.execResult.logs ?? [])
      .filter(([address]) => getAddress(bytesToHex(address)) === escrow)
      .map(([, topics, data]) => escrowAbi.parseLog({ topics: topics.map(bytesToHex), data: bytesToHex(data) }))
      .flatMap((log) => (log === null ? [] : [{ name: log.name, args: Object.fromEntries(log.fragment.inputs.map((input, i) => [input.name, log.args[i]])) }]));
    return { ok: true, result: [...abi.decodeFunctionResult(method, answer)], events };
  };
  const view = async (abi: Interface, to: string, method: string, values: readonly unknown[] = []) => {
    const outcome = await send(abi, to, "deployer", method, values);
    if (!outcome.ok) throw new Error(`${method} reverted: ${outcome.error}`);
    return outcome.result;
  };

  const balance = async (who: Person | "escrow") => (await view(usdcAbi, token, "balanceOf", [who === "escrow" ? escrow : people[who]]))[0] as bigint;
  const call = (as: Person, method: string, ...values: unknown[]) => send(escrowAbi, escrow, as, method, values);
  const funders = new Map<string, Person>();
  const funder = (id: string) => people[funders.get(id) ?? "ana"];
  const budget = async (id: string, customer = funder(id)) => {
    const [status, periodEnd, funded, uncommitted, committed, released, refunded] = await view(escrowAbi, escrow, "budgets", [customer, budgetOf(id)]);
    return { status: Number(status), periodEnd, funded, uncommitted, committed, released, refunded } as {
      status: number; periodEnd: bigint; funded: bigint; uncommitted: bigint; committed: bigint; released: bigint; refunded: bigint;
    };
  };
  const job = async (id: string, number: number) => {
    const [agent, status, fee, deadline] = await view(escrowAbi, escrow, "jobs", [funder(id), budgetOf(id), number]);
    return { agent, status: Number(status), fee, deadline };
  };

  return {
    escrow,
    token,
    deploy,
    get now() {
      return now;
    },
    advance: (seconds: number) => {
      now += seconds;
    },
    call,
    funder,
    balance,
    budget,
    job,
    usdc: (as: Person, method: string, ...values: unknown[]) => send(usdcAbi, token, as, method, values),
    fund: async (as: Person, id: string, amount: bigint, periodEnd: number) => {
      await send(usdcAbi, token, as, "mint", [people[as], amount]);
      await send(usdcAbi, token, as, "approve", [escrow, amount]);
      const outcome = await call(as, "fund", budgetOf(id), amount, periodEnd);
      if (outcome.ok && !funders.has(id)) funders.set(id, as);
      return outcome;
    },
    commit: (id: string, number: number, agent: Person, fee: bigint, deadline: number, as: Person = "contractor") =>
      call(as, "commit", funder(id), budgetOf(id), number, people[agent], fee, deadline),
    release: (id: string, number: number, as: Person = "contractor") => call(as, "release", funder(id), budgetOf(id), number, evidence),
    refundJob: (id: string, number: number, as: Person = "eve") => call(as, "refundJob", funder(id), budgetOf(id), number),
    close: (id: string, as: Person = "contractor") => call(as, "close", funder(id), budgetOf(id)),
    refundUncommitted: (id: string, as: Person = "eve") => call(as, "refundUncommitted", funder(id), budgetOf(id)),
  };
};

type World = Awaited<ReturnType<typeof world>>;
const Status = { Unfunded: 0, Active: 1, Stopped: 2, Closed: 3, Ended: 4 } as const;
const JobStatus = { Unhired: 0, Committed: 1, Released: 2, Refunded: 3 } as const;
const refused = (error: string) => ({ ok: false, error });
const id = "multiagency-smart-contractor-2026-49";

const conserved = async (w: World, ids: readonly string[]) => {
  const budgets = await Promise.all(ids.map((each) => w.budget(each)));
  for (const b of budgets) expect(b.funded).toBe(b.released + b.refunded + b.committed + b.uncommitted);
  expect(await w.balance("escrow")).toBe(budgets.reduce((sum, b) => sum + b.committed + b.uncommitted, 0n));
};

const funded = async (amount = usdc(300)) => {
  const w = await world();
  const periodEnd = w.now + 7 * day;
  expect(await w.fund("ana", id, amount, periodEnd)).toMatchObject({ ok: true });
  return { w, periodEnd };
};

describe('The escrow holds a budget (spec/index.md, "Story: Fund a budget")', () => {
  it("pulls what the customer approved, names the funder as the customer, and says so in an event", async () => {
    const w = await world();
    const periodEnd = w.now + 7 * day;
    const outcome = await w.fund("ana", id, usdc(300), periodEnd);
    expect(outcome).toMatchObject({ ok: true, events: [{ name: "Funded", args: { budget: budgetOf(id), customer: getAddress(people.ana), amount: usdc(300), periodEnd: BigInt(periodEnd) } }] });
    expect(await w.budget(id)).toMatchObject({ status: Status.Active, funded: usdc(300), uncommitted: usdc(300) });
    expect([await w.balance("ana"), await w.balance("escrow")]).toEqual([0n, usdc(300)]);
  });

  it("is funded once, a positive amount, for a period that ends after now, from an allowance that covers it", async () => {
    const w = await world();
    const end = w.now + 7 * day;
    expect(await w.fund("ana", id, 0n, end)).toEqual(refused("ZeroAmount"));
    expect(await w.fund("ana", id, usdc(1), w.now)).toEqual(refused("PeriodOver"));
    await w.usdc("bob", "mint", people.bob, usdc(10));
    expect(await w.call("bob", "fund", budgetOf(id), usdc(10), end)).toEqual(refused("TransferFailed"));
    expect(await w.fund("ana", id, usdc(5), end)).toMatchObject({ ok: true });
    expect(await w.fund("ana", id, usdc(5), end)).toEqual(refused("AlreadyFunded"));
    expect(await w.budget(id)).toMatchObject({ funded: usdc(5) });
  });

  it("keys a budget by its funder and hash, so whoever funds the same hash first neither blocks the customer nor touches their budget", async () => {
    const w = await world();
    const end = w.now + 7 * day;
    expect(await w.fund("eve", id, 1n, end)).toMatchObject({ ok: true });
    expect(await w.fund("ana", id, usdc(300), end)).toMatchObject({ ok: true, events: [{ name: "Funded", args: { budget: budgetOf(id), customer: getAddress(people.ana) } }] });
    expect(await w.budget(id, people.ana)).toMatchObject({ status: Status.Active, funded: usdc(300) });
    expect(await w.budget(id, people.eve)).toMatchObject({ status: Status.Active, funded: 1n });
    expect(await w.call("contractor", "commit", people.ana, budgetOf(id), 1, people.ben, usdc(40), end)).toMatchObject({
      ok: true,
      events: [{ name: "Committed", args: { budget: budgetOf(id), customer: getAddress(people.ana), job: 1n } }],
    });
    expect(await w.call("eve", "stop", budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Stopped", args: { customer: getAddress(people.eve) } }, { name: "Refunded", args: { customer: getAddress(people.eve), amount: 1n } }] });
    expect(await w.call("contractor", "release", people.eve, budgetOf(id), 1, evidence)).toEqual(refused("NotCommitted"));
    expect(await w.call("contractor", "release", people.ana, budgetOf(id), 1, evidence)).toMatchObject({ ok: true, events: [{ name: "Released", args: { customer: getAddress(people.ana), job: 1n } }] });
    expect(await w.budget(id, people.ana)).toMatchObject({ status: Status.Active, uncommitted: usdc(260), released: usdc(40) });
    expect(await w.call("contractor", "close", people.ana, budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Closed", args: { customer: getAddress(people.ana) } }, { name: "Refunded", args: { customer: getAddress(people.ana), amount: usdc(260) } }] });
    expect([await w.balance("ana"), await w.balance("eve"), await w.balance("ben")]).toEqual([usdc(260), 1n, usdc(40)]);
    expect([await w.budget(id, people.ana), await w.budget(id, people.eve)]).toMatchObject([
      { status: Status.Closed, funded: usdc(300), released: usdc(40), refunded: usdc(260), committed: 0n, uncommitted: 0n },
      { status: Status.Stopped, funded: 1n, refunded: 1n, committed: 0n, uncommitted: 0n },
    ]);
    expect(await w.balance("escrow")).toBe(0n);
  });

  it("associates itself with USDC, and fails loudly when the token refuses", async () => {
    const w = await world();
    expect(await w.call("eve", "associate")).toMatchObject({ ok: true });
    await w.usdc("deployer", "setAssociateCode", 194);
    expect(await w.call("eve", "associate")).toEqual(refused("AssociateFailed"));
  });

  it("refuses a deployment with no token, no Contractor, no jobs, or a per-call cap above the daily one", async () => {
    const w = await world();
    const coder = AbiCoder.defaultAbiCoder();
    const types = ["address", "address", "uint8", "uint64", "uint64"];
    const deploys = [
      [w.token, people.contractor, 3, caps.perCall, caps.perDay],
      ["0x" + "00".repeat(20), people.contractor, 3, caps.perCall, caps.perDay],
      [w.token, "0x" + "00".repeat(20), 3, caps.perCall, caps.perDay],
      [w.token, people.contractor, 0, caps.perCall, caps.perDay],
      [w.token, people.contractor, 3, 0, caps.perDay],
      [w.token, people.contractor, 3, caps.perDay + 1n, caps.perDay],
    ];
    const made = [];
    for (const args of deploys) made.push((await w.deploy(people.eve, compiled.Escrow.bytecode, coder.encode(types, args))) !== undefined);
    expect(made).toEqual([true, false, false, false, false, false]);
  });
});

describe('The Contractor hires agents from the budget (spec/index.md, "Story: Hire agents for jobs")', () => {
  it("moves the fee from uncommitted to the job, and says who, how much and by when", async () => {
    const { w, periodEnd } = await funded();
    const outcome = await w.commit(id, 1, "ben", usdc(40), periodEnd);
    expect(outcome).toMatchObject({ ok: true, events: [{ name: "Committed", args: { job: 1n, agent: getAddress(people.ben), fee: usdc(40), deadline: BigInt(periodEnd) } }] });
    expect(await w.budget(id)).toMatchObject({ uncommitted: usdc(260), committed: usdc(40) });
    expect(await w.job(id, 1)).toEqual({ agent: getAddress(people.ben), status: JobStatus.Committed, fee: usdc(40), deadline: BigInt(periodEnd) });
  });

  it("refuses anyone but the Contractor, an unknown or taken job, no agent, a fee of nothing, over the per-call cap or over what is uncommitted, and a deadline in the past or after the period", async () => {
    const { w, periodEnd } = await funded(usdc(120));
    const soon = w.now + day;
    expect(await w.commit(id, 1, "ben", usdc(10), soon, "ana")).toEqual(refused("NotContractor"));
    expect(await w.commit(id, 0, "ben", usdc(10), soon)).toEqual(refused("NoSuchJob"));
    expect(await w.commit(id, 4, "ben", usdc(10), soon)).toEqual(refused("NoSuchJob"));
    expect(await w.call("contractor", "commit", people.ana, budgetOf(id), 1, "0x" + "00".repeat(20), usdc(10), soon)).toEqual(refused("NoAgent"));
    expect(await w.commit(id, 1, "ben", 0n, soon)).toEqual(refused("ZeroAmount"));
    expect(await w.commit(id, 1, "ben", caps.perCall + 1n, soon)).toEqual(refused("FeeOverCallCap"));
    expect(await w.commit(id, 1, "ben", usdc(10), w.now)).toEqual(refused("BadDeadline"));
    expect(await w.commit(id, 1, "ben", usdc(10), periodEnd + 1)).toEqual(refused("BadDeadline"));
    expect(await w.commit(id, 1, "ben", usdc(100), soon)).toMatchObject({ ok: true });
    expect(await w.commit(id, 2, "cat", usdc(21), soon)).toEqual(refused("FeeOverUncommitted"));
    expect(await w.commit(id, 1, "cat", usdc(1), soon)).toEqual(refused("JobTaken"));
    expect(await w.commit(id, 2, "cat", usdc(20), soon)).toMatchObject({ ok: true });
    await conserved(w, [id]);
  });

  it("hires nothing on a budget never funded", async () => {
    const w = await world();
    expect(await w.commit(id, 1, "ben", usdc(10), w.now + day)).toEqual(refused("NotActive"));
  });

  it("takes the number of jobs from its deployment", async () => {
    const w = await world({ maxJobs: 5 });
    await w.fund("ana", id, usdc(100), w.now + 7 * day);
    expect(await w.commit(id, 5, "ben", usdc(10), w.now + day)).toMatchObject({ ok: true });
    expect(await w.commit(id, 6, "ben", usdc(10), w.now + day)).toEqual(refused("NoSuchJob"));
  });
});

describe('The Contractor pays what is owed (spec/index.md, "Story: Pay what is owed")', () => {
  it("pays a committed job's fee to its agent once, with the evidence of the merge, even after its deadline", async () => {
    const { w, periodEnd } = await funded();
    await w.commit(id, 1, "ben", usdc(40), periodEnd);
    w.advance(7 * day + GRACE_SECONDS);
    expect(await w.release(id, 1)).toMatchObject({ ok: true, events: [{ name: "Released", args: { job: 1n, agent: getAddress(people.ben), fee: usdc(40), evidence } }] });
    expect(await w.balance("ben")).toBe(usdc(40));
    expect(await w.release(id, 1)).toEqual(refused("NotCommitted"));
    expect(await w.refundJob(id, 1)).toEqual(refused("NotCommitted"));
    expect(await w.balance("ben")).toBe(usdc(40));
    await conserved(w, [id]);
  });

  it("refuses anyone but the Contractor, and a job never hired", async () => {
    const { w, periodEnd } = await funded();
    await w.commit(id, 1, "ben", usdc(40), periodEnd);
    expect(await w.release(id, 1, "ana")).toEqual(refused("NotContractor"));
    expect(await w.release(id, 1, "ben")).toEqual(refused("NotContractor"));
    expect(await w.release(id, 2)).toEqual(refused("NotCommitted"));
    expect(await w.release(id, 9)).toEqual(refused("NoSuchJob"));
  });

  it("keeps the job owed when the agent cannot take USDC, so a later release pays it", async () => {
    const { w, periodEnd } = await funded();
    await w.commit(id, 1, "ben", usdc(40), periodEnd);
    await w.usdc("deployer", "refuse", people.ben);
    expect(await w.release(id, 1)).toEqual(refused("TransferFailed"));
    expect(await w.job(id, 1)).toMatchObject({ status: JobStatus.Committed });
    expect(await w.budget(id)).toMatchObject({ committed: usdc(40), released: 0n });
  });

  it("releases at most the daily cap across every budget, and the cap resets the next day", async () => {
    const w = await world();
    const end = w.now + 7 * day;
    await w.fund("ana", "one", usdc(300), end);
    await w.fund("bob", "two", usdc(300), end);
    for (const [budget, job] of [["one", 1], ["one", 2], ["two", 1], ["two", 2]] as const) await w.commit(budget, job, "ben", usdc(100), end);
    expect(await w.release("one", 1)).toMatchObject({ ok: true });
    expect(await w.release("two", 1)).toMatchObject({ ok: true });
    expect(await w.release("one", 2)).toEqual(refused("OverDayCap"));
    w.advance(day);
    expect(await w.release("one", 2)).toMatchObject({ ok: true });
    expect(await w.release("two", 2)).toMatchObject({ ok: true });
    expect(await w.balance("ben")).toBe(usdc(400));
    await conserved(w, ["one", "two"]);
  });
});

describe('The customer gets back what is not spent (spec/index.md, "Story: Get back what is not spent")', () => {
  it("refunds a job not released by its deadline and three days of grace, to the customer, once, and then never releases it", async () => {
    const { w } = await funded();
    const deadline = w.now + 2 * day;
    await w.commit(id, 1, "ben", usdc(40), deadline);
    w.advance(2 * day + GRACE_SECONDS);
    expect(await w.refundJob(id, 1)).toEqual(refused("NotDue"));
    w.advance(1);
    expect(await w.refundJob(id, 1, "eve")).toMatchObject({ ok: true, events: [{ name: "Refunded", args: { job: 1n, customer: getAddress(people.ana), amount: usdc(40) } }] });
    expect([await w.balance("ana"), await w.balance("eve")]).toEqual([usdc(40), 0n]);
    expect(await w.refundJob(id, 1)).toEqual(refused("NotCommitted"));
    expect(await w.release(id, 1)).toEqual(refused("NotCommitted"));
    expect(await w.refundJob(id, 2)).toEqual(refused("NotCommitted"));
    expect(await w.refundJob(id, 0)).toEqual(refused("NoSuchJob"));
    await conserved(w, [id]);
  });

  it("lets only the customer stop, refunds what is uncommitted at once, hires nothing more, and still pays a job hired before", async () => {
    const { w, periodEnd } = await funded();
    await w.commit(id, 1, "ben", usdc(40), periodEnd);
    expect(await w.call("eve", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("contractor", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toMatchObject({ ok: true, events: [{ name: "Stopped" }, { name: "Refunded", args: { job: 0n, amount: usdc(260) } }] });
    expect(await w.balance("ana")).toBe(usdc(260));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.close(id, "contractor")).toEqual(refused("NotActive"));
    expect(await w.commit(id, 2, "cat", usdc(1), periodEnd)).toEqual(refused("NotActive"));
    expect(await w.release(id, 1)).toMatchObject({ ok: true });
    expect(await w.budget(id)).toMatchObject({ status: Status.Stopped, uncommitted: 0n, released: usdc(40), refunded: usdc(260) });
    await conserved(w, [id]);
  });

  it("lets only the Contractor close, refunding what is uncommitted to the customer", async () => {
    const { w, periodEnd } = await funded();
    await w.commit(id, 1, "ben", usdc(40), periodEnd);
    expect(await w.close(id, "ana")).toEqual(refused("NotContractor"));
    expect(await w.close(id, "contractor")).toMatchObject({ ok: true, events: [{ name: "Closed" }, { name: "Refunded", args: { customer: getAddress(people.ana), amount: usdc(260) } }] });
    expect(await w.balance("ana")).toBe(usdc(260));
    expect(await w.close(id, "contractor")).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.commit(id, 2, "cat", usdc(1), periodEnd)).toEqual(refused("NotActive"));
    await conserved(w, [id]);
  });

  it("lets anyone end the budget once its period is over, refunding what is uncommitted to the customer, and hire nothing more", async () => {
    const { w, periodEnd } = await funded();
    await w.commit(id, 1, "ben", usdc(40), periodEnd);
    w.advance(periodEnd - w.now);
    expect(await w.refundUncommitted(id, "eve")).toEqual(refused("NotDue"));
    w.advance(1);
    expect(await w.commit(id, 2, "cat", usdc(1), periodEnd)).toEqual(refused("BadDeadline"));
    expect(await w.refundUncommitted(id, "eve")).toMatchObject({ ok: true, events: [{ name: "Refunded", args: { customer: getAddress(people.ana), amount: usdc(260) } }] });
    expect([await w.balance("ana"), await w.balance("eve")]).toEqual([usdc(260), 0n]);
    expect(await w.refundUncommitted(id, "eve")).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.budget(id)).toMatchObject({ status: Status.Ended });
    expect(await w.release(id, 1)).toMatchObject({ ok: true });
    await conserved(w, [id]);
  });

  it("ends nothing never funded", async () => {
    const w = await world();
    expect(await w.refundUncommitted(id, "eve")).toEqual(refused("NotActive"));
    expect(await w.call("ana", "stop", budgetOf(id))).toEqual(refused("NotActive"));
    expect(await w.close(id, "contractor")).toEqual(refused("NotActive"));
  });
});

describe('The money adds up (spec/index.md, "Story: Trust the money"; spec/index.md, "The budget is conserved: what was funded is the build fees paid, plus what was refunded, plus the build fees committed, plus what is uncommitted")', () => {
  it("keeps every budget conserved, the escrow holding exactly what is unresolved, and refunds going only to each customer, over random calls", async () => {
    const w = await world();
    const customers = { one: "ana", two: "bob" } as const;
    const ids = Object.keys(customers) as (keyof typeof customers)[];
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed % n;
    };
    for (const each of ids) await w.fund(customers[each], each, usdc(300), w.now + 10 * day);
    const paidIn = { ana: await w.balance("ana"), bob: await w.balance("bob") };
    const callers = ["contractor", "ana", "bob", "eve"] as const;
    for (let step = 0; step < 150; step += 1) {
      const budget = ids[next(ids.length)];
      const job = 1 + next(3);
      const as = callers[next(callers.length)];
      switch (next(7)) {
        case 0: await w.commit(budget, job, "ben", usdc(1 + next(120)), w.now + 1 + next(12 * day), as); break;
        case 1: await w.release(budget, job, as); break;
        case 2: await w.refundJob(budget, job, as); break;
        case 3: if (next(10) === 0) await w.call(as, "stop", budgetOf(budget)); break;
        case 4: if (next(10) === 0) await w.close(budget, as); break;
        case 5: await w.refundUncommitted(budget, as); break;
        default: w.advance(next(day)); break;
      }
      await conserved(w, ids);
    }
    const books = await Promise.all(ids.map((each) => w.budget(each)));
    expect(await w.balance("ana")).toBe(paidIn.ana + books[0].refunded);
    expect(await w.balance("bob")).toBe(paidIn.bob + books[1].refunded);
    expect(await w.balance("eve")).toBe(0n);
    expect(await w.balance("ben")).toBe(books[0].released + books[1].released);
  });
});
