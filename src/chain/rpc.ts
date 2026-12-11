// spec/index.md, "Story: Trust the money"
import { Effect } from "effect";

import { logRange } from "../../gen/index.ts";

export interface Log {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
  readonly transactionHash: string;
}

export interface LogFilter {
  readonly address: string;
  readonly topics: readonly (string | readonly string[] | null)[];
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
}

export interface Receipt {
  readonly succeeded: boolean;
  readonly block: bigint;
  readonly cost: bigint;
  readonly logs: readonly Log[];
}

export const ADDRESS = /^0x[0-9a-f]{40}$/;

export const TRANSACTION_HASH = /^0x[0-9a-f]{64}$/;

const HEX = /^0x[0-9a-f]*$/i;

export const LOG_RANGE = BigInt(logRange);

const LOG_READERS = 4;

export class RpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number | undefined,
    message: string,
  ) {
    super(`${method}: ${message}`);
  }
}

const quantity = (value: unknown, method: string): bigint => {
  if (typeof value !== "string" || !HEX.test(value)) throw new RpcError(method, undefined, `answered ${JSON.stringify(value)}, not a quantity`);
  return BigInt(value);
};

const isLog = (value: unknown): value is Log =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Log).address === "string" &&
  Array.isArray((value as Log).topics) &&
  typeof (value as Log).data === "string" &&
  typeof (value as Log).transactionHash === "string";

const lower = (log: Log): Log => ({ address: log.address.toLowerCase(), topics: log.topics.map((topic) => topic.toLowerCase()), data: log.data.toLowerCase(), transactionHash: log.transactionHash.toLowerCase() });

export const word = (value: bigint): string => value.toString(16).padStart(64, "0");

const RATE_WAITS_MS = [250, 500, 1000, 2000];

export interface Requests {
  left: number;
}

class RequestsSpent extends Error {}

export const rpc = (url: string) => {
  let id = 0;
  const ask = async (method: string, params: readonly unknown[], requests?: Requests, waits = RATE_WAITS_MS): Promise<unknown> => {
    if (requests !== undefined) {
      if (requests.left <= 0) throw new RequestsSpent(method);
      requests.left -= 1;
    }
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const answer = response.ok ? ((await response.json()) as { result?: unknown; error?: { code?: number; message?: string } }) : undefined;
    const [wait, ...later] = waits;
    if (wait !== undefined && (response.status === 429 || answer?.error?.code === -32007)) {
      await Effect.runPromise(Effect.sleep(`${wait} millis`));
      return ask(method, params, requests, later);
    }
    if (answer === undefined) throw new RpcError(method, undefined, `HTTP ${response.status}`);
    if (answer.error !== undefined) throw new RpcError(method, answer.error.code, answer.error.message ?? "failed");
    return answer.result;
  };
  const block = async (tag = "latest", requests?: Requests): Promise<{ readonly number: string; readonly timestamp: bigint; readonly baseFee: bigint }> => {
    const found = (await ask("eth_getBlockByNumber", [tag, false], requests)) as { number?: unknown; timestamp?: unknown; baseFeePerGas?: string } | null;
    const number = quantity(found?.number, "eth_getBlockByNumber");
    return { number: `0x${number.toString(16)}`, timestamp: quantity(found?.timestamp, "eth_getBlockByNumber"), baseFee: quantity(found?.baseFeePerGas ?? "0x0", "eth_getBlockByNumber") };
  };
  const receipt = async (hash: string): Promise<Receipt | undefined> => {
    const method = "eth_getTransactionReceipt";
    const found = (await ask(method, [hash])) as { status?: string; blockNumber?: unknown; gasUsed?: unknown; effectiveGasPrice?: unknown; l1Fee?: unknown; logs?: unknown[] } | null;
    if (found === null) return undefined;
    const cost = quantity(found.gasUsed, method) * quantity(found.effectiveGasPrice, method) + quantity(found.l1Fee ?? "0x0", method);
    return { succeeded: found.status === "0x1", block: quantity(found.blockNumber, method), cost, logs: (found.logs ?? []).filter(isLog).map(lower) };
  };
  // spec/index.md, "A USDC transfer into the revenue account is told when, a ninety-sixth of the Worker's day after it is safe, no retainer the Worker credited matches it"
  const logsWithin = async (filter: LogFilter, requests: Requests): Promise<{ readonly logs: readonly Log[]; readonly through: bigint }> => {
    const windows: { readonly from: bigint; readonly to: bigint }[] = [];
    for (let from = filter.fromBlock; from <= filter.toBlock; from += LOG_RANGE) windows.push({ from, to: from + LOG_RANGE - 1n < filter.toBlock ? from + LOG_RANGE - 1n : filter.toBlock });
    const found: (readonly Log[] | undefined)[] = windows.map(() => undefined);
    let next = 0;
    const reader = async (): Promise<void> => {
      for (let index = next++; index < windows.length; index = next++) {
        const { from, to } = windows[index];
        try {
          const each = await ask("eth_getLogs", [{ address: filter.address, topics: filter.topics, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }], requests);
          found[index] = Array.isArray(each) ? each.filter(isLog).map(lower) : [];
        } catch (error) {
          if (error instanceof RequestsSpent) return;
          throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOG_READERS, windows.length) }, reader));
    const unread = found.indexOf(undefined);
    const kept = found.slice(0, unread < 0 ? found.length : unread);
    return { logs: kept.flatMap((each) => each ?? []), through: kept.length === 0 ? filter.fromBlock - 1n : windows[kept.length - 1].to };
  };
  return {
    async call(to: string, data: string, block = "latest"): Promise<string> {
      const result = await ask("eth_call", [{ to, data }, block]);
      if (typeof result !== "string" || !HEX.test(result)) throw new RpcError("eth_call", undefined, `answered ${JSON.stringify(result)}`);
      return result.toLowerCase();
    },
    receipt,
    async settled(hash: string): Promise<Receipt | undefined> {
      const [found, safe] = await Promise.all([receipt(hash), block("safe")]);
      return found !== undefined && found.block <= BigInt(safe.number) ? found : undefined;
    },
    async balance(address: string): Promise<bigint> {
      return quantity(await ask("eth_getBalance", [address, "latest"]), "eth_getBalance");
    },
    async gasPrice(): Promise<bigint> {
      return quantity(await ask("eth_gasPrice", []), "eth_gasPrice");
    },
    block,
    async nonce(address: string, tag: "latest" | "pending"): Promise<number> {
      return Number(quantity(await ask("eth_getTransactionCount", [address, tag]), "eth_getTransactionCount"));
    },
    async chainId(): Promise<number> {
      return Number(quantity(await ask("eth_chainId", []), "eth_chainId"));
    },
    async broadcast(raw: string): Promise<void> {
      await ask("eth_sendRawTransaction", [raw]).catch((error: unknown) => {
        if (error instanceof RpcError && /already known|already imported|nonce too low|known transaction/i.test(error.message)) return;
        throw error;
      });
    },
    logsWithin,
    async logs(filter: LogFilter): Promise<readonly Log[]> {
      return (await logsWithin(filter, { left: Number.POSITIVE_INFINITY })).logs;
    },
  };
};

export type Rpc = ReturnType<typeof rpc>;
