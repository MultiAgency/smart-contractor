import { afterEach, describe, expect, it, vi } from "vitest";
import { caughtUp, credited, mirrorTransactionId } from "../src/chain.ts";

const transaction = "0.0.7162784@1796319622.6766657";
const payment = { payTo: "0.0.11716572", asset: "0.0.0", amount: "3831418" };

function mirror(...responses: (object | number)[]) {
  const fetch = vi.fn(async () => {
    const next = responses.shift()!;
    return typeof next === "number" ? new Response(null, { status: next }) : Response.json(next);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const record = (result: string, transfers: { account: string; amount: number }[]) => ({
  transactions: [{ nonce: 0, scheduled: false, result, transfers, token_transfers: [] }],
});

afterEach(() => vi.unstubAllGlobals());

describe("mirrorTransactionId", () => {
  it("pads the nanoseconds", () => {
    expect(mirrorTransactionId(transaction)).toBe("0.0.7162784-1796319622-006766657");
  });
});

describe("credited", () => {
  it("is true when the transaction succeeded and paid the Secretary", async () => {
    const fetch = mirror(record("SUCCESS", [{ account: "0.0.11716642", amount: -3831418 }, { account: "0.0.11716572", amount: 3831418 }]));
    expect(await credited("hedera:testnet", transaction, payment, 1)).toBe(true);
    expect(fetch).toHaveBeenCalledWith("https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.7162784-1796319622-006766657");
  });

  it("is false when it failed, or paid less, or paid someone else", async () => {
    mirror(record("INSUFFICIENT_PAYER_BALANCE", []));
    expect(await credited("hedera:testnet", transaction, payment, 1)).toBe(false);
    mirror(record("SUCCESS", [{ account: "0.0.11716572", amount: 100 }]));
    expect(await credited("hedera:testnet", transaction, payment, 1)).toBe(false);
    mirror(record("SUCCESS", [{ account: "0.0.999", amount: 3831418 }]));
    expect(await credited("hedera:testnet", transaction, payment, 1)).toBe(false);
  });

  it("reads token transfers for a token payment", async () => {
    mirror({
      transactions: [
        { nonce: 0, scheduled: false, result: "SUCCESS", transfers: [], token_transfers: [{ token_id: "0.0.429274", account: "0.0.11716572", amount: 2000 }] },
      ],
    });
    expect(await credited("hedera:testnet", transaction, { ...payment, asset: "0.0.429274", amount: "2000" }, 1)).toBe(true);
  });

  it("is undefined while the mirror node has not published it", async () => {
    vi.useFakeTimers();
    mirror(404, 404);
    const result = credited("hedera:testnet", transaction, payment, 2);
    await vi.runAllTimersAsync();
    expect(await result).toBeUndefined();
    vi.useRealTimers();
  });
});

describe("caughtUp", () => {
  const block = (to: string) => ({ blocks: [{ timestamp: { from: "1796332337.953917104", to } }] });

  it("is true once the latest block ends after the time", async () => {
    mirror(block("1796332339.939587104"));
    expect(await caughtUp("hedera:testnet", 1796332339_000)).toBe(true);
  });

  it("is false while the latest block ends before it", async () => {
    mirror(block("1796332339.939587104"));
    expect(await caughtUp("hedera:testnet", 1796332340_000)).toBe(false);
  });
});
