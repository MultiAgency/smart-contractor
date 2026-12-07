import { proto } from "@hiero-ledger/proto";
import { AccountId, TokenId, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { EXPIRY_MARGIN_MS, REFUND_GAS, SETTLE_GAS, STOP_GAS, budgetsData, commitData, completable, completeData, dueRefunds, accountBudgetOf, accountSettledOf, evidenceOf, evmAddress, expiredAtOf, fundingCalls, fundingRefusal, getJobData, jobStatusOf, jobsData, parseEvidence, refundRefusal, refundUncommittedData, settleData, stopCall, submitData, weekEnd } from "../src/hedera/calls.ts";
import { budgetPage, repositoryOfBudget } from "../web/books.ts";
import { currentBudget } from "../web/contractor.ts";
import { budgetId, parseRepository } from "../web/contractor.ts";
import { isBudgetOf, legacyBudgetId } from "../src/github/repository.ts";
import { isOpenJob, issueOf } from "../src/github/issues.ts";

const repository = (input: string) => {
  const parsed = parseRepository(input);
  if (parsed === undefined) throw new Error(`not a repository: ${input}`);
  return parsed;
};

describe('Pay the retainer from the landing page (spec/index.md, "Story: Pay the retainer")', () => {
  it("names a short repository's budget for the week, in full", () => {
    expect(budgetId(repository("https://github.com/MultiAgency/smart-contractor"), new Date("2026-12-04T12:00:00Z"))).toBe("multiagency.smart-contractor-2026-49");
  });

  it("knows a repository's budget in any week and by its legacy name, and never another repository's", () => {
    const own = repository("https://github.com/MultiAgency/smart-contractor");
    const long = repository(`${"o".repeat(39)}/${"a".repeat(38)}1`);
    const other = repository(`${"o".repeat(39)}/${"a".repeat(38)}2`);
    const weeks = [new Date("2026-12-04T12:00:00Z"), new Date("2027-03-10T12:00:00Z")];
    expect(weeks.flatMap((week) => [isBudgetOf(own, budgetId(own, week)), isBudgetOf(long, budgetId(long, week))])).toEqual([true, true, true, true]);
    expect(isBudgetOf(own, "multiagency-smart-contractor-2026-49")).toBe(true);
    expect(isBudgetOf(own, "multiagency-smart-contractor-2026-50")).toBe(false);
    expect([isBudgetOf(other, budgetId(long, weeks[0])), isBudgetOf(own, budgetId(repository("acme/app"), weeks[0])), isBudgetOf(own, "multiagency.smart-contractor")]).toEqual([false, false, false]);
  });

  it("keeps the week, and keeps repositories apart, when owner and repository are each 39 characters", () => {
    const owner = "o".repeat(39);
    const one = repository(`${owner}/${"a".repeat(38)}1`);
    const two = repository(`${owner}/${"a".repeat(38)}2`);
    const thisWeek = new Date("2026-12-04T12:00:00Z");
    const nextWeek = new Date("2026-12-11T12:00:00Z");
    const ids = [budgetId(one, thisWeek), budgetId(one, nextWeek), budgetId(two, thisWeek)];
    expect(ids.map((id) => id.length <= 64 && /^[a-z0-9._-]+$/.test(id))).toEqual([true, true, true]);
    expect(ids.map((id) => id.slice(-8))).toEqual(["-2026-49", "-2026-50", "-2026-49"]);
    expect(new Set(ids).size).toBe(3);
  });

  it("never gives two repositories one budget, however their owners and names split around a hyphen", () => {
    const week = new Date("2026-12-04T12:00:00Z");
    const long = "r".repeat(60);
    const ids = ["foo/bar-baz", "foo-bar/baz", "a/b.c", `o/${long}`, `o/${long}x`, `o/_${long.slice(0, 50)}`].map((input) => budgetId(repository(input), week));
    expect(ids.slice(0, 3)).toEqual(["foo.bar-baz-2026-49", "foo-bar.baz-2026-49", "a.b.c-2026-49"]);
    expect(ids.every((id) => id.length <= 64 && /^[a-z0-9._-]+$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect([parseRepository("foo.bar/baz"), parseRepository("-foo/baz"), parseRepository("foo/..")]).toEqual([undefined, undefined, undefined]);
  });

  it("keeps a budget named <owner>-<repo> only in the last week budgets were named so", () => {
    expect(legacyBudgetId(repository("acme/app"), new Date("2026-12-04T12:00:00Z"))).toBe("acme-app-2026-49");
    expect(legacyBudgetId(repository("acme/app"), new Date("2026-12-11T12:00:00Z"))).toBeUndefined();
  });

  it("sends an old /budget link to the repository's page only when that page shows the same budget", () => {
    const nextWeek = new Date("2026-12-11T12:00:00Z");
    expect(budgetPage(null, nextWeek)).toBe("/r");
    expect(budgetPage("acme.widgets-2026-50", nextWeek)).toBe("/r/acme/widgets");
    expect(budgetPage("acme.widgets-2026-49", nextWeek)).toBe("/r?id=acme.widgets-2026-49");
    expect(budgetPage("acme.widgets-2026-49", new Date("2026-12-04T12:00:00Z"))).toBe("/r?id=acme.widgets-2026-49");
    expect(budgetPage("acme-widgets-2026-49", nextWeek)).toBe("/r?id=acme-widgets-2026-49");
    expect(repositoryOfBudget("acme.my.widgets-2026-50")).toEqual(repository("acme/my.widgets"));
    expect(repositoryOfBudget("acme-widgets-2026-49")).toBeUndefined();
  });

  it("pays into the budget under its old name only when that one holds this week's retainer, reading both names at once", async () => {
    const week49 = new Date("2026-12-04T12:00:00Z");
    const asked: string[] = [];
    const reader = (retainers: Record<string, number>) => (id: string) => {
      asked.push(id);
      return Promise.resolve({ budget: { retainer: retainers[id] ?? 0 } });
    };
    expect((await currentBudget(repository("acme/app"), week49, reader({ "acme-app-2026-49": 800 }))).id).toBe("acme-app-2026-49");
    expect((await currentBudget(repository("acme/app"), week49, reader({}))).id).toBe("acme.app-2026-49");
    expect((await currentBudget(repository("acme/app"), week49, async (id) => (id === "acme-app-2026-49" ? { budget: { retainer: 800 } } : Promise.reject(new Error("down"))))).id).toBe("acme-app-2026-49");
    expect(asked).toEqual(["acme.app-2026-49", "acme-app-2026-49", "acme.app-2026-49", "acme-app-2026-49"]);
    expect((await currentBudget(repository("acme/app"), new Date("2026-12-11T12:00:00Z"), reader({}))).id).toBe("acme.app-2026-50");
  });

  it("has the wallet sign exactly the bytes the Hedera SDK submits", () => {
    const usdc = TokenId.fromString("0.0.429274");
    const node = AccountId.fromString("0.0.3");
    const transfer = new TransferTransaction()
      .setTransactionId(TransactionId.generate(AccountId.fromString("0.0.7162784")))
      .setNodeAccountIds([node])
      .addTokenTransfer(usdc, AccountId.fromString("0.0.11716642"), -8_000_000n)
      .addTokenTransfer(usdc, AccountId.fromString("0.0.11716572"), 8_000_000n)
      .freeze();
    const [submitted] = proto.TransactionList.decode(transfer.toBytes()).transactionList;
    const submittedBody = proto.SignedTransaction.decode(submitted.signedTransactionBytes!).bodyBytes;
    const body = (transfer as unknown as { _makeTransactionBody(node: AccountId): proto.ITransactionBody })._makeTransactionBody(node);
    expect(Buffer.from(proto.TransactionBody.encode(body).finish()).toString("hex")).toBe(Buffer.from(submittedBody).toString("hex"));
  });
});

const ACCOUNT_ID = "0.0.6006";
const USDC_ID = "0.0.429274";
const BUDGET_KEY = "ab".repeat(32);
const NOW = 1_800_000_000;
const signable = () => fundingCalls({ usdc: USDC_ID, account: ACCOUNT_ID, budgetKey: BUDGET_KEY, units: 5_000_000n, periodEnd: NOW + 86_400 });
const expected = { usdc: USDC_ID, account: ACCOUNT_ID, budgetKey: BUDGET_KEY, units: 5_000_000n };

describe('Fund a budget from the landing page (spec/index.md, "Story: Fund a budget")', () => {
  const accountAbi = new Interface([
    "function fund(bytes32 budgetKey, uint64 amount, uint64 periodEnd)",
    "function commit(address customer, bytes32 budgetKey, uint32 job, address agent, uint64 fee, uint64 deadline, string description)",
    "function complete(address customer, bytes32 budgetKey, uint32 job, bytes32 reason)",
    "function settle(address customer, bytes32 budgetKey, uint32 job)",
    "function submit(uint256 jobId, bytes32 deliverable, bytes optParams)",
    "function jobs(address customer, bytes32 budgetKey, uint32 job) view returns (uint256 jobId, uint8 status, uint64 fee)",
    "function getJob(uint256 jobId) view returns ((uint256 id, address client, address provider, address evaluator, string description, uint256 budget, uint256 expiredAt, uint8 status, address hook))",
    "function approve(address spender, uint256 amount)",
  ]);

  it("encodes the approval, the funding, the commit, the ERC-8183 submit and complete, and the job views as the contracts' ABIs do", () => {
    const [approve, fund] = signable();
    const account = `0x${"0".repeat(36)}1776`;
    expect(evmAddress(ACCOUNT_ID)).toBe(account);
    expect(approve).toMatchObject({ contractId: USDC_ID, data: accountAbi.encodeFunctionData("approve", [account, 5_000_000n]) });
    expect(fund).toMatchObject({ contractId: ACCOUNT_ID, data: accountAbi.encodeFunctionData("fund", [`0x${BUDGET_KEY}`, 5_000_000n, NOW + 86_400]) });
    const agent = evmAddress("0.0.7777")!;
    const customer = `0x${"c1".repeat(20)}`;
    for (const description of ["", "Smart Contractor budget acme-app-2026-49 job 3", "x".repeat(32), "é".repeat(40)]) {
      expect(commitData(customer, BUDGET_KEY, 3, agent, 2_000_000n, NOW, description)).toBe(accountAbi.encodeFunctionData("commit", [customer, `0x${BUDGET_KEY}`, 3, agent, 2_000_000n, NOW, description]));
    }
    expect(completeData(customer, BUDGET_KEY, 2 ** 32 - 1, "cd".repeat(32))).toBe(accountAbi.encodeFunctionData("complete", [customer, `0x${BUDGET_KEY}`, 2 ** 32 - 1, `0x${"cd".repeat(32)}`]));
    expect(submitData(7n, "ef".repeat(32))).toBe(accountAbi.encodeFunctionData("submit", [7n, `0x${"ef".repeat(32)}`, "0x"]));
    expect(settleData(customer, BUDGET_KEY, 3)).toBe(accountAbi.encodeFunctionData("settle", [customer, `0x${BUDGET_KEY}`, 3]));
    expect(jobsData(customer, BUDGET_KEY, 3)).toBe(accountAbi.encodeFunctionData("jobs", [customer, `0x${BUDGET_KEY}`, 3]));
    expect(getJobData(7n)).toBe(accountAbi.encodeFunctionData("getJob", [7n]));
    const answered = accountAbi.encodeFunctionResult("getJob", [[7n, customer, agent, customer, "a job", 2_000_000n, NOW, 2, `0x${"00".repeat(20)}`]]);
    expect(jobStatusOf(answered)).toBe(2);
    expect(jobStatusOf("0x")).toBeUndefined();
    expect([1, 2, 3].map((status) => accountSettledOf(accountAbi.encodeFunctionResult("jobs", [7n, status, 2_000_000n])))).toEqual([false, true, true]);
    expect(accountSettledOf("0x")).toBeUndefined();
  });

  it("signs the approval and the funding exactly as the customer entered them", () => {
    expect(fundingRefusal(signable(), expected, NOW)).toBeUndefined();
  });

  it("refuses an approval to another spender, a larger amount, an unknown function, another budget and a period already over, and signs nothing", () => {
    const [approve, fund] = signable();
    const stranger = { ...approve, data: approve.data.replace(evmAddress(ACCOUNT_ID)!.slice(2), evmAddress("0.0.6666")!.slice(2)) };
    const larger = fundingCalls({ usdc: USDC_ID, account: ACCOUNT_ID, budgetKey: BUDGET_KEY, units: 50_000_000n, periodEnd: NOW + 86_400 });
    const unknown = { ...approve, data: `0xa9059cbb${approve.data.slice(10)}` };
    const otherBudget = fundingCalls({ usdc: USDC_ID, account: ACCOUNT_ID, budgetKey: "cd".repeat(32), units: 5_000_000n, periodEnd: NOW + 86_400 });
    const over = fundingCalls({ usdc: USDC_ID, account: ACCOUNT_ID, budgetKey: BUDGET_KEY, units: 5_000_000n, periodEnd: NOW });
    const refusals = [
      fundingRefusal([stranger, fund], expected, NOW),
      fundingRefusal(larger, expected, NOW),
      fundingRefusal([unknown, fund], expected, NOW),
      fundingRefusal([approve, { ...fund, contractId: "0.0.6666" }], expected, NOW),
      fundingRefusal(otherBudget, expected, NOW),
      fundingRefusal(over, expected, NOW),
      fundingRefusal([approve], expected, NOW),
      fundingRefusal([fund, approve], expected, NOW),
    ];
    expect(refusals).toEqual([
      `the approval names spender ${evmAddress("0.0.6666")}, not the client account ${evmAddress(ACCOUNT_ID)}`,
      "the approval is for 50000000 units, not the 5000000 entered",
      "Approve USDC calls a function the Contractor never asks a customer to sign",
      "the second call must be the client account's fund, not fund on 0.0.6666",
      "the funding names another budget",
      "the funding's period is already over",
      "expected two calls, the approval and the funding, not 1",
      "the first call must be USDC's approve, not fund on 0.0.6006",
    ]);
  });

  it("funds a budget until the end of the ISO week its id names", () => {
    expect(weekEnd("multiagency-smart-contractor-2026-49")).toBe(Date.parse("2026-12-07T00:00:00Z") / 1000);
    expect(weekEnd("acme-app-2027-01")).toBe(Date.parse("2027-01-11T00:00:00Z") / 1000);
    expect(weekEnd("acme-app")).toBeUndefined();
  });
});

describe('Release a build fee with the evidence of its merge (spec/index.md, "Story: Pay what is owed")', () => {
  it("hashes the pull request's link, merge commit and merge time, and takes only a GitHub pull request, a full SHA and a time", async () => {
    const merge = { pullRequest: "https://github.com/acme/app/pull/12", mergeCommit: "a".repeat(40), mergedAt: "2026-12-06T10:00:00Z" };
    expect(parseEvidence(merge)).toEqual(merge);
    expect(await evidenceOf(merge)).toBe(createHash("sha256").update(`${merge.pullRequest}\n${merge.mergeCommit}\n${merge.mergedAt}`).digest("hex"));
    expect([
      parseEvidence({ ...merge, pullRequest: "https://example.com/acme/app/pull/12" }),
      parseEvidence({ ...merge, mergeCommit: "abc" }),
      parseEvidence({ ...merge, mergedAt: "yesterday" }),
    ]).toEqual([undefined, undefined, undefined]);
  });
  it("completes a job only while a call signed now, valid 180 seconds, still lands before its ERC-8183 job expires", () => {
    const expiresAt = 1_800_000_000_000;
    expect(EXPIRY_MARGIN_MS).toBeGreaterThan(180_000);
    expect([expiresAt - EXPIRY_MARGIN_MS - 1, expiresAt - EXPIRY_MARGIN_MS, expiresAt - 180_000, expiresAt].map((now) => completable(now, expiresAt))).toEqual([true, false, false, false]);
  });
});

describe('Get back what is not spent (spec/index.md, "Story: Get back what is not spent"; spec/index.md, "Nobody has to ask for what is not spent")', () => {
  const accountAbi = new Interface([
    "function refundUncommitted(address customer, bytes32 budget)",
    "function stop(bytes32 budget)",
    "function budgets(address customer, bytes32 budget) view returns (uint8 status, uint64 periodEnd, uint64 funded, uint64 uncommitted, uint64 committed, uint64 released, uint64 refunded)",
    "function getJob(uint256 jobId) view returns ((uint256 id, address client, address provider, address evaluator, string description, uint256 budget, uint256 expiredAt, uint8 status, address hook))",
  ]);
  const customer = `0x${"c1".repeat(20)}`;
  const active = { status: 1, periodEnd: NOW, uncommitted: 3_000_000n };
  const refund = { label: "Refund what no job holds", contractId: ACCOUNT_ID, data: refundUncommittedData(customer, BUDGET_KEY), gas: REFUND_GAS };
  const settle = (job: number) => ({ label: `Settle job ${job}`, contractId: ACCOUNT_ID, data: settleData(customer, BUDGET_KEY, job), gas: SETTLE_GAS });

  it("encodes the refund and the stop, and reads the budget and a job's expiry as the client account's and the kernel's ABIs do", () => {
    expect(refundUncommittedData(customer, BUDGET_KEY)).toBe(accountAbi.encodeFunctionData("refundUncommitted", [customer, `0x${BUDGET_KEY}`]));
    expect(stopCall(ACCOUNT_ID, BUDGET_KEY)).toEqual({ label: "Stop the budget", contractId: ACCOUNT_ID, data: accountAbi.encodeFunctionData("stop", [`0x${BUDGET_KEY}`]), gas: STOP_GAS });
    expect(() => stopCall("account", BUDGET_KEY)).toThrow();
    expect(budgetsData(customer, BUDGET_KEY)).toBe(accountAbi.encodeFunctionData("budgets", [customer, `0x${BUDGET_KEY}`]));
    expect(accountBudgetOf(accountAbi.encodeFunctionResult("budgets", [1, NOW, 5_000_000n, 3_000_000n, 2_000_000n, 0n, 0n]))).toEqual(active);
    expect(accountBudgetOf("0x")).toBeUndefined();
    expect(expiredAtOf(accountAbi.encodeFunctionResult("getJob", [[7n, customer, customer, customer, "a job", 2_000_000n, NOW, 1, `0x${"00".repeat(20)}`]]))).toBe(NOW);
    expect(expiredAtOf("0x")).toBeUndefined();
  });

  it("offers the refund once the period is over with something uncommitted, and the settle of each job whose fee comes back: rejected, expired, or past its expiry, never open or completed", () => {
    expect(dueRefunds(ACCOUNT_ID, customer, BUDGET_KEY, active, [], NOW)).toEqual([]);
    expect(dueRefunds(ACCOUNT_ID, customer, BUDGET_KEY, active, [], NOW + 1)).toEqual([refund]);
    expect(dueRefunds(ACCOUNT_ID, customer, BUDGET_KEY, { ...active, uncommitted: 0n }, [], NOW + 1)).toEqual([]);
    expect(dueRefunds(ACCOUNT_ID, customer, BUDGET_KEY, { ...active, status: 4 }, [], NOW + 1)).toEqual([]);
    const jobs = [0, 1, 2, 3, 4, 5].map((status) => ({ job: status + 1, status, expiredAt: NOW + 10 }));
    expect(dueRefunds(ACCOUNT_ID, customer, BUDGET_KEY, active, jobs, NOW)).toEqual([settle(5), settle(6)]);
    expect(dueRefunds(ACCOUNT_ID, customer, BUDGET_KEY, active, jobs, NOW + 10)).toEqual([refund, settle(2), settle(3), settle(5), settle(6)]);
  });

  it("signs only the client account's own refund and settle of this budget, at the gas the Contractor sets", () => {
    expect(refundRefusal([refund, settle(3)], ACCOUNT_ID, BUDGET_KEY)).toBeUndefined();
    expect(refundRefusal([{ ...refund, contractId: "0.0.9999" }], ACCOUNT_ID, BUDGET_KEY)).toContain("not the client account");
    expect(refundRefusal([{ ...settle(3), data: settleData(customer, "cd".repeat(32), 3) }], ACCOUNT_ID, BUDGET_KEY)).toContain("not for this budget");
    expect(refundRefusal([{ ...refund, gas: 5_000_000 }], ACCOUNT_ID, BUDGET_KEY)).toContain("gas");
    expect(refundRefusal([{ ...refund, data: getJobData(7n) }], ACCOUNT_ID, BUDGET_KEY)).toContain("other than the client account's refundUncommitted or settle");
  });
});

describe(`Read GitHub for the public pages through the Contractor (spec/index.md, "Story: Reach the Contractor over HTTP"; spec/index.md, "The public pages read a repository's issues through the Contractor, only for a public repository with the App")`, () => {
  it("never asks GitHub's API from the browser", () => {
    const pages = readdirSync(new URL("../web/", import.meta.url), { recursive: true, encoding: "utf8" }).filter((file) => /\.(tsx?|html)$/.test(file));
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.filter((file) => readFileSync(new URL(`../web/${file}`, import.meta.url), "utf8").match(/api\.github\.com/) !== null)).toEqual([]);
  });

  it("shows an issue as GitHub answers it, never a pull request, and an open job only while it is open and agent-ready", () => {
    const raw = { number: 7, title: "Dark mode", html_url: "https://github.com/acme/app/issues/7", repository_url: "https://api.github.com/repos/Acme/app", state: "open", labels: [{ name: "agent-ready" }, "bug"], user: null, body: null, updated_at: "2026-12-06T00:00:00Z", comments: 2 };
    const issue = issueOf(raw);
    expect(issue).toEqual({ owner: "Acme", repo: "app", number: 7, author: "", title: "Dark mode", url: raw.html_url, body: "", labels: ["agent-ready", "bug"], state: "open", updated: raw.updated_at, comments: 2 });
    expect([issueOf({ ...raw, pull_request: {} }), issueOf({ ...raw, number: "7" }), issueOf(null)]).toEqual([undefined, undefined, undefined]);
    expect([isOpenJob(issue!), isOpenJob({ ...issue!, state: "closed" }), isOpenJob({ ...issue!, labels: ["bug"] })]).toEqual([true, false, false]);
  });
});
