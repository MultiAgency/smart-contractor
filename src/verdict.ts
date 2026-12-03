/** One agent's answer: a price and when its source last set it, or why it has none. */
export type Reading =
  | { source: string; price: number; at: string }
  | { source: string; error: string };

export interface Verdict {
  verdict: "verified" | "unverified";
  /** Median of the usable readings, in USD; null when there are none. */
  price: number | null;
  /** (highest − lowest) / median over the usable readings; null with fewer than two. */
  spread: number | null;
  /** Sources whose reading is within the tolerance of the median: the agents to pay. */
  agreeing: string[];
}

/** How far from the median a reading may be and still agree, as a fraction of the median. */
export const TOLERANCE = 0.01;
/** Readings older than this are reported but never counted. */
export const MAX_AGE_MS = 5 * 60_000;
/** How many readings must agree for an answer to be sold. */
export const QUORUM = 2;

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Judges a set of readings at `now`: verified when at least QUORUM fresh readings agree on the median. */
export function judge(readings: Reading[], now: number): Verdict {
  const usable = readings.filter(
    (r): r is Extract<Reading, { price: number }> =>
      "price" in r && Number.isFinite(r.price) && r.price > 0 && now - Date.parse(r.at) <= MAX_AGE_MS,
  );
  if (usable.length === 0) return { verdict: "unverified", price: null, spread: null, agreeing: [] };
  const prices = usable.map((r) => r.price);
  const price = median(prices);
  const spread = usable.length < 2 ? null : (Math.max(...prices) - Math.min(...prices)) / price;
  const agreeing = usable.filter((r) => Math.abs(r.price - price) / price <= TOLERANCE).map((r) => r.source);
  return { verdict: agreeing.length >= QUORUM ? "verified" : "unverified", price, spread, agreeing };
}
