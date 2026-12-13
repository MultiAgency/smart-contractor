import { readFileSync } from "node:fs";
import { createBlock } from "@ethereumjs/block";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM } from "@ethereumjs/evm";
import { bytesToHex, createAddressFromString, hexToBytes } from "@ethereumjs/util";
import { AbiCoder, Interface, Wallet, getAddress, sha256, toUtf8Bytes } from "ethers";
import { describe, expect, it } from "vitest";
import { compile } from "../src/chain/solidity.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const compiled = compile({
  "BalanceAccount.sol": source("../contracts/BalanceAccount.sol"),
  "AgenticCommerce.sol": source("../contracts/AgenticCommerce.sol"),
  "TestUsdc.sol": source("fixtures/TestUsdc.sol"),
});
const accountAbi = new Interface(compiled.BalanceAccount.abi as never);
const commerceAbi = new Interface(compiled.AgenticCommerce.abi as never);
const usdcAbi = new Interface(compiled.TestUsdc.abi as never);

const day = 86_400;
const week = 7 * day;
const grace = 3 * day;
const usdc = (amount: number) => BigInt(Math.round(amount * 1_000_000));
const caps = { perJob: usdc(100), perDay: usdc(250) };
const keys = { ana: new Wallet(`0x${"a1".repeat(32)}`), bob: new Wallet(`0x${"b2".repeat(32)}`) };
const people = {
  deployer: "0x" + "d0".repeat(20),
  contractor: "0x" + "c0".repeat(20),
  owner: "0x" + "0e".repeat(20),
  next: "0x" + "ee".repeat(20),
  ana: keys.ana.address.toLowerCase(),
  bob: keys.bob.address.toLowerCase(),
  ben: "0x" + "be".repeat(20),
  eve: "0x" + "e5".repeat(20),
};
type Person = keyof typeof people;
type Customer = keyof typeof keys;
const keyOf = (repository: string) => sha256(toUtf8Bytes(repository));
const key = keyOf("repository 1");
const deliverable = sha256(toUtf8Bytes("https://github.com/o/r/pull/1 abc123"));
const evidence = sha256(toUtf8Bytes("https://github.com/o/r/pull/1 abc123 2026-12-05T12:00:00Z"));
const issue = "https://github.com/o/r/issues/7";
const JobStatus = { Unhired: 0, Open: 1, Paid: 2, GivenBack: 3 } as const;
const refused = (error: string) => ({ ok: false, error });

type Outcome = { readonly ok: true; readonly result: readonly unknown[]; readonly events: readonly string[] } | { readonly ok: false; readonly error: string };

const world = async () => {
  const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
  const evm = await createEVM({ common });
  let now = 1_800_000_000;
  let salt = 0;
  const run = (from: string, to: string | undefined, data: string) =>
    evm.runCall({
      caller: createAddressFromString(from),
      to: to === undefined ? undefined : createAddressFromString(to),
      data: hexToBytes(data as `0x${string}`),
      gasLimit: 10_000_000n,
      block: createBlock({ header: { timestamp: BigInt(now), number: 1n, gasLimit: 30_000_000n } }, { common }),
    });
  const deploy = async (bytecode: string, encodedArgs = "0x") => {
    const result = await run(people.deployer, undefined, bytecode + encodedArgs.slice(2));
    if (result.execResult.exceptionError !== undefined || result.createdAddress === undefined) throw new Error("a contract did not deploy");
    return getAddress(result.createdAddress.toString());
  };
  const coder = AbiCoder.defaultAbiCoder();
  const token = await deploy(compiled.TestUsdc.bytecode);
  const commerce = await deploy(compiled.AgenticCommerce.bytecode, coder.encode(["address"], [token]));
  const account = await deploy(
    compiled.BalanceAccount.bytecode,
    coder.encode(
      ["address", "address", "address", "address", "uint64", "uint64", "uint64", "uint64"],
      [token, people.contractor, people.owner, commerce, caps.perJob, caps.perDay, 7 * day, 3 * day],
    ),
  );

  const send = async (abi: Interface, to: string, as: Person, method: string, values: readonly unknown[]): Promise<Outcome> => {
    const result = await run(people[as], to, abi.encodeFunctionData(method, values));
    const answer = bytesToHex(result.execResult.returnValue);
    if (result.execResult.exceptionError !== undefined) {
      return { ok: false, error: accountAbi.parseError(answer)?.name ?? commerceAbi.parseError(answer)?.name ?? `reverted ${answer}` };
    }
    const events = (result.execResult.logs ?? []).flatMap(([address, topics, data]) => {
      if (getAddress(bytesToHex(address)) !== account) return [];
      const log = accountAbi.parseLog({ topics: topics.map(bytesToHex), data: bytesToHex(data) });
      return log == null ? [] : [log.name];
    });
    return { ok: true, result: [...abi.decodeFunctionResult(method, answer)], events };
  };
  const view = async (abi: Interface, to: string, method: string, values: readonly unknown[] = []) => {
    const outcome = await send(abi, to, "deployer", method, values);
    if (!outcome.ok) throw new Error(`${method} reverted: ${outcome.error}`);
    return outcome.result;
  };
  const call = (as: Person, method: string, ...values: unknown[]) => send(accountAbi, account, as, method, values);
  const holds = async (who: Person | "account" | "commerce") =>
    (await view(usdcAbi, token, "balanceOf", [who === "account" ? account : who === "commerce" ? commerce : people[who]]))[0] as bigint;
  const balance = async (customer: Customer, of = key) => {
    const [opened, start, limit, spent, deposited, held, committed, paid, withdrawn] = await view(accountAbi, account, "balances", [people[customer], of]);
    return { opened, start, limit, spent, deposited, held, committed, paid, withdrawn } as {
      opened: boolean; start: bigint; limit: bigint; spent: bigint; deposited: bigint; held: bigint; committed: bigint; paid: bigint; withdrawn: bigint;
    };
  };
  const job = async (customer: Customer, number: number, of = key) => {
    const [jobId, status, fee] = await view(accountAbi, account, "jobs", [people[customer], of, number]);
    return { jobId: jobId as bigint, status: Number(status), fee: fee as bigint };
  };
  const nonce = async (customer: Customer) => (await view(accountAbi, account, "nonces", [people[customer]]))[0] as bigint;
  const domain = { name: "BalanceAccount", version: "1", chainId: 1, verifyingContract: account };
  const head = [{ name: "customer", type: "address" }, { name: "key", type: "bytes32" }];
  const tail = [{ name: "nonce", type: "uint256" }, { name: "validBefore", type: "uint256" }];
  const signed = async (customer: Customer, type: string, fields: readonly { name: string; type: string }[], values: Record<string, unknown>, signer: Customer, validBefore: number) =>
    keys[signer].signTypedData(domain, { [type]: [...head, ...fields, ...tail] }, { customer: people[customer], ...values, nonce: await nonce(customer), validBefore });
  const authorized = async (customer: Customer, amount: bigint, with_: number, signer: Customer, of: string) => {
    const [depositNonce] = await view(accountAbi, account, "depositNonce", [of, with_]);
    return keys[signer].signTypedData(
      { name: "USDC", version: "2", chainId: 1, verifyingContract: token },
      { ReceiveWithAuthorization: ["from:address", "to:address", "value:uint256", "validAfter:uint256", "validBefore:uint256", "nonce:bytes32"].map((field) => ({ name: field.split(":")[0] ?? "", type: field.split(":")[1] ?? "" })) },
      { from: people[customer], to: account, value: amount, validAfter: now - 600, validBefore: now + 3600, nonce: depositNonce },
    );
  };

  return {
    account,
    commerce,
    get now() {
      return now;
    },
    advance: (seconds: number) => {
      now += seconds;
    },
    call,
    holds,
    balance,
    job,
    acp: (as: Person, method: string, ...values: unknown[]) => send(commerceAbi, commerce, as, method, values),
    mint: (customer: Customer, amount: bigint) => send(usdcAbi, token, "deployer", "mint", [people[customer], amount]),
    deposit: async (customer: Customer, amount: bigint, options: { salt?: number; signer?: Customer; of?: string; relayer?: Person } = {}) => {
      const with_ = options.salt ?? (salt += 1);
      const of = options.of ?? key;
      return call(options.relayer ?? "contractor", "depositWithAuthorization", people[customer], of, amount, with_, now - 600, now + 3600, await authorized(customer, amount, with_, options.signer ?? customer, of));
    },
    open: async (customer: Customer, limit: bigint, start: number, options: { signer?: Customer; validBefore?: number; relayer?: Person } = {}) => {
      const validBefore = options.validBefore ?? now + 3600;
      const signature = await signed(customer, "Open", [{ name: "limit", type: "uint64" }, { name: "start", type: "uint64" }], { key, limit, start }, options.signer ?? customer, validBefore);
      return { signature, outcome: await call(options.relayer ?? "contractor", "open", people[customer], key, limit, start, validBefore, signature) };
    },
    setLimit: async (customer: Customer, limit: bigint, signer: Customer = customer) => {
      const signature = await signed(customer, "Limit", [{ name: "limit", type: "uint64" }], { key, limit }, signer, now + 3600);
      return call("contractor", "setLimit", people[customer], key, limit, now + 3600, signature);
    },
    withdraw: async (customer: Customer, amount: bigint, options: { signer?: Customer; relayer?: Person } = {}) => {
      const signature = await signed(customer, "Withdraw", [{ name: "amount", type: "uint64" }], { key, amount }, options.signer ?? customer, now + 3600);
      return { signature, outcome: await call(options.relayer ?? "eve", "withdraw", people[customer], key, amount, now + 3600, signature) };
    },
    commit: (customer: Customer, number: number, fee: bigint, deadline: number, as: Person = "contractor", agent: string = people.ben) =>
      call(as, "commit", people[customer], key, number, agent, fee, deadline, issue),
    complete: (customer: Customer, number: number, as: Person = "contractor") => call(as, "complete", people[customer], key, number, evidence),
    giveBack: (customer: Customer, number: number, as: Person = "eve") => call(as, "giveBack", people[customer], key, number),
  };
};

type World = Awaited<ReturnType<typeof world>>;

const conserved = async (w: World, customers: readonly Customer[]) => {
  const books = await Promise.all(customers.map((customer) => w.balance(customer)));
  for (const b of books) expect(b.deposited).toBe(b.held + b.committed + b.paid + b.withdrawn);
  expect(await w.holds("account")).toBe(books.reduce((sum, b) => sum + b.held, 0n));
  expect(await w.holds("commerce")).toBe(books.reduce((sum, b) => sum + b.committed, 0n));
  expect(await w.holds("ben")).toBe(books.reduce((sum, b) => sum + b.paid, 0n));
};

const opened = async (amount = usdc(300), limit = usdc(200)) => {
  const w = await world();
  await w.mint("ana", amount);
  expect(await w.deposit("ana", amount)).toMatchObject({ ok: true });
  expect((await w.open("ana", limit, w.now)).outcome).toMatchObject({ ok: true });
  return w;
};

describe('A customer deposits into a balance (spec/balance/index.md, "Story: Deposit into a balance")', () => {
  it("holds what the customer authorized, relayed by anyone, again and again, keyed by depositor and repository", async () => {
    const w = await world();
    await w.mint("ana", usdc(500));
    expect(await w.deposit("ana", usdc(300), { relayer: "eve" })).toMatchObject({ ok: true, events: ["Deposited"] });
    expect(await w.deposit("ana", usdc(200))).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ deposited: usdc(500), held: usdc(500), committed: 0n, opened: false });
    expect(await w.balance("bob")).toMatchObject({ deposited: 0n, held: 0n });
    expect(await w.balance("ana", keyOf("repository 2"))).toMatchObject({ deposited: 0n });
    await conserved(w, ["ana"]);
  });

  it("refuses nothing, an authorization used before, another signer's, and one made for another repository", async () => {
    const w = await world();
    await w.mint("ana", usdc(500));
    expect(await w.deposit("ana", 0n)).toEqual(refused("ZeroAmount"));
    expect(await w.deposit("ana", usdc(100), { salt: 7 })).toMatchObject({ ok: true });
    expect(await w.deposit("ana", usdc(100), { salt: 7 })).toEqual(refused("TransferFailed"));
    expect(await w.deposit("ana", usdc(100), { signer: "bob" })).toEqual(refused("TransferFailed"));
    const forOther = await w.deposit("ana", usdc(100), { salt: 9, of: keyOf("repository 2") });
    expect(forOther).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ deposited: usdc(100) });
    expect(await w.balance("ana", keyOf("repository 2"))).toMatchObject({ deposited: usdc(100) });
  });
});

describe('The owner sets the limit (spec/balance/index.md, "Story: Set the limit")', () => {
  it("opens the balance with the owner's signed limit and window start, once, relayed by anyone, and takes no other signer, a used or expired signature or a start after now", async () => {
    const w = await world();
    expect((await w.open("ana", usdc(200), w.now + 1)).outcome).toEqual(refused("BadStart"));
    expect((await w.open("ana", usdc(200), w.now, { signer: "bob" })).outcome).toEqual(refused("BadSignature"));
    expect((await w.open("ana", usdc(200), w.now, { validBefore: w.now - 1 })).outcome).toEqual(refused("SignatureExpired"));
    const first = await w.open("ana", usdc(200), w.now - day, { relayer: "eve" });
    expect(first.outcome).toMatchObject({ ok: true, events: ["Opened"] });
    expect(await w.balance("ana")).toMatchObject({ opened: true, limit: usdc(200), start: BigInt(w.now - day), spent: 0n });
    expect(await w.call("eve", "open", people.ana, key, usdc(200), w.now - day, w.now + 3600, first.signature)).toEqual(refused("AlreadyOpened"));
    expect((await w.open("ana", usdc(900), w.now)).outcome).toEqual(refused("AlreadyOpened"));
  });

  it("applies a new limit at once, keeping the window and what it spent, and hires nothing more once the limit is under what was spent", async () => {
    const w = await opened();
    expect(await w.setLimit("ana", usdc(50))).toMatchObject({ ok: true, events: ["LimitSet"] });
    expect(await w.setLimit("ana", usdc(200), "bob")).toEqual(refused("BadSignature"));
    expect(await w.setLimit("bob", usdc(200))).toEqual(refused("NotOpened"));
    const start = (await w.balance("ana")).start;
    expect(await w.setLimit("ana", usdc(150))).toMatchObject({ ok: true });
    expect(await w.commit("ana", 1, usdc(100), w.now + day)).toMatchObject({ ok: true });
    expect(await w.setLimit("ana", usdc(60))).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ limit: usdc(60), spent: usdc(100), committed: usdc(100), start });
    expect(await w.commit("ana", 2, usdc(10), w.now + day)).toEqual(refused("FeeOverLimit"));
    expect((await w.job("ana", 1)).status).toBe(JobStatus.Open);
  });
});

describe('The Contractor hires from a balance (spec/balance/index.md, "Story: Hire from a balance")', () => {
  it("opens an ERC-8183 job funded from what the balance holds, within the limit and with a deadline within the window", async () => {
    const w = await opened();
    expect(await w.commit("ana", 1, usdc(100), w.now + 2 * day)).toMatchObject({ ok: true, events: ["Committed"] });
    expect(await w.balance("ana")).toMatchObject({ held: usdc(200), committed: usdc(100), spent: usdc(100) });
    expect(await w.job("ana", 1)).toMatchObject({ status: JobStatus.Open, fee: usdc(100) });
    await conserved(w, ["ana"]);
    expect(await w.commit("ana", 2, usdc(100), w.now + week + 1)).toEqual(refused("BadDeadline"));
    expect(await w.commit("ana", 2, usdc(100), w.now)).toEqual(refused("BadDeadline"));
    expect(await w.commit("ana", 2, usdc(100), w.now + week)).toMatchObject({ ok: true });
    expect(await w.commit("ana", 3, usdc(1), w.now + day)).toEqual(refused("FeeOverLimit"));
  });

  it("refuses anyone but the Contractor, a balance not opened, job zero or a taken job, no agent, a fee of nothing, over the per-job cap or over what is held", async () => {
    const w = await opened(usdc(150), usdc(500));
    expect(await w.commit("ana", 1, usdc(50), w.now + day, "eve")).toEqual(refused("NotContractor"));
    expect(await w.commit("bob", 1, usdc(50), w.now + day)).toEqual(refused("NotOpened"));
    expect(await w.commit("ana", 0, usdc(50), w.now + day)).toEqual(refused("NoSuchJob"));
    expect(await w.commit("ana", 1, usdc(50), w.now + day, "contractor", "0x" + "00".repeat(20))).toEqual(refused("NoAgent"));
    expect(await w.commit("ana", 1, 0n, w.now + day)).toEqual(refused("ZeroAmount"));
    expect(await w.commit("ana", 1, usdc(101), w.now + day)).toEqual(refused("FeeOverJobCap"));
    expect(await w.commit("ana", 1, usdc(100), w.now + day)).toMatchObject({ ok: true });
    expect(await w.commit("ana", 1, usdc(10), w.now + day)).toEqual(refused("JobTaken"));
    expect(await w.commit("ana", 2, usdc(51), w.now + day)).toEqual(refused("FeeOverHeld"));
  });

  it("starts the next window with nothing spent, seven days after the last, however long nobody hired", async () => {
    const w = await opened(usdc(600), usdc(100));
    const start = Number((await w.balance("ana")).start);
    expect(await w.commit("ana", 1, usdc(100), w.now + day)).toMatchObject({ ok: true });
    w.advance(week - 1);
    expect(await w.commit("ana", 2, usdc(1), w.now + 1)).toEqual(refused("FeeOverLimit"));
    w.advance(1);
    expect(await w.commit("ana", 2, usdc(100), w.now + day)).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ start: BigInt(start + week), spent: usdc(100), committed: usdc(200) });
    w.advance(3 * week + day);
    expect(await w.commit("ana", 3, usdc(60), w.now + week)).toEqual(refused("BadDeadline"));
    expect(await w.commit("ana", 3, usdc(60), start + 5 * week)).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ start: BigInt(start + 4 * week), spent: usdc(60) });
  });

  it("commits at most the daily cap across every balance, and lets only the owner hand the Contractor's role to another key", async () => {
    const w = await opened(usdc(600), usdc(600));
    expect(await w.commit("ana", 1, usdc(100), w.now + day)).toMatchObject({ ok: true });
    expect(await w.commit("ana", 2, usdc(100), w.now + day)).toMatchObject({ ok: true });
    expect(await w.commit("ana", 3, usdc(51), w.now + day)).toEqual(refused("OverDayCap"));
    w.advance(day);
    expect(await w.call("contractor", "setContractor", people.next)).toEqual(refused("NotOwner"));
    expect(await w.call("owner", "setContractor", people.next)).toMatchObject({ ok: true, events: ["ContractorChanged"] });
    expect(await w.commit("ana", 3, usdc(51), w.now + day)).toEqual(refused("NotContractor"));
    expect(await w.commit("ana", 3, usdc(51), w.now + day, "next")).toMatchObject({ ok: true });
  });
});

describe('The Contractor pays a job (spec/balance/index.md, "Story: Check, merge and pay a job")', () => {
  it("pays the agent once the Contractor completes the job with the merge as its reason, books it paid, and never pays or gives it back again", async () => {
    const w = await opened();
    await w.commit("ana", 1, usdc(100), w.now + day);
    const { jobId } = await w.job("ana", 1);
    expect(await w.complete("ana", 1, "eve")).toEqual(refused("NotContractor"));
    expect(await w.acp("ben", "submit", jobId, deliverable, "0x")).toMatchObject({ ok: true });
    expect(await w.complete("ana", 1)).toMatchObject({ ok: true, events: ["Paid"] });
    expect(await w.holds("ben")).toBe(usdc(100));
    expect(await w.balance("ana")).toMatchObject({ held: usdc(200), committed: 0n, paid: usdc(100) });
    expect(await w.complete("ana", 1)).toEqual(refused("NotOpen"));
    w.advance(day + grace + 1);
    expect(await w.giveBack("ana", 1)).toEqual(refused("NotOpen"));
    expect(await w.complete("ana", 2)).toEqual(refused("NotOpen"));
    await conserved(w, ["ana"]);
  });
});

describe('The customer gets a fee back (spec/balance/index.md, "Story: Get a fee back")', () => {
  it("gives back the fee of a job not paid by its deadline and three days of grace, whoever asks, once; it is held again and still counts in the window", async () => {
    const w = await opened(usdc(300), usdc(200));
    await w.commit("ana", 1, usdc(100), w.now + day);
    w.advance(day + grace - 1);
    expect(await w.giveBack("ana", 1)).toEqual(refused("NotDue"));
    w.advance(1);
    expect(await w.giveBack("ana", 1, "eve")).toMatchObject({ ok: true, events: ["GivenBack"] });
    expect(await w.balance("ana")).toMatchObject({ held: usdc(300), committed: 0n, paid: 0n, spent: usdc(100) });
    expect((await w.job("ana", 1)).status).toBe(JobStatus.GivenBack);
    expect(await w.giveBack("ana", 1)).toEqual(refused("NotOpen"));
    expect(await w.complete("ana", 1)).toEqual(refused("NotOpen"));
    expect(await w.commit("ana", 2, usdc(100), w.now + day)).toMatchObject({ ok: true });
    expect(await w.commit("ana", 3, usdc(1), w.now + day)).toEqual(refused("FeeOverLimit"));
    await conserved(w, ["ana"]);
  });

  it("books a fee back that someone claimed from the kernel directly", async () => {
    const w = await opened();
    await w.commit("ana", 1, usdc(100), w.now + day);
    w.advance(day + grace);
    expect(await w.acp("eve", "claimRefund", (await w.job("ana", 1)).jobId)).toMatchObject({ ok: true });
    expect(await w.giveBack("ana", 1)).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ held: usdc(300), committed: 0n });
    await conserved(w, ["ana"]);
  });
});

describe('The owner withdraws (spec/balance/index.md, "Story: Withdraw what no job holds")', () => {
  it("pays the owner what they signed for, relayed by anyone, only from what no job holds, and takes no other signer or a signature twice", async () => {
    const w = await opened();
    await w.commit("ana", 1, usdc(100), w.now + day);
    expect((await w.withdraw("ana", usdc(201))).outcome).toEqual(refused("OverHeld"));
    expect((await w.withdraw("ana", 0n)).outcome).toEqual(refused("ZeroAmount"));
    expect((await w.withdraw("ana", usdc(50), { signer: "bob" })).outcome).toEqual(refused("BadSignature"));
    const first = await w.withdraw("ana", usdc(150), { relayer: "eve" });
    expect(first.outcome).toMatchObject({ ok: true, events: ["Withdrawn"] });
    expect(await w.holds("ana")).toBe(usdc(150));
    expect(await w.holds("eve")).toBe(0n);
    expect(await w.call("eve", "withdraw", people.ana, key, usdc(150), w.now + 3600, first.signature)).toEqual(refused("OverHeld"));
    expect(await w.call("eve", "withdraw", people.ana, key, usdc(50), w.now + 3600, first.signature)).toEqual(refused("BadSignature"));
    expect((await w.withdraw("ana", usdc(50))).outcome).toMatchObject({ ok: true });
    expect(await w.balance("ana")).toMatchObject({ held: 0n, committed: usdc(100), withdrawn: usdc(200) });
    await conserved(w, ["ana"]);
  });

  it("lets an owner who never set a limit withdraw everything", async () => {
    const w = await world();
    await w.mint("bob", usdc(40));
    await w.deposit("bob", usdc(40));
    expect((await w.withdraw("bob", usdc(40))).outcome).toMatchObject({ ok: true });
    expect(await w.holds("bob")).toBe(usdc(40));
    await conserved(w, ["bob"]);
  });
});

describe('The money adds up (spec/balance/index.md, "Every cent deposited is held, committed, paid or withdrawn, and what is committed is exactly the fees of the jobs still open")', () => {
  it("keeps every balance conserved, the contracts holding exactly what is held and committed, over random calls", async () => {
    const w = await world();
    let seed = 20261212;
    const random = (below: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % below;
    };
    const customers = ["ana", "bob"] as const;
    for (const customer of customers) {
      await w.mint(customer, usdc(2_000));
      await w.open(customer, usdc(120), w.now);
    }
    let next = 1;
    for (let step = 0; step < 200; step += 1) {
      const customer = customers[random(2)] ?? "ana";
      const number = 1 + random(next);
      const action = random(7);
      if (action === 0) await w.deposit(customer, usdc(1 + random(150)));
      if (action === 1) await w.commit(customer, (next += 1), usdc(1 + random(110)), w.now + 1 + random(week));
      if (action === 2) {
        await w.acp("ben", "submit", (await w.job(customer, number)).jobId, deliverable, "0x");
        await w.complete(customer, number);
      }
      if (action === 3) await w.giveBack(customer, number);
      if (action === 4) await w.withdraw(customer, usdc(1 + random(200)));
      if (action === 5) await w.setLimit(customer, usdc(random(300)));
      if (action === 6) w.advance(random(3 * day));
      await conserved(w, customers);
    }
    const books = await Promise.all(customers.map((customer) => w.balance(customer)));
    expect(books.some((b) => b.paid > 0n)).toBe(true);
    expect(books.some((b) => b.withdrawn > 0n)).toBe(true);
  });
});
