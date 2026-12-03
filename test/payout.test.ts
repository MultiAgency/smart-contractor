import { afterEach, describe, expect, it, vi } from "vitest";
import { send, sign, type Signed } from "../src/payout.ts";

// Only the network and account are read once a payout has expired: it is never submitted again.
const env = { NETWORK: "hedera:testnet", SECRETARY_ACCOUNT: "0.0.11716572", SECRETARY_KEY: "unused" };

function expired(ago: number): Signed {
  return {
    to: "0.0.11716642",
    asset: "0.0.0",
    amount: "1000000",
    transaction: "0.0.11716572@1796329188.825722798",
    bytes: "unused",
    expires: Date.now() - ago,
  };
}

/** A mirror node that answers the payout's lookup with `transaction`, and has published up to `published` (ms). */
function mirror(transaction: object | number, published = Date.now()) {
  const blocks = { blocks: [{ timestamp: { to: (published / 1000).toFixed(9) } }] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("/blocks") ? Response.json(blocks)
      : typeof transaction === "number" ? new Response(null, { status: transaction })
      : Response.json(transaction),
    ),
  );
}

const run = (result: string, credit: number) => ({
  transactions: [{ nonce: 0, scheduled: false, result, transfers: [{ account: "0.0.11716642", amount: credit }], token_transfers: [] }],
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("send, once a payout has expired", () => {
  it("is paid when the mirror node shows the transfer", async () => {
    mirror(run("SUCCESS", 1000000));
    expect(await send(env, expired(1_000))).toBe("paid");
  });

  it("has failed when the transfer ran and failed", async () => {
    mirror(run("INSUFFICIENT_ACCOUNT_BALANCE", 0));
    expect(await send(env, expired(1_000))).toBe("failed");
  });

  it("is pending while the mirror node has not published past its expiry", async () => {
    vi.useFakeTimers();
    mirror(404, Date.now() - 120_000);
    const outcome = send(env, expired(1_000));
    await vi.runAllTimersAsync();
    expect(await outcome).toBe("pending");
  });

  it("has failed when the mirror node has published past its expiry without it", async () => {
    vi.useFakeTimers();
    mirror(404);
    const outcome = send(env, expired(1_000));
    await vi.runAllTimersAsync();
    expect(await outcome).toBe("failed");
  });
});

describe("sign", () => {
  it("refuses an amount that is not a positive whole number", async () => {
    for (const amount of ["0", "-5", "1.5", "", "01"]) {
      await expect(sign(env, { to: "0.0.11716642", asset: "0.0.0", amount })).rejects.toThrow("positive whole number");
    }
  });
});
