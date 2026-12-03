import type { Reading } from "./verdict.ts";

/** The free in-house agents on the roster, each reading HBAR's USD price from one source. */
const roster: Record<string, () => Promise<{ price: number; at: string }>> = {
  // SaucerSwap's own USD price for WHBAR. It carries no timestamp, so the reading is dated when it was fetched.
  async saucerswap() {
    const token = await json<{ priceUsd?: number }>("https://api.saucerswap.finance/tokens/0.0.1456986");
    return { price: Number(token.priceUsd), at: new Date().toISOString() };
  },
  async coingecko() {
    const body = await json<{ "hedera-hashgraph"?: { usd?: number; last_updated_at?: number } }>(
      "https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd&include_last_updated_at=true",
    );
    const quote = body["hedera-hashgraph"];
    if (!quote?.usd || !quote.last_updated_at) throw new Error("no HBAR quote");
    return { price: quote.usd, at: new Date(quote.last_updated_at * 1000).toISOString() };
  },
};

async function json<T>(url: string): Promise<T> {
  // CoinGecko answers 403 to a request without a User-Agent, and Workers send none.
  const headers = { accept: "application/json", "user-agent": "secretary/0.1" };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(4_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

/** Every agent's reading, taken in parallel; a failure is a reading too. */
export function read(): Promise<Reading[]> {
  return Promise.all(
    Object.entries(roster).map(([source, agent]) =>
      agent().then(
        ({ price, at }): Reading => ({ source, price, at }),
        (error: unknown): Reading => ({ source, error: error instanceof Error ? error.message : String(error) }),
      ),
    ),
  );
}
