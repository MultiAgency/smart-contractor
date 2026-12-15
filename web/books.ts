import { useEffect, useState } from "react";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { type Sent as Entry, replay } from "../src/ledger.ts";
import { type Log, TRANSACTION_HASH, rpc } from "../src/chain/rpc.ts";
import { present } from "../src/present.ts";
import { config } from "./config.ts";
import { type Held, type Repository, budgetId, heldFor, parseRepository } from "./contractor.ts";
import { type Read, keep, stored, useRead } from "./github.ts";

export interface Job {
  readonly kind: string;
  readonly status: string;
  readonly agent: string;
  readonly fee: number;
  readonly deadline: number;
  readonly passed: boolean;
  readonly merged: boolean;
  readonly tx: string;
}

export interface Budget {
  readonly status: string;
  readonly customer: string;
  readonly retainer: number;
  readonly funded: number;
  readonly uncommitted: number;
  readonly refunded: number;
  readonly periodEnd: number;
  readonly now: number;
  readonly jobs: Record<string, Job>;
  readonly buildCommitted: number;
  readonly buildPaid: number;
}

export interface Sent {
  readonly event: { readonly type: string; readonly amount?: number; readonly fee?: number; readonly job?: number; readonly tx?: string; readonly who?: string };
  readonly by: string;
}

export type Books =
  | { readonly kind: "none" }
  | { readonly kind: "loading" }
  | { readonly kind: "found"; readonly id: string; readonly key: string; readonly budget: Budget; readonly log: readonly Sent[]; readonly board: string | null; readonly written: readonly string[]; readonly delayed: boolean; readonly updating: boolean }
  | Hidden
  | { readonly kind: "failed"; readonly error: string; readonly retry: () => void };

export const cents = (value: number) => value / 100;

export const untouched = (budget: Budget) => budget.retainer === 0 && budget.funded === 0;

export function describe({ event, by }: Sent): string {
  const usdc = (value: number | undefined) => (value === undefined ? "" : ` ${cents(value).toFixed(2)} USDC`);
  switch (event.type) {
    case "retain":
      return `${by} paid the retainer,${usdc(event.amount)}`;
    case "fund":
      return `${by} funded the budget with${usdc(event.amount)}`;
    case "commit":
      return `${by} hired an agent for job ${event.job} at${usdc(event.fee)}`;
    case "passCheck":
      return `Job ${event.job}'s check passed`;
    case "merge":
      return `Job ${event.job}'s pull request merged`;
    case "release":
      return `Job ${event.job}'s fee was paid to its agent`;
    case "expire":
      return `Job ${event.job} expired; a build job's fee is refunded to the customer`;
    case "stop":
      return `${by} stopped the budget; what was uncommitted came back`;
    case "close":
      return `${by} closed the budget`;
    case "endPeriod":
      return "The week ended; what was left came back";
    default:
      return event.type;
  }
}

export const patience = 8000;

interface Page {
  readonly key: string;
  readonly budget: Budget;
  readonly log: readonly Sent[];
  readonly board: string | null;
  readonly written: readonly string[];
  readonly delayed: boolean;
}

// spec/index.md, "A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it"
export interface Hidden {
  readonly kind: "hidden";
  readonly signIn: string | undefined;
}

const writtenIn = (page: unknown): readonly string[] => {
  const written = (page as { readonly written?: unknown }).written;
  return Array.isArray(written) ? written.filter((hash): hash is string => typeof hash === "string" && TRANSACTION_HASH.test(hash)) : [];
};

async function readPage(id: string): Promise<Page | Hidden> {
  const answer = await fetch(`/api/budgets/${encodeURIComponent(id)}`, { credentials: "same-origin", signal: AbortSignal.timeout(patience) }).catch((error: unknown) => {
    throw new Error(error instanceof DOMException && error.name === "TimeoutError" ? `The Contractor's books didn't answer within ${patience / 1000} seconds` : "Couldn't reach the Contractor's books");
  });
  if (answer.status === 404) return { kind: "hidden", signIn: undefined };
  if (answer.status === 401) {
    const { signIn } = (await answer.json()) as { readonly signIn?: unknown };
    if (typeof signIn === "string" && signIn.startsWith("/api/github/login")) return { kind: "hidden", signIn };
  }
  if (!answer.ok) throw new Error(answer.status === 400 ? "That isn't a budget id" : `The Contractor answered ${answer.status}`);
  const body = (await answer.json()) as Page;
  return { key: body.key, budget: body.budget, log: body.log.filter((sent) => sent.event.type !== "tick"), board: typeof body.board === "string" && body.board.startsWith("https://github.com/") ? body.board : null, written: writtenIn(body), delayed: body.delayed === true };
}

type Found = Extract<Books, { kind: "found" }>;

const asking = new Map<string, Promise<Found | Hidden>>();

const remembered = (key: string): Found | undefined => {
  const saved = stored(`books:${key}`);
  return saved === undefined ? undefined : { ...(saved as Found), written: writtenIn(saved), updating: true };
};

function lookUp(key: string, source: { readonly repository?: Repository; readonly id?: string }): Promise<Found | Hidden> {
  const known = asking.get(key);
  if (known !== undefined) return known;
  const id = source.id ?? budgetId(present(source.repository, "the budget's repository"), new Date());
  const asked = readPage(id)
    .then((page): Found | Hidden => ("kind" in page ? page : { kind: "found", id, key: page.key, budget: page.budget, log: page.log, board: page.board, written: page.written, delayed: page.delayed, updating: false }))
    .finally(() => asking.delete(key));
  asking.set(key, asked);
  asked.then((read) => read.kind === "found" && keep(`books:${key}`, read)).catch(() => undefined);
  return asked;
}

const keyOf = (source: { readonly repository?: Repository; readonly id?: string }) => source.id ?? (source.repository === undefined ? undefined : `${budgetId(source.repository, new Date())}@${source.repository.owner}/${source.repository.name}`);

export const prefetchBooks = (repository: Repository | undefined) => {
  const key = keyOf({ repository });
  if (key !== undefined && remembered(key) === undefined) lookUp(key, { repository }).catch(() => undefined);
};

export function useBooks(source: { readonly repository?: Repository; readonly id?: string }, refresh: unknown = undefined): Books {
  const key = keyOf(source);
  const [attempt, setAttempt] = useState(0);
  const first = (): Books => (key === undefined ? { kind: "none" } : remembered(key) ?? { kind: "loading" });
  const [held, setHeld] = useState(() => ({ key, books: first() }));
  useEffect(() => {
    if (key === undefined) {
      setHeld({ key, books: { kind: "none" } });
      return;
    }
    let live = true;
    setHeld({ key, books: remembered(key) ?? { kind: "loading" } });
    lookUp(key, source)
      .then((found) => live && setHeld({ key, books: found }))
      .catch((error: unknown) => live && setHeld(({ books: shown }) => ({ key, books: shown.kind === "found" ? { ...shown, updating: false } : { kind: "failed", error: error instanceof Error ? error.message : String(error), retry: () => setAttempt((n) => n + 1) } })));
    return () => {
      live = false;
    };
  }, [key, refresh, attempt]);
  return held.key === key ? held.books : first();
}

export function repositoryOfBudget(id: string): Repository | undefined {
  const named = /^([a-z0-9][a-z0-9-]*)\.(.+)-\d{4}-\d{2}$/.exec(id);
  return named === null ? undefined : parseRepository(`${named[1]}/${named[2]}`);
}

export function budgetPage(id: string | null, now: Date): string {
  if (id === null) return "/r";
  const repository = repositoryOfBudget(id);
  return repository !== undefined && id === budgetId(repository, now) ? `/r/${repository.owner}/${repository.name}` : `/r?id=${encodeURIComponent(id)}`;
}

export interface ShownJob {
  readonly budget: string;
  readonly job: number;
  readonly kind: string;
  readonly column: string;
  readonly status: string;
  readonly fee: number;
  readonly agent: string | null;
  readonly issue: string;
  readonly pullRequest: string | null;
  readonly paid: string | null;
}

export type RepositoryJobs = { readonly kind: "shown"; readonly jobs: readonly ShownJob[] } | { readonly kind: "sign in"; readonly signIn: string } | { readonly kind: "hidden" };

// spec/index.md, "Story: See where each job stands"
export async function repositoryJobs(repository: Repository): Promise<RepositoryJobs> {
  const answer = await fetch(`/api/github/repos/${repository.owner}/${repository.name}/jobs`, { credentials: "same-origin", signal: AbortSignal.timeout(patience) }).catch(() => {
    throw new Error("Couldn't reach the Contractor");
  });
  if (answer.status === 404) return { kind: "hidden" };
  const body = (await answer.json()) as { readonly jobs?: readonly ShownJob[]; readonly signIn?: string };
  if (answer.status === 401 && typeof body.signIn === "string" && body.signIn.startsWith("/api/github/login")) return { kind: "sign in", signIn: body.signIn };
  if (!answer.ok || body.jobs === undefined) throw new Error(`The Contractor answered ${answer.status}`);
  return { kind: "shown", jobs: body.jobs };
}

export const useHeld = (id: string | undefined): Read<Held> | undefined => useRead(id === undefined ? undefined : () => heldFor(id), `refunds:${id ?? ""}`);

export const LOGGED = `0x${bytesToHex(keccak_256(new TextEncoder().encode("Logged(bytes32,uint64,bytes)")))}`;
const KEY = /^[0-9a-f]{64}$/;

interface Message {
  readonly v: 1;
  readonly budget: string;
  readonly seq: number;
  readonly event: Entry["event"];
  readonly by: Entry["by"];
}

const messageOf = (data: string): unknown => {
  try {
    const length = Number(BigInt(`0x${data.slice(66, 130)}`));
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(hexToBytes(data.slice(130, 130 + length * 2))));
  } catch {
    return undefined;
  }
};

const isMessage = (value: unknown, key: string, seq: number): value is Message =>
  typeof value === "object" &&
  value !== null &&
  (value as Message).v === 1 &&
  (value as Message).budget === key &&
  (value as Message).seq === seq &&
  typeof (value as Message).event?.type === "string" &&
  typeof (value as Message).by === "string";

export interface ChainBooks {
  readonly events: number;
  readonly skipped: number | undefined;
  readonly budget: ReturnType<typeof replay>;
}

// spec/index.md, "Story: Trust the money"
export const replayed = (logs: readonly Log[], key: string): ChainBooks => {
  const bySeq = new Map<number, Entry>();
  for (const log of logs) {
    const seq = Number(BigInt(log.topics[2] ?? "0x0"));
    const message = messageOf(log.data);
    if (!bySeq.has(seq) && isMessage(message, key, seq)) bySeq.set(seq, { event: message.event, by: message.by });
  }
  const ordered: Entry[] = [];
  for (let entry = bySeq.get(1); entry !== undefined; entry = bySeq.get(ordered.length + 1)) ordered.push(entry);
  return { events: ordered.length, skipped: bySeq.size > ordered.length ? ordered.length + 1 : undefined, budget: replay(ordered) };
};

// spec/index.md, "Story: Trust the money"
export async function chainBooks(key: string, written: readonly string[]): Promise<ChainBooks> {
  if (config.booksAddress === "" || config.chain.rpc === "") throw new Error("No books contract is configured to read");
  if (!KEY.test(key)) throw new Error("Not a budget key");
  const chain = rpc(config.chain.rpc);
  const books = config.booksAddress.toLowerCase();
  const receipts = await Promise.all(written.map((transaction) => chain.receipt(transaction)));
  return replayed(receipts.flatMap((receipt) => (receipt?.succeeded ? receipt.logs.filter((log) => log.address === books && log.topics[0] === LOGGED && log.topics[1] === `0x${key}`) : [])), key);
}
