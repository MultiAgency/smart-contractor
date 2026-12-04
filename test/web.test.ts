import { proto } from "@hiero-ledger/proto";
import { AccountId, TokenId, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";
import { budgetId, parseRepository } from "../web/contractor.ts";

const repository = (input: string) => {
  const parsed = parseRepository(input);
  if (parsed === undefined) throw new Error(`not a repository: ${input}`);
  return parsed;
};

describe('Pay the retainer from the landing page (spec/index.md, "Story: Pay the retainer")', () => {
  it("names a short repository's budget for the week, in full", () => {
    expect(budgetId(repository("https://github.com/MultiAgency/smart-contractor"), new Date("2026-12-04T12:00:00Z"))).toBe("multiagency-smart-contractor-2026-49");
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
    expect(Buffer.from(proto.TransactionBody.encode(body).finish()).toString("hex")).toBe(Buffer.from(submittedBody!).toString("hex"));
  });
});
