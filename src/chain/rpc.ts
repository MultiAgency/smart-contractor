// spec/index.md, "Story: Trust the money"
import { Effect } from "effect";

import { logRange } from "../../gen/index.ts";

export interface Log {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
  readonly transactionHash: string;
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

interface LogFilter {
  readonly address: string;
  readonly topics: readonly (string | readonly string[] | null)[];
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
}

export interface LogsRead {
  readonly logs: readonly Log[];
  readonly windows: number;
  readonly failure: Error | undefined;
}

export const rpc = (url: string, budget = Infinity) => {
  let id = 0;
  let left = budget;
  const ask = async (method: string, params: readonly unknown[], waits = RATE_WAITS_MS): Promise<unknown> => {
    if (left <= 0) throw new RpcError(method, undefined, `not asked: the ${budget} requests this read may send are spent`);
    left -= 1;
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const answer = response.ok ? ((await response.json()) as { result?: unknown; error?: { code?: number; message?: string } }) : undefined;
    const [wait, ...later] = waits;
    if (wait !== undefined && left > 0 && (response.status === 429 || answer?.error?.code === -32007)) {
      await Effect.runPromise(Effect.sleep(`${wait} millis`));
      return ask(method, params, later);
    }
    if (answer === undefined) throw new RpcError(method, undefined, `HTTP ${response.status}`);
    if (answer.error !== undefined) throw new RpcError(method, answer.error.code, answer.error.message ?? "failed");
    return answer.result;
  };
  const block = async (tag = "latest"): Promise<{ readonly number: string; readonly timestamp: bigint; readonly baseFee: bigint }> => {
    const found = (await ask("eth_getBlockByNumber", [tag, false])) as { number?: unknown; timestamp?: unknown; baseFeePerGas?: string } | null;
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
  const readLogs = async (filter: LogFilter): Promise<LogsRead> => {
    const windows: { readonly from: bigint; readonly to: bigint }[] = [];
    for (let from = filter.fromBlock; from <= filter.toBlock; from += LOG_RANGE) windows.push({ from, to: from + LOG_RANGE - 1n < filter.toBlock ? from + LOG_RANGE - 1n : filter.toBlock });
    const found: unknown[][] = [];
    let next = 0;
    let failure: Error | undefined;
    const reader = async (): Promise<void> => {
      for (let index = next++; failure === undefined && index < windows.length; index = next++) {
        const { from, to } = windows[index];
        const answer = await ask("eth_getLogs", [{ address: filter.address, topics: filter.topics, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }]).then(
          (logs) => ({ logs }),
          (error: unknown) => void (failure ??= error instanceof Error ? error : new RpcError("eth_getLogs", undefined, String(error))),
        );
        if (answer !== undefined) found[index] = Array.isArray(answer.logs) ? answer.logs : [];
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOG_READERS, windows.length) }, reader));
    const read = windows.findIndex((_, index) => found[index] === undefined);
    const inOrder = read === -1 ? found : found.slice(0, read);
    return { logs: inOrder.flatMap((each) => each.filter(isLog).map(lower)), windows: inOrder.length, failure };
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
    readLogs,
    async logs(filter: LogFilter): Promise<readonly Log[]> {
      const read = await readLogs(filter);
      if (read.failure !== undefined) throw read.failure;
      return read.logs;
    },
  };
};

export type Rpc = ReturnType<typeof rpc>;
